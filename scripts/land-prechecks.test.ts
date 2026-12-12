// pnpm land's checks before a branch joins: those that stop it at once
// (static, an older checkout), the runs of its real-tool and screens tests on
// the gate's runners and of the quarantines it lifts, and the queue's state
// version.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { git, gitOk } from "./git.ts";
import { drive, land, LANDED, REFUSED, relatedTests, status, waitFor } from "./land.ts";
import {
  branchWith,
  branchWithFiles,
  commitFilesOnNext,
  fake,
  link,
  main,
  notIdle,
  repos,
  writeStateNow,
} from "./land.fake.ts";
import { readState, STATE_REF } from "./queue/store.ts";
repos();

/** The queue's whole log: each state change's message, which the flow collector reads. */
const stateLog = (): string => git(["log", "--format=%B", STATE_REF], main);

/** Another caller's join between this one's idle check and its own: the queue is busy now. */
const busyNow = () =>
  writeStateNow(
    (s) => ({ ...s, stopped: { at: 0, sha: "0".repeat(40), why: "another caller's join" } }),
    "stopped: another caller's join",
  );

/** The queue's state as a land.ts of another version wrote it: one this checkout can't read. */
const stateOfVersion99 = () => {
  const blob = spawnSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: main,
    input: JSON.stringify({ version: 99 }),
    encoding: "utf8",
  }).stdout.trim();
  const tree = spawnSync("git", ["mktree"], {
    cwd: main,
    input: `100644 blob ${blob}\tstate.json\n`,
    encoding: "utf8",
  }).stdout.trim();
  git(["update-ref", STATE_REF, git(["commit-tree", tree, "-m", "v99"], main).trim()], main);
};

describe("pnpm land: refusals", () => {
  it("a refused join leaves a line in the queue's log for each failing test, and one that names no test still leaves its line", async () => {
    const dir = branchWith("part");
    await notIdle();
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const at = sha.slice(0, 10);
    const f = fake();
    f.relatedTests = () => ({
      ok: false,
      text: "FAIL  |in process| packages/core/test/tasks.test.ts > a task starts\nAssertionError: expected 1 to be 2\n",
    });
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    f.relatedTests = () => ({ ok: true, text: "" });
    f.toolsTests = () => ["packages/core/test/media.tools.test.ts"];
    f.toolsCheck = async (a) =>
      a.sha === sha
        ? {
            kind: "failed",
            ms: 0,
            link: link(7),
            text: [
              "manual failed:",
              "  FAIL  |real tools| packages/core/test/media.tools.test.ts > merges a DASH",
              "    AssertionError: expected 1 to be 2",
              "  FAIL  |real tools| packages/core/test/media.tools.test.ts > keeps subtitles",
              "    Error: boom",
            ].join("\n"),
          }
        : { kind: "passed", ms: 0, link: link(6) };
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    f.toolsTests = () => [];
    f.relatedTests = () => ({ ok: false, text: "crashed\n" });
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    const log = stateLog().split("\n");
    expect(log.filter((l) => l.startsWith("join refused"))).toEqual([
      `join refused part at ${at}: in process: no failing test named`,
      `join refused part at ${at}: real tools on Linux: packages/core/test/media.tools.test.ts > merges a DASH`,
      `join refused part at ${at}: real tools on Linux: packages/core/test/media.tools.test.ts > keeps subtitles`,
      `join refused part at ${at}: in process: packages/core/test/tasks.test.ts > a task starts`,
    ]);
    expect(readState(main).state.entries).toEqual([]);
  });

  it("--status names a test that refused the joins of two branches in the last day as to triage today, counts one that refused a single branch, and forgets refusals older than a day", async () => {
    const f = fake();
    const dirs = new Map<string, string>();
    const refuse = async (branch: string, test: string) => {
      const dir = dirs.get(branch) ?? branchWith(branch);
      dirs.set(branch, dir);
      f.relatedTests = () => ({ ok: false, text: `FAIL  |in process| ${test}\nError: boom\n` });
      expect(await land(branch, { keep: false }, dir, f.deps)).toBe(REFUSED);
    };
    await refuse("old", "packages/core/test/tasks.test.ts > a task starts");
    f.clock.now += 25 * 60 * 60_000;
    await refuse("a", "packages/core/test/tasks.test.ts > a task starts");
    await refuse("b", "packages/core/test/tasks.test.ts > a task ends");
    await refuse("c", "packages/core/test/tasks.test.ts > a task ends");
    await refuse("c", "packages/core/test/tasks.test.ts > a task ends");
    const look = f.caller(9);

    expect(await status(main, look.deps)).toBe(0);

    expect(look.lines.join("\n")).toContain(
      [
        "join refusals, last day:",
        "  triage today: packages/core/test/tasks.test.ts > a task ends: 2 branches (b, c)",
        "  packages/core/test/tasks.test.ts > a task starts: 1 branch (a)",
      ].join("\n"),
    );
  });

  it("a branch that skipped the real-tool tests for an idle queue, which another caller made busy before the branch joined, runs them first, on Linux and Windows", async () => {
    const f = fake();
    f.toolsTests = () => ["packages/core/test/media.tools.test.ts"];
    f.between = (point) => {
      if (point === "between: the idle check and the join") busyNow();
    };
    const dir = branchWith("part");

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.toolsCalls.map((c) => c.runner)).toEqual(["docker", "windows"]);
  });

  // Each boots vitest on the repo, a few seconds on a Windows runner, so each
  // promise is a test of its own.
  const repo = fileURLToPath(new URL("..", import.meta.url));

  it("pnpm's related tests are the in-process project's tests that import the files: a file with tests passes", () => {
    expect(relatedTests(repo, ["scripts/queue/decide.ts"])).toEqual({ ok: true, text: "" });
  });

  it("pnpm's related tests of a file nothing imports pass with none run", () => {
    expect(relatedTests(repo, ["ARCHITECTURE.md"])).toEqual({ ok: true, text: "" });
  });

  it("a branch that fails pnpm check:static is refused with 3 and its output, and never joins the queue", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.staticCheck = () => ({
      ok: false,
      text: "part.ts(3,1): error TS2322: Type 'string' is not assignable to type 'number'.\n",
    });

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain("part fails pnpm check:static");
    expect(f.errors.join("\n")).toContain("error TS2322");
    expect(readState(main).state.entries).toEqual([]);
    expect(f.queue()).toEqual([]);
  });

  it("its static check and related tests each run inside a slot of the Mac's heavy-work limit, freed when they end", async () => {
    const dir = branchWith("part");
    const f = fake();
    const seen: string[] = [];
    f.heavySlot = async (label) => {
      seen.push(`take ${label}`);
      return () => seen.push("free");
    };
    f.staticCheck = () => {
      seen.push("check:static");
      return { ok: true, text: "" };
    };
    f.relatedTests = () => {
      seen.push("related");
      return { ok: false, text: "FAIL  |in process| part.test.ts > adds\n" };
    };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(seen).toEqual([
      "take pnpm land part: check:static",
      "check:static",
      "free",
      "take pnpm land part: related tests",
      "related",
      "free",
    ]);
  });

  it("a checkout whose pnpm land is older than next's refuses before any wait, naming next's change and how to update", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toMatch(
      /older than next's \(1a2b3c4d5 fix\(scripts\): a newer rule for the queue\).*git merge --ff-only forgejo\/next.*rebase part on forgejo\/next and push it/,
    );
    expect(f.asked).toEqual([]);
    expect(f.queue()).toEqual([]);
  });

  it("--status of a checkout whose pnpm land is older than next's runs next's in its place and ends with its exit code, printing nothing itself", async () => {
    const f = fake();
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    const ran: Array<string> = [];
    f.rerun = (_next, stale) => {
      ran.push(stale);
      return 0;
    };
    const look = f.caller(2);

    expect(await status(main, look.deps)).toBe(0);

    expect(ran).toEqual(["1a2b3c4d5 fix(scripts): a newer rule for the queue"]);
    expect(look.lines).toEqual([]);
  });

  it("--status of a checkout whose pnpm land is older than next's, when next's can't be set up, refuses (3) naming next's change and how to update, and changes nothing", async () => {
    const f = fake();
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    const stateBefore = gitOk(["rev-parse", "--verify", "--quiet", STATE_REF], main)
      ? git(["rev-parse", STATE_REF], main).trim()
      : "";
    const look = f.caller(2);

    expect(await status(main, look.deps)).toBe(REFUSED);

    expect(look.errors.join("\n")).toMatch(
      /older than next's \(1a2b3c4d5 fix\(scripts\): a newer rule for the queue\).*git merge --ff-only forgejo\/next/,
    );
    expect(look.lines).toEqual([]);
    const stateAfter = gitOk(["rev-parse", "--verify", "--quiet", STATE_REF], main)
      ? git(["rev-parse", STATE_REF], main).trim()
      : "";
    expect(stateAfter).toBe(stateBefore);
  });

  it.each([
    [
      "--wait",
      "pnpm land --wait part",
      (c: ReturnType<ReturnType<typeof fake>["caller"]>) => waitFor("part", main, c.deps),
    ],
    [
      "--status",
      "pnpm land --status",
      (c: ReturnType<ReturnType<typeof fake>["caller"]>) => status(main, c.deps),
    ],
  ])(
    "%s of a checkout older than next's, on a queue state it can't read, runs next's in its place and ends with its exit code, and refuses naming how to update when next's can't be set up",
    async (_flag, again, run) => {
      stateOfVersion99();
      const f = fake();
      f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
      const ran: Array<string> = [];
      f.rerun = (next, stale) => {
        ran.push(`${next} ${stale}`);
        return 6;
      };

      // next's own run decides the exit code, whatever it is.
      expect(await run(f.caller(2))).toBe(6);
      expect(ran).toEqual([
        `${git(["rev-parse", "forgejo/next"], main).trim()} 1a2b3c4d5 fix(scripts): a newer rule for the queue`,
      ]);

      const refusing = fake();
      refusing.stale = f.stale;
      const caller = refusing.caller(2);
      expect(await run(caller)).toBe(REFUSED);
      expect(caller.errors.join("\n")).toMatch(
        /older than next's \(1a2b3c4d5 fix\(scripts\): a newer rule for the queue\).*git merge --ff-only forgejo\/next in a checkout of next/,
      );
      expect(caller.errors.join("\n")).toContain(`or ${again} from one`);
      expect(caller.errors.join("\n")).not.toContain("version 99");
    },
  );

  it("pnpm land with no branch and no entry waiting refuses with the usage, so a forgotten branch is never read as a landing", async () => {
    const f = fake();
    const driver = f.caller(2);

    expect(await drive(main, driver.deps)).toBe(REFUSED);

    expect(driver.errors.join("\n")).toMatch(
      /no entry waits in the queue.*usage: pnpm land <branch>/,
    );
    expect(readState(main).state.drivers).toEqual([]);
  });

  it("a queue state of another version makes land, pnpm land and --status refuse before anything changes", async () => {
    const dir = branchWith("part");
    stateOfVersion99();
    const f = fake();

    const state = git(["rev-parse", STATE_REF], main).trim();

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(await drive(main, f.caller(2).deps)).toBe(REFUSED);
    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain("version 99");
    expect(look.errors.join("\n")).toContain("version 99");
    expect(f.queue()).toEqual([]);
    expect(git(["rev-parse", STATE_REF], main).trim()).toBe(state);
  });
});

describe("pnpm land: the real-tool tests its changes reach, on Linux and on Windows before it joins", () => {
  const tools = ["packages/core/test/media.tools.test.ts"];
  const treeOf = (rev: string) => git(["rev-parse", `${rev}^{tree}`], main).trim();

  it.each([
    ["Linux", "docker"],
    ["Windows", "windows"],
  ] as const)(
    "a branch whose real-tool tests fail on %s alone is refused with 3 and the failing lines, and never joins; one that passes on both joins, with the checks in the queue's log",
    async (where, runner) => {
      const dir = branchWith("part");
      await notIdle();
      const sha = git(["rev-parse", "HEAD"], dir).trim();
      const f = fake();
      f.toolsTests = () => tools;
      f.toolsCheck = async (a) =>
        a.sha === sha && a.runner === runner
          ? {
              kind: "failed",
              ms: 0,
              link: link(7),
              text: "manual failed:\n  FAIL  |real tools| packages/core/test/media.tools.test.ts > merges a DASH\n    AssertionError: red",
            }
          : { kind: "passed", ms: 0, link: link(6) };

      expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

      // The failing runner's red is run again on next's tree alone, which passes it; a red on
      // Linux ends the check before Windows' runner is asked.
      expect(f.toolsCalls.map((c) => [treeOf(c.sha), c.files, c.runner])).toEqual([
        [treeOf(sha), tools, "docker"],
        ...(runner === "windows" ? [[treeOf(sha), tools, "windows"]] : []),
        [treeOf("forgejo/next"), tools, runner],
      ]);
      expect(f.toolsCalls[2]?.sha).not.toBe(git(["rev-parse", "forgejo/next"], main).trim());
      expect(f.errors.join("\n")).toContain(
        `part fails the real-tool tests its changes reach (1 file) on ${where}`,
      );
      expect(f.errors.join("\n")).toContain("media.tools.test.ts > merges a DASH");
      expect(readState(main).state.entries).toEqual([]);
      expect(stateLog()).toContain(
        `join refused part at ${sha.slice(0, 10)}: real tools on ${where}: packages/core/test/media.tools.test.ts > merges a DASH`,
      );
      const look = fake();
      expect(await status(main, look.deps)).toBe(0);
      expect(look.lines.join("\n")).toContain(
        "packages/core/test/media.tools.test.ts > merges a DASH: 1 branch (part)",
      );

      f.toolsCheck = async (a) => ({
        kind: "passed",
        ms: (a.runner === "docker" ? 4.2 : 6.6) * 60_000,
        link: link(8),
      });
      expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

      expect(f.lines.join("\n")).toContain(`its real-tool tests passed on Windows (${link(8)})`);
      expect(stateLog()).toContain(
        `real-tool tests part at ${sha.slice(0, 10)}: passed on Linux, 1 file in 4.2 min; passed on Windows, 1 file in 6.6 min`,
      );
    },
  );

  it("the real-tool tests run on Windows once Linux's pass; a change that touches nothing Windows does differently runs them on Linux only", async () => {
    const dir = branchWith("part");
    await notIdle();
    const f = fake();
    f.toolsTests = () => tools;

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => c.runner)).toEqual(["docker", "windows"]);

    // Prose touches nothing Windows does differently: no Windows run.
    const prose = branchWithFiles("notes", { "notes.md": "words" });
    const sha = git(["rev-parse", "HEAD"], prose).trim();
    await notIdle();
    f.toolsCalls.length = 0;
    expect(await land("notes", { keep: false }, prose, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => c.runner)).toEqual(["docker"]);
    expect(stateLog()).toContain(
      `real-tool tests notes at ${sha.slice(0, 10)}: passed on Linux, 1 file in 1.0 min; skipped on Windows, its change touches nothing Windows does differently`,
    );
  });

  it("a branch that wrote tests past 40% of their limit in the Windows run of its real tools is refused with 3 and the times; tests it didn't write and Linux's run are not", async () => {
    const own = "scripts/mine.test.ts";
    const slow = `12.4 s of 30 s: ${own} > parks a stack`;
    const slower = `20 s of 30 s: ${own} > parks a stack`;
    const other = "13 s of 30 s: scripts/other.test.ts > is slow";
    const dir = branchWithFiles("part", { "part.txt": "part", [own]: "test('parks a stack')" });
    await notIdle();
    const f = fake();
    f.toolsTests = () => ["packages/core/test/media.tools.test.ts"];
    const tools = (windows: ReadonlyArray<string>, linux: ReadonlyArray<string>) =>
      (f.toolsCheck = async (a) => ({
        kind: "passed",
        ms: 0,
        link: link(6),
        slow: a.runner === "windows" ? windows : linux,
      }));

    tools([slow, other], []);
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain(
      `part wrote tests past 40% of their limit in real tools on Windows (${link(6)})`,
    );
    expect(f.errors.join("\n")).toContain(slow);
    expect(f.errors.join("\n")).not.toContain(other);

    // The same lines from Linux's run, which isn't judged, and a test it didn't write from Windows': it joins.
    tools([other], [slower]);
    f.errors.length = 0;
    expect(await land("part", { keep: false, front: false }, dir, f.deps)).toBe(LANDED);
  });

  it("a branch that lifts a quarantine joins only after the test passes ten times in a row on the runner kind it was skipped on: a failure refuses it with 3 and the test, a check that can't run refuses it too, a skip on no one platform refuses it, and ten passes lift it", async () => {
    const file = "packages/renderer/test/screens/profiles.test.ts";
    const name = "Profiles shows on a core that sends no profiles (listing none)";
    const dir = branchWith("part");
    const f = fake();
    f.lifts = () => [{ file, name, runner: "windows" }];
    f.toolsCheck = async () => ({
      kind: "failed",
      ms: 0,
      link: link(7),
      text: `manual failed:\n  FAIL  |screens| ${file} > ${name}\n    Error: expect(locator).toBeVisible() failed`,
    });

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.toolsCalls.map((c) => [c.runner, c.files, c.repeat, c.name])).toEqual([
      ["windows", [file], 10, "Profiles shows on a core that sends no profiles \\(listing none\\)"],
    ]);
    expect(f.errors.join("\n")).toContain(
      `part lifts the quarantine of ${file} > ${name} on Windows, which needs 10 passes in a row there first, and one failed`,
    );
    expect(readState(main).state.entries).toEqual([]);
    expect(stateLog()).toContain(`quarantine lift on Windows: ${file} > ${name}`);

    f.errors.length = 0;
    f.toolsCheck = async () => ({ kind: "skipped", reason: "no run of the check showed in 3 min" });
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain(
      "and they couldn't be run: no run of the check showed in 3 min: land it again",
    );

    f.errors.length = 0;
    f.toolsCalls.length = 0;
    f.lifts = () => [{ file, name, runner: "unknown" }];
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain(
      `lifts a quarantine in ${file} whose skip isn't on one platform`,
    );
    expect(f.toolsCalls).toEqual([]);

    // A name that can't be told asks for the file's every test ten times: refused, with the way out.
    f.lifts = () => [{ file, runner: "windows" }];
    f.toolsCalls.length = 0;
    f.errors.length = 0;
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain("the test it was on can't be named");
    expect(f.toolsCalls).toEqual([]);

    // Test files it can't read refuse it: that is no pass.
    f.lifts = () => {
      throw new Error("fatal: bad object");
    };
    f.errors.length = 0;
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain("can't be read to tell whether it lifts a quarantine");

    // Two quarantines of one file on one runner are one check, of both names, that file's own run.
    f.lifts = () => [
      { file, name: "a (1)", runner: "windows" },
      { file, name: "b", runner: "windows" },
    ];
    f.toolsCheck = async () => ({ kind: "passed", ms: 60_000, link: link(8) });
    await notIdle();
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => [c.files, c.name])).toEqual([[[file], "a \\(1\\)|b"]]);
    expect(f.lines.join("\n")).toContain(
      `${file} > a (1), ${file} > b passed 10 times in a row on Windows (${link(8)}): lifting it`,
    );
  });

  it("the screens tests its changes call for run on Linux with the real-tool tests, never on Windows: one that fails refuses the branch with 3 and its name, and the ones it leaves to the queue's run are said", async () => {
    const screen = "packages/renderer/test/screens/done.test.ts";
    const dir = branchWith("part");
    await notIdle();
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.toolsTests = () => tools;
    f.screensTests = () => ({ run: [screen], left: 9 });
    f.toolsCheck = async (a) =>
      a.runner === "docker" && a.files.includes(screen) && treeOf(a.sha) === treeOf(sha)
        ? {
            kind: "failed",
            ms: 0,
            link: link(7),
            text: `manual failed:\n  FAIL  |screens| ${screen} > lists a done download\n    Error: expect(locator).toBeVisible() failed`,
          }
        : { kind: "passed", ms: 0, link: link(6) };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(
      f.toolsCalls.filter((c) => treeOf(c.sha) === treeOf(sha)).map((c) => [c.runner, c.files]),
    ).toEqual([["docker", [...tools, screen]]]);
    expect(f.errors.join("\n")).toContain(
      "part fails the real-tool and screens tests its changes reach (2 files) on Linux",
    );
    expect(f.errors.join("\n")).toContain(`${screen} > lists a done download`);
    expect(f.lines.join("\n")).toContain(
      "9 screens tests its changes reach (more than 4) are left to the queue's run",
    );
    expect(readState(main).state.entries).toEqual([]);

    // With no real-tool test reached, the screens alone make a Linux check and no Windows one.
    f.toolsTests = () => [];
    f.toolsCalls.length = 0;
    f.toolsCheck = async () => ({ kind: "passed", ms: 3 * 60_000, link: link(8) });
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => [c.runner, c.files])).toEqual([["docker", [screen]]]);
    expect(stateLog()).toContain(
      `real-tool tests part at ${sha.slice(0, 10)}: passed on Linux, 1 file in 3.0 min`,
    );
  });

  it("a real-tool test that fails on next too doesn't refuse the branch, which joins with the log naming it as next's and who last changed it; the failures only the branch brings refuse it, and the others are named as next's", async () => {
    const dash = "packages/core/test/media.tools.test.ts > merges a DASH";
    const subs = "packages/core/test/media.tools.test.ts > keeps subtitles";
    const red = (n: number, ...tests: string[]) => ({
      kind: "failed" as const,
      ms: 0,
      link: link(n),
      text: `manual failed:\n${tests.map((t) => `  FAIL  |real tools| ${t}\n    AssertionError: red`).join("\n")}`,
    });
    commitFilesOnNext({ "packages/core/test/media.tools.test.ts": "changed on next" });
    const nextTree = treeOf("forgejo/next");
    const nextTip = git(["rev-parse", "forgejo/next"], main).trim();
    // The branch changes the file too, so who last changed it on next differs from who did on the branch.
    const dir = branchWithFiles("part", {
      "part.txt": "part",
      "packages/core/test/media.tools.test.ts": "changed on the branch",
    });
    await notIdle();
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.toolsTests = () => tools;
    f.toolsCheck = async (a) =>
      a.runner !== "windows"
        ? { kind: "passed", ms: 0, link: link(6) }
        : treeOf(a.sha) === nextTree
          ? red(8, dash)
          : red(7, dash, subs);

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(
      f.toolsCalls.filter((c) => c.runner === "windows").map((c) => [treeOf(c.sha), c.files]),
    ).toEqual([
      [treeOf(sha), tools],
      [nextTree, tools],
    ]);
    expect(f.errors.join("\n")).toContain(subs);
    expect(f.errors.join("\n")).toMatch(/fail on next itself[^\n]*merges a DASH/);
    expect(stateLog()).toContain(
      `join refused part at ${sha.slice(0, 10)}: real tools on Windows: ${subs}`,
    );
    expect(stateLog()).not.toContain(`real tools on Windows: ${dash}`);

    f.toolsCheck = async (a) =>
      a.runner !== "windows"
        ? { kind: "passed", ms: 0, link: link(6) }
        : red(treeOf(a.sha) === nextTree ? 8 : 7, dash, subs);
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.lines.join("\n")).toMatch(
      /real-tool tests that fail on Windows fail on next itself[^\n]*media\.tools\.test\.ts > merges a DASH[^\n]*last changed on next in/,
    );
    expect(f.lines.join("\n")).toContain(nextTip.slice(0, 7));
    expect(stateLog()).toMatch(
      /real-tool tests part at \w+: [^\n]*failing on next itself on Windows, [^\n]*merges a DASH[^\n]*last changed on next in/,
    );
  });

  it("a red real-tool check whose rerun on next gives no verdict still refuses the branch", async () => {
    const dir = branchWith("part");
    await notIdle();
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.toolsTests = () => tools;
    f.toolsCheck = async (a) =>
      a.runner !== "windows"
        ? { kind: "passed", ms: 0, link: link(6) }
        : a.sha === sha
          ? {
              kind: "failed",
              ms: 0,
              link: link(7),
              text: "manual failed:\n  FAIL  |real tools| packages/core/test/media.tools.test.ts > merges a DASH\n    AssertionError: red",
            }
          : { kind: "skipped", reason: "no run of the check showed in 3 min" };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain("merges a DASH");
    expect(f.errors.join("\n")).not.toContain("fail on next itself");
  });

  it("is not run for a branch no real-tool test reaches, for one asked to go first, or while the queue is idle, and a check with no verdict joins the branch, saying why", async () => {
    const f = fake();
    f.toolsCheck = async () => ({ kind: "skipped", reason: "no run of the check showed in 3 min" });

    expect(await land("a", { keep: false }, branchWith("a"), f.deps)).toBe(LANDED);
    expect(f.toolsCalls).toEqual([]);

    f.toolsTests = () => tools;
    const front = branchWith("front");
    await notIdle();
    expect(await land("front", { keep: false, front: true }, front, f.deps)).toBe(LANDED);
    expect(f.toolsCalls).toEqual([]);

    const idle = branchWith("idle");
    const idleAt = git(["rev-parse", "HEAD"], idle).trim().slice(0, 10);
    expect(await land("idle", { keep: false }, idle, f.deps)).toBe(LANDED);
    expect(f.toolsCalls).toEqual([]);
    expect(f.lines.join("\n")).toContain(
      "joining without the real-tool tests on Linux and Windows: the queue was idle",
    );
    expect(stateLog()).toContain(
      `real-tool tests idle at ${idleAt}: skipped on Linux and Windows, the queue was idle`,
    );

    const busy = branchWith("busy");
    await notIdle();
    expect(await land("busy", { keep: false }, busy, f.deps)).toBe(LANDED);
    expect(f.toolsCalls).toHaveLength(2);
    expect(f.lines.join("\n")).toContain(
      "joining without the real-tool tests on Windows: no run of the check showed in 3 min",
    );
  });
});
