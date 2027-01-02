// pnpm land --status: the queue, the stack in flight, and the slow tests and
// files it names.  The fake Forgejo is land.fake.ts.

import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { git } from "./git.ts";
import { describeFlagged, encodeSeen, type Flagged, UNREADABLE } from "./headroom.ts";
import { drive, land, LANDED, status } from "./land.ts";
import {
  branchWith,
  branchWithFiles,
  commitFilesOnNext,
  Crash,
  commit,
  commitOnNext,
  fake,
  link,
  main,
  MINUTE,
  notIdle,
  remoteRef,
  repos,
  RUN_MS,
  sharing,
  writeStateNow,
  startRun,
} from "./land.fake.ts";
import { STATE_REF, transact } from "./queue/store.ts";
repos();
describe("pnpm land --status", () => {
  it("shows the waiting entries in their places, the stack in flight and its run, the red ones with who each failing test points at and which branches left the search, the drivers, starting one when none runs, and the last day's outcomes, and changes nothing in the queue's state", async () => {
    await notIdle();
    const f = fake();
    f.breaks = [{ files: ["b.test.ts"], test: "shared.test.ts" }];
    // c changes code only y.test.ts imports, so it can't fail the stack's test.
    commitFilesOnNext({ "scripts/y.test.ts": 'import "./c.ts";\n' });
    const dirs = [
      ...["a", "b"].map(sharing),
      branchWithFiles("c", { "scripts/c.ts": "export const c = 1;\n" }),
    ];
    // Every caller dies once the search pushes its first half.
    let pushes = 0;
    f.kill = (pid, point) => {
      if (point === "after pushing queue" && ++pushes === 2) {
        f.dead.add(10).add(11).add(12);
        return true;
      }
      return f.dead.has(pid);
    };
    const callers = [f.caller(10), f.caller(11), f.caller(12)];
    await f.together(
      // c's landing returns once joined: only a's and b's wait, starting drivers again.
      ["a", "b", "c"].map(
        (n, i) => () => land(n, { hold: n !== "c", keep: true }, dirs[i] ?? "", callers[i]!.deps),
      ),
    );
    await startRun(f);
    const [whole, half] = f.queue();
    const stateBefore = git(["rev-parse", STATE_REF], main).trim();

    // The driver --status starts is a process of its own: here, none runs.
    f.drives = false;
    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);
    const text = look.lines.join("\n");
    expect(text).toMatch(/^waiting:\n {2}1\. a [0-9a-f]{10}, joined [^\n]*UTC\n {2}2\. b /m);
    expect(text).toContain(
      `in flight: ${half?.sha.slice(0, 10)} (a) on queue: going ${link(half?.id ?? 0)}`,
    );
    expect(text).toContain(
      `red: ${whole?.sha.slice(0, 10)} (a, b, c): ${link(whole?.id ?? 0)}\n  shared.test.ts: changed by a, b`,
    );
    expect(text).toMatch(
      /^ {2}cleared c from the search: no failing test file \(shared\.test\.ts\) is among its changes or reaches them, so it waits outside the search until it ends$/m,
    );
    // And the failing test with its first error line, before any log is opened.
    expect(text).toMatch(
      /^ {2}failed in [^:\n]+: shared\.test\.ts > breaks: AssertionError: red$/m,
    );
    expect(text).toContain("drivers: none recorded\nstarted a driver for the queue; its log: ");
    expect(git(["rev-parse", STATE_REF], main).trim()).toBe(stateBefore);

    expect(await drive(main, f.caller(4).deps)).toBe(LANDED);
    const after = f.caller(5);
    await status(main, after.deps);
    const later = after.lines.join("\n");
    expect(later).toContain("no entry waits");
    expect(later).toMatch(/last day:\n.* landed c as [0-9a-f]{10} on next/);
    expect(later).toMatch(/^ .* landed a as [0-9a-f]{10} on next/m);
    expect(later).toMatch(/ ejected b \(8\): stack [0-9a-f]{10} failed/);
    expect(later).not.toContain("started a driver");
  });

  it("shows no stack in flight once the stack queue holds is not the red one an entry still waits in", async () => {
    const f = fake();
    for (const [n, pid] of [
      ["a", 10],
      ["b", 11],
    ] as const) {
      f.kill = (k, point) => k === pid && point === "wrote the state: joined";
      await expect(
        land(n, { hold: true, keep: true }, branchWith(n), f.caller(pid).deps),
      ).rejects.toThrow();
    }
    f.kill = undefined;
    const red = remoteRef("refs/heads/b") ?? "";
    writeStateNow(
      (s) => ({
        ...s,
        stacks: [
          {
            sha: red,
            ids: s.entries.map((e) => e.id),
            tips: [red],
            pushed: 0,
            failed: { link: "red", failures: [] },
          },
        ],
      }),
      "a red stack; queue moved on to a stack that landed",
    );
    // Queue holds next's tip, as after a stack the search pushed landed.
    git(["push", "-q", "forgejo", `${remoteRef("refs/heads/next") ?? ""}:refs/heads/queue`], main);
    await startRun(f);
    f.drives = false;
    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);
    expect(look.lines.join("\n")).not.toContain("in flight:");
  });

  it("names each test next's runs flagged past 40% of its budget, by its slowest job's time, the closest to its budget first, with the branch that last changed its file, each job whose logs it couldn't read, and each job whose status was cut short of its whole list", async () => {
    const f = fake();
    // A landing before a's, so the queue's log shows a's landing brought its change.
    for (const n of ["z", "a"])
      expect(
        await land(n, { hold: true, keep: false }, branchWith(n, `${n}.test.ts`, n), f.deps),
      ).toBe(LANDED);
    const next = remoteRef("refs/heads/next") ?? "";
    // The test furthest from its budget first, and the slower of a test's
    // two times before the faster.
    f.headroom.set(
      next,
      new Map([
        ["linux suite", "13 s of 30 s: a.test.ts > opens"],
        ["windows suite", "4.2 s of 5 s: a.test.ts > waits for its core"],
        ["linux journeys", "2.1 s of 5 s: a.test.ts > waits for its core"],
        ["windows journeys", "none"],
        ["linux real tools", UNREADABLE],
        // Hand-written on the model of headroomStatus's two cuts: a `… and N
        // more` line after the lines that fit, and a first line too long to fit,
        // ending in `…`.  A test whose name ends in `…` cuts nothing.
        ["windows real tools", "50 s of 120 s: a.test.ts > merges\n… and 3 more"],
        ["macos suite", "60 s of 120 s: a.test.ts > keeps a name too long for one stat…"],
        ["macos journeys", "3 s of 5 s: a.test.ts > starts\n2.6 s of 5 s: a.test.ts > waits…"],
      ]),
    );
    const look = f.caller(3);
    await status(main, look.deps);

    const text = look.lines.join("\n");
    const at = text.indexOf("headroom:");
    expect(text.slice(at)).toMatch(
      new RegExp(
        [
          "^headroom: tests past 40% of their budget, and slow files that start late, in the queue run of next's tip:",
          "  4\\.2 s of 5 s: a\\.test\\.ts > waits for its core \\(windows suite\\); last changed on next by a \\([0-9a-f]{10}\\)",
          "  3 s of 5 s: a\\.test\\.ts > starts \\(macos journeys\\); last changed on next by a \\([0-9a-f]{10}\\)",
          "  2\\.6 s of 5 s: a\\.test\\.ts > waits… \\(macos journeys\\); last changed on next by a \\([0-9a-f]{10}\\)",
          "  60 s of 120 s: a\\.test\\.ts > keeps a name too long for one stat… \\(macos suite\\); last changed on next by a \\([0-9a-f]{10}\\)",
          "  13 s of 30 s: a\\.test\\.ts > opens \\(linux suite\\); last changed on next by a \\([0-9a-f]{10}\\)",
          "  50 s of 120 s: a\\.test\\.ts > merges \\(windows real tools\\); last changed on next by a \\([0-9a-f]{10}\\)",
          "  linux real tools: unreadable: .*",
          "  windows real tools: 3 more not shown, as its status is cut short; the whole list is in its job's log: .*",
          "  macos suite: its status is cut short, in its first line; the whole list is in its job's log: .*$",
        ].join("\n"),
      ),
    );
    expect(text).not.toContain("screens/a.test.ts");
  });

  it("marks each waiting entry whose changes touch queue code, as land.ts on next has it whatever the main checkout holds, but neither another nor one that only mends the kept journeys' list", async () => {
    // Its land.ts loads a module the main checkout, left behind, knows nothing of.
    commitFilesOnNext({
      "scripts/land.ts":
        'import { x } from "./queue/fresh.ts";\nimport { k } from "./queue/kept-journeys-list.ts";\n',
      "scripts/queue/fresh.ts": "export const x = 1;\n",
      "scripts/queue/kept-journeys-list.ts": "export const k = 1;\n",
    });
    git(["checkout", "-q", "--detach", "next~1"], main);
    const f = fake();
    // Each caller dies once its entry joined: nothing moves the queue.
    f.kill = (_pid, point) => point === "wrote the state: joined";
    const queueCode = branchWith("q");
    commit(queueCode, "scripts/land.ts", "q");
    git(["push", "-q", "forgejo", "q"], queueCode);
    const module = branchWithFiles("m", { "scripts/queue/fresh.ts": "export const x = 2;\n" });
    const list = branchWithFiles("k", {
      "scripts/queue/kept-journeys-list.ts": "export const k = 2;\n",
    });
    for (const [n, dir, pid] of [
      ["a", branchWith("a"), 10],
      ["q", queueCode, 11],
      ["m", module, 12],
      ["k", list, 13],
    ] as const)
      await land(n, { keep: true }, dir, f.caller(pid).deps).catch(() => undefined);

    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);
    expect(look.lines.join("\n")).toMatch(
      /^waiting:\n {2}1\. a [0-9a-f]{10}, joined [^,\n]*\n {2}2\. q [0-9a-f]{10}, joined [^,\n]*, queue code\n {2}3\. m [0-9a-f]{10}, joined [^,\n]*, queue code\n {2}4\. k [0-9a-f]{10}, joined [^,\n]*$/m,
    );
  });

  it("lists the waiting entries in the order stacks take them, with one asked to go first ahead of those that joined before it, saying so and who asked", async () => {
    const f = fake();
    // Each caller dies once its entry joined: nothing moves the queue.
    f.kill = (_pid, point) => point === "wrote the state: joined";
    for (const [n, pid] of [
      ["a", 10],
      ["b", 11],
      ["q", 12],
    ] as const)
      await land(
        n,
        { hold: true, keep: true, front: n === "q" },
        branchWith(n),
        f.caller(pid).deps,
      ).catch(() => undefined);

    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);
    expect(look.lines.join("\n")).toMatch(
      /^waiting:\n {2}1\. q [0-9a-f]{10}, joined [^,]*, front, asked by 12 in .+[\\/]q: goes first once no stack's run is under way and no red stack is being searched\n {2}2\. a .*\n {2}3\. b /m,
    );
  });

  it("names each test past 40% of its budget in 3 or more of its job's last 5 queue runs as slow for good, for its owner's item, the most often first, but not one past it in 2, nor one whose file next lacks, nor one no run saw past it since its file last changed on next", async () => {
    const f = fake();
    // Five commits of next, each tested on queue, as five landings leave
    // them; the fourth changes a.test.ts, as a split of one of its tests does.
    for (const [file, text] of [
      ["a.test.ts", "a"],
      ["b.test.ts", "b"],
      ["c.test.ts", "c"],
      ["a.test.ts", "a split"],
      ["e.test.ts", "e"],
    ] as const) {
      commitOnNext(file, text);
      git(["push", "-q", "--force", "forgejo", "next:queue"], main);
      await startRun(f);
      f.pollMs = RUN_MS;
      await f.deps.sleep(RUN_MS);
    }
    const shas = [...new Set(f.queue().map((r) => r.sha))];
    expect(shas).toHaveLength(5);
    const job = "windows suite";
    const slow = (test: string) =>
      ({ test, project: "in process", ms: 13_000, budget: 30_000 }) as Flagged;
    // Which tests each run flagged, oldest run first, as its job's statuses
    // record them: c was past it twice, a's "opens" and b three times, a
    // test of a branch that was ejected three times, whose file next lacks,
    // and a test of a.test.ts three times, all before the change that split it.
    const runs = [
      ["c.test.ts > once", "gone.test.ts > was ejected", "a.test.ts > before the split"],
      [
        "a.test.ts > opens",
        "a.test.ts > before the split",
        "b.test.ts > waits",
        "gone.test.ts > was ejected",
      ],
      [
        "a.test.ts > opens",
        "a.test.ts > before the split",
        "b.test.ts > waits",
        "gone.test.ts > was ejected",
      ],
      ["c.test.ts > once"],
      ["a.test.ts > opens", "b.test.ts > waits"],
    ];
    shas.forEach((sha, i) => {
      const tests = (runs[i] ?? []).map(slow);
      f.headroomSeen.set(sha, new Map([[job, encodeSeen(tests, 3000)]]));
      f.headroom.set(sha, new Map([[job, tests.map(describeFlagged).join("\n")]]));
    });

    const look = f.caller(3);
    await status(main, look.deps);

    const at = look.lines.findIndex((l) => l.startsWith("slow for good:"));
    const rest = look.lines.slice(at + 1);
    const section = rest.slice(0, rest.findIndex((l) => !l.startsWith("  ")) >>> 0);
    expect(look.lines[at]).toMatch(
      /^slow for good: tests past 40% of their budget in 3 or more of their job's last 5 queue runs, which fails no run; each is an item for its owner, due in 3 days /,
    );
    expect(section).toEqual([
      expect.stringMatching(
        new RegExp(
          `^  a\\.test\\.ts > opens \\(${job}\\): past 40% in 3 of its job's last 5 queue runs; last changed on next in [0-9a-f]{10} "a\\.test\\.ts: a split"$`,
        ),
      ),
      expect.stringMatching(
        new RegExp(
          `^  b\\.test\\.ts > waits \\(${job}\\): past 40% in 3 of its job's last 5 queue runs; last changed on next in [0-9a-f]{10} "b\\.test\\.ts: b"$`,
        ),
      ),
    ]);
  });

  it("names each file next's runs flagged past 60 s that vitest.config.ts doesn't start first, by its slowest job's time, the slowest first, with the branch that last changed it", async () => {
    const f = fake();
    for (const n of ["z", "a"])
      expect(
        await land(n, { hold: true, keep: false }, branchWith(n, `${n}.test.ts`, n), f.deps),
      ).toBe(LANDED);
    const next = remoteRef("refs/heads/next") ?? "";
    // As headroom.test.ts has a status write them.
    const late = (s: string, file: string) =>
      `${s} s, not on vitest.config.ts's slowestFirst: ${file}`;
    f.headroom.set(
      next,
      new Map([
        ["linux suite", late("61", "a.test.ts")],
        ["windows suite", `${late("146", "a.test.ts")}\n${late("200", "z.test.ts")}`],
      ]),
    );

    const look = f.caller(3);
    await status(main, look.deps);

    const text = look.lines.join("\n");
    expect(text.slice(text.indexOf("headroom:"))).toMatch(
      new RegExp(
        [
          "^headroom: .*",
          "  200 s, not on vitest\\.config\\.ts's slowestFirst: z\\.test\\.ts \\(windows suite\\); last changed on next .*",
          "  146 s, not on vitest\\.config\\.ts's slowestFirst: a\\.test\\.ts \\(windows suite\\); last changed on next by a \\([0-9a-f]{10}\\)$",
        ].join("\n"),
      ),
    );
  });
});

describe("pnpm land --status while pnpm land drives", () => {
  it("names the driver moving the queue, running, and starts no other while it drives", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "after starting its test";
    await expect(land("part", { hold: true, keep: false }, dir, f.deps)).rejects.toThrow(Crash);
    const look = f.caller(3);
    let looked: Promise<number> | undefined;
    f.kill = (pid, point) => {
      if (pid === 9 && looked === undefined && point.startsWith("wrote the state"))
        looked = status(main, look.deps);
      return false;
    };

    expect(await drive(main, f.caller(9).deps)).toBe(LANDED);

    expect(await looked).toBe(0);
    const text = look.lines.join("\n");
    expect(text).toMatch(/^drivers:\n {2}\S+ pid 9, started .*: running$/m);
    expect(text).not.toContain("started a driver");
  });

  it("names the jobs of the stack's run that wait for a runner, with the label they need, while none of its jobs runs", async () => {
    const f = fake();
    const job = (name: string, label: string, state = "waiting") => ({
      name,
      runs_on: [label],
      status: state,
    });
    const packaged = job(
      "check (2, windows packaged, package, windows-screens, 30, 20)",
      "windows-screens",
    );
    // Other runs' jobs: a branch's own, and a test the queue runs alone.
    const others = [
      job("check (2, linux suite, checks, suite, docker, 50, 40)", "docker", "running"),
      job("manual", "windows-suite", "running"),
    ];
    f.kill = (pid, point) => pid === 1 && point === "after starting its test";
    await expect(
      land("part", { hold: true, keep: false }, branchWith("part"), f.deps),
    ).rejects.toThrow(Crash);
    f.kill = undefined;
    const saying = async (n: number, jobs: typeof others) => {
      f.openJobs = jobs;
      const look = f.caller(n);
      await status(main, look.deps);
      return look.lines.join("\n");
    };

    expect(await saying(3, [packaged, ...others])).toMatch(
      /^in flight: .*\n {2}home decides; .*\n {2}none of home's jobs runs; waiting for a runner: windows packaged \(windows-screens\)$/m,
    );
    const suite = job(
      "check (1, windows suite, suite, windows-suite, none, 40, 30)",
      "windows-suite",
      "running",
    );
    expect(await saying(4, [packaged, suite, ...others])).not.toContain("waiting for a runner");
  });

  it("calls another machine's drivers running only until that machine has been silent for a day", async () => {
    const f = fake();
    f.drives = false;
    await transact(main, f.deps.now, f.deps.sleep, (s) => ({
      state: {
        ...s,
        drivers: [7, 8].map((pid) => ({ host: "elsewhere", pid, start: "at some time" })),
      },
      lines: ["driver 7 starts"],
      result: undefined,
    }));
    // The same commit, as that machine writes it.
    const said = git(["log", "-1", "--format=%B", STATE_REF], main);
    const theirs = execFileSync(
      "git",
      ["commit-tree", `${STATE_REF}^{tree}`, "-m", said.replace(/^by \S+/m, "by elsewhere")],
      {
        cwd: main,
        encoding: "utf8",
        env: { ...process.env, GIT_COMMITTER_DATE: `@${String(f.clock.now / 1000)} +0000` },
      },
    ).trim();
    git(["push", "-q", "--force", "forgejo", `${theirs}:${STATE_REF}`], main);
    git(["update-ref", STATE_REF, theirs], main);
    const saying = async (n: number) => {
      const look = f.caller(n);
      await status(main, look.deps);
      return look.lines.join("\n");
    };
    expect(await saying(3)).toMatch(/^ {2}elsewhere pid 7, started .*: running$/m);

    f.clock.now += 25 * 60 * MINUTE;
    expect(await saying(4)).toMatch(
      /^drivers:\n {2}elsewhere: 2 recorded, but it wrote nothing here for a day$/m,
    );
  });
});
