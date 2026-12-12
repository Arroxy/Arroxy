// pnpm land --status: the queue, the stack in flight, and the slow tests and
// files it names.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { git } from "./git.ts";
import { exempt } from "./headroom-exempt.ts";
import { describeFlagged, encodeSeen, type Flagged, UNREADABLE } from "./headroom.ts";
import { drive, land, LANDED, status } from "./land.ts";
import {
  branchWith,
  commitOnNext,
  Crash,
  fake,
  link,
  main,
  notIdle,
  remoteRef,
  repos,
  RUN_MS,
  sharing,
} from "./land.fake.ts";
import { STATE_REF } from "./queue/store.ts";
repos();
describe("pnpm land --status", () => {
  it("shows the waiting entries in their places, the stack in flight and its run, the red ones with who each failing test points at, a stalled queue and the last day's outcomes, and changes nothing", async () => {
    await notIdle();
    const f = fake();
    f.breaks = [{ files: ["b.test.ts"], test: "shared.test.ts" }];
    const dirs = ["a", "b"].map(sharing);
    // Both callers die once the search pushes its first half.
    let pushes = 0;
    f.kill = (pid, point) => {
      if (point === "after pushing queue" && ++pushes === 2) {
        f.dead.add(10).add(11);
        return true;
      }
      return f.dead.has(pid);
    };
    const callers = [f.caller(10), f.caller(11)];
    await f.together(
      ["a", "b"].map((n, i) => () => land(n, { keep: true }, dirs[i] ?? "", callers[i]!.deps)),
    );
    const [whole, half] = f.queue();
    const stateBefore = git(["rev-parse", STATE_REF], main).trim();

    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);
    const text = look.lines.join("\n");
    expect(text).toMatch(
      /^waiting:\n {2}1\. a [0-9a-f]{10}, joined .*, caller \d+ gone: pnpm land a resumes it\n {2}2\. b /m,
    );
    expect(text).toContain(
      `in flight: ${half?.sha.slice(0, 10)} (a) on queue: going ${link(half?.id ?? 0)}`,
    );
    expect(text).toContain(
      `red: ${whole?.sha.slice(0, 10)} (a, b): ${link(whole?.id ?? 0)}\n  shared.test.ts: changed by a, b`,
    );
    // And the failing test with its first error line, before any log is opened.
    expect(text).toMatch(
      /^ {2}failed in [^:\n]+: shared\.test\.ts > breaks: AssertionError: red$/m,
    );
    expect(text).toContain("stalled: no live caller: run `pnpm land` to drive it");
    expect(git(["rev-parse", STATE_REF], main).trim()).toBe(stateBefore);

    expect(await drive(main, f.caller(4).deps)).toBe(LANDED);
    const after = f.caller(5);
    await status(main, after.deps);
    const later = after.lines.join("\n");
    expect(later).toContain("no entry waits");
    expect(later).toMatch(/last day:\n.* landed a as [0-9a-f]{10} on next/);
    expect(later).toMatch(/ ejected b \(8\): stack [0-9a-f]{10} failed/);
    expect(later).not.toContain("stalled");
  });

  it("names each test next's runs flagged past 40% of its limit, by its slowest job's time, the closest to its limit first, with the branch that last changed its file, each job whose logs it couldn't read, and each job whose status was cut short of its whole list", async () => {
    const f = fake();
    // A landing before a's, so the queue's log shows a's landing brought its change.
    for (const n of ["z", "a"])
      expect(await land(n, { keep: false }, branchWith(n, `${n}.test.ts`, n), f.deps)).toBe(LANDED);
    const next = remoteRef("refs/heads/next") ?? "";
    // The test furthest from its limit first, and the slower of a test's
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
          "^headroom: tests past 40% of their limit, and slow files that start late, in next's runs:",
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
      await land(n, { keep: true, front: n === "q" }, branchWith(n), f.caller(pid).deps).catch(
        () => undefined,
      );

    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(0);
    expect(look.lines.join("\n")).toMatch(
      /^waiting:\n {2}1\. q [0-9a-f]{10}, joined [^,]*, front, asked by 12 in \S+[\\/]q: goes ahead of the branches that joined before it once no stack's run is under way and no red stack is being searched, caller 12 gone.*\n {2}2\. a .*\n {2}3\. b /m,
    );
  });

  it("names each test past 40% of its limit in 3 or more of its job's last 5 queue runs as slow for good, for its owner's item, the most often first, but not one past it in 2, nor one on the exempt list, nor one whose file next lacks", async () => {
    const f = fake();
    // Five commits of next, each tested on queue, as five landings leave them.
    for (const n of ["a", "b", "c", "d", "e"]) {
      commitOnNext(`${n}.test.ts`, n);
      git(["push", "-q", "--force", "forgejo", "next:queue"], main);
      f.pollMs = RUN_MS;
      await f.deps.sleep(RUN_MS);
    }
    const shas = [...new Set(f.queue().map((r) => r.sha))];
    expect(shas).toHaveLength(5);
    const listed = exempt[0]!;
    const job = listed.job;
    const slow = (test: string) =>
      ({ test, project: "in process", ms: 13_000, limit: 30_000 }) as Flagged;
    // Which tests each run flagged, oldest run first, as its job's statuses
    // record them: c was past it twice, a twice, b three times, and a test
    // of a branch that was ejected three times, whose file next lacks.
    const runs = [
      ["c.test.ts > once", "gone.test.ts > was ejected"],
      ["b.test.ts > waits", listed.test, "gone.test.ts > was ejected"],
      ["a.test.ts > opens", "b.test.ts > waits", listed.test, "gone.test.ts > was ejected"],
      ["c.test.ts > once"],
      ["a.test.ts > opens", "b.test.ts > waits", listed.test],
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
      /^slow for good: tests past 40% of their limit in 3 or more of their job's last 5 queue runs, which fails no run; each is an item for its owner, due in 3 days /,
    );
    expect(section).toEqual([
      expect.stringMatching(
        new RegExp(
          `^  b\\.test\\.ts > waits \\(${job}\\): past 40% in 3 of its job's last 5 queue runs; last changed on next in [0-9a-f]{10} "b\\.test\\.ts: b"$`,
        ),
      ),
    ]);
  });

  it("shows the newest verdict of each job of the full screens run on next, a red one whole with its blame and a run that gave none as such, and names a screens test past 40% in 3 of its job's last 5 full runs as slow for good", async () => {
    const f = fake();
    // Six commits of next, each one an hourly run's, the newest first.
    const shas: Array<string> = [];
    for (const n of ["a", "b", "c", "d", "e", "f"]) {
      commitOnNext(`${n}.test.ts`, n);
      shas.unshift(remoteRef("refs/heads/next") ?? "");
    }
    f.workflowRuns = shas.map((sha, i) => ({
      index_in_repo: 100 - i,
      prettyref: "next",
      workflow_id: "screens.yml",
      commit_sha: sha,
    }));
    const job = "screens linux";
    const verdict = (sha: string, status: string, description: string) => ({
      context: `screens on next / ${job}`,
      status,
      target_url: link(Number.parseInt(sha.slice(0, 6), 16)),
      description,
    });
    const blame = `failed: f.test.ts\nred since ${shas[0]!.slice(0, 10)}\nlandings since the last green run, ${shas[1]!.slice(0, 10)}:\n  ${shas[0]!.slice(0, 10)} f.test.ts: f`;
    // The newest run on Windows ended before its tests ran; the one before was green.
    f.statuses.set(shas[0]!, [
      verdict(shas[0]!, "failure", blame),
      {
        ...verdict(shas[0]!, "error", "no verdict: the job ended before its tests ran"),
        context: "screens on next / screens windows",
      },
    ]);
    f.statuses.set(shas[1]!, [
      verdict(shas[1]!, "success", "passed"),
      { ...verdict(shas[1]!, "success", "passed"), context: "screens on next / screens windows" },
    ]);
    for (const sha of shas.slice(2)) f.statuses.set(sha, [verdict(sha, "success", "passed")]);
    // a.test.ts past 40% in 3 of the 5 newest full runs, the sixth aside; b in 2.
    const slow = (test: string) =>
      ({ test, project: "screens", ms: 20_000, limit: 45_000 }) as Flagged;
    const runs = [
      ["a.test.ts > opens"],
      ["b.test.ts > waits"],
      ["a.test.ts > opens", "b.test.ts > waits"],
      [],
      ["a.test.ts > opens"],
      ["b.test.ts > waits"],
    ];
    shas.forEach((sha, i) => {
      const tests = (runs[i] ?? []).map(slow);
      f.headroomSeen.set(sha, new Map([[job, encodeSeen(tests, 3000)]]));
      f.headroom.set(sha, new Map([[job, tests.map(describeFlagged).join("\n")]]));
    });

    const look = f.caller(3);
    await status(main, look.deps);

    const at = look.lines.findIndex((l) => l.startsWith("screens on next:"));
    expect(at).toBeGreaterThan(-1);
    expect(look.lines.slice(at + 1, at + 8)).toEqual([
      `  ${job}: red at ${shas[0]!.slice(0, 10)} ${link(Number.parseInt(shas[0]!.slice(0, 6), 16))}`,
      ...blame.split("\n").map((l) => `    ${l}`),
      `  screens windows: no verdict at ${shas[0]!.slice(0, 10)} ${link(Number.parseInt(shas[0]!.slice(0, 6), 16))}`,
      `  screens windows: green at ${shas[1]!.slice(0, 10)} ${link(Number.parseInt(shas[1]!.slice(0, 6), 16))}`,
    ]);
    const slowAt = look.lines.findIndex((l) => l.startsWith("slow for good:"));
    const rest = look.lines.slice(slowAt + 1);
    expect(rest.slice(0, rest.findIndex((l) => !l.startsWith("  ")) >>> 0)).toEqual([
      expect.stringMatching(
        /^ {2}a\.test\.ts > opens \(screens linux\): past 40% in 3 of its job's last 5 full runs on next; last changed on next in [0-9a-f]{10} "a\.test\.ts: a"$/,
      ),
    ]);
  });

  it("says which exempt tests can leave the list: those under 40% of their limit in 3 of their job's last 5 queue runs, not counting a run whose record was cut short", async () => {
    const f = fake();
    // Four commits of next, each tested on queue, as four landings leave them.
    for (const n of ["a", "b", "c", "d"]) {
      commitOnNext(`${n}.test.ts`, n);
      git(["push", "-q", "--force", "forgejo", "next:queue"], main);
      f.pollMs = RUN_MS;
      await f.deps.sleep(RUN_MS);
    }
    const shas = [...new Set(f.queue().map((r) => r.sha))];
    expect(shas.length).toBeGreaterThanOrEqual(4);
    const listed = exempt[0]!;
    const named = (test: string) =>
      ({ test, project: "screens", ms: 20_000, limit: 30_000 }) as Flagged;
    const other = encodeSeen([named("x.test.ts > another test")], 3000);
    const with_ = encodeSeen([named(listed.test)], 3000);
    // As the records encodeSeen makes, one per run of the exempt test's job.
    const record = (descriptions: ReadonlyArray<string>) => {
      f.headroomSeen.clear();
      shas.forEach((sha, i) =>
        f.headroomSeen.set(sha, new Map([[listed.job, descriptions[i] ?? other]])),
      );
    };
    const leaving = `${listed.test} (${listed.job}): can leave the exempt list`;
    const lookAt = async () => {
      const look = f.caller(3 + Math.floor(Math.random() * 1000));
      await status(main, look.deps);
      return look.lines.join("\n");
    };

    // Under 40% in 3 of the last 4 runs, past it in the 4th.
    record([with_, other, other, other]);
    expect(await lookAt()).toContain(
      `${leaving}: under 40% in 3 of its job's last ${shas.length} queue runs`,
    );

    // Past it in 2 of 4: under in only 2.
    record([with_, with_, other, other]);
    expect(await lookAt()).not.toContain(leaving);

    // A record cut short says nothing of the test.
    record(shas.map(() => `${other} …`));
    expect(await lookAt()).not.toContain(leaving);
  });

  it("names each file next's runs flagged past 60 s that vitest.config.ts doesn't start first, by its slowest job's time, the slowest first, with the branch that last changed it", async () => {
    const f = fake();
    for (const n of ["z", "a"])
      expect(await land(n, { keep: false }, branchWith(n, `${n}.test.ts`, n), f.deps)).toBe(LANDED);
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
  it("doesn't call the queue stalled while pnpm land with no branch drives it", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.kill = (pid, point) => pid === 1 && point === "after pushing queue";
    await expect(land("part", { keep: false }, dir, f.deps)).rejects.toThrow(Crash);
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
    expect(text).toMatch(/1\. part [0-9a-f]{10}, joined .*, caller 1 gone/);
    expect(text).not.toContain("stalled");
  });
});
