// pnpm land's checks before a branch joins: those that stop it at once
// (static, an older checkout), the runs of its real-tool and screens tests on
// the gate's runners and of the quarantines it lifts, and the queue's state
// version.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { git, gitOk } from "./git.ts";
import {
  CHECK_MARGIN_MS,
  drive,
  EJECTED,
  FOLLOW_MS,
  land,
  LANDED,
  REFUSED,
  relatedTests,
  runCommand,
  status,
} from "./land.ts";
import {
  after,
  branchWith,
  branchWithFiles,
  commit,
  commitFilesOnNext,
  fake,
  fulfilled,
  link,
  main,
  notIdle,
  repos,
  T0,
  writeStateNow,
} from "./land.fake.ts";
import { join as joinQueue } from "./queue/decide.ts";
import { readState, STATE_REF, type State } from "./queue/store.ts";
repos();

/** What the join's log line says of a check on Windows that runs beside the queue. */
const WINDOWS_RUNNING = "on Windows beside the queue, reported once it ends";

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
  it("--status names a test that refused the joins of two branches in the last day as to triage today, counts one that refused a single branch, and forgets refusals older than a day", async () => {
    const f = fake();
    const dirs = new Map<string, string>();
    const refuse = async (branch: string, test: string) => {
      const dir = dirs.get(branch) ?? branchWith(branch);
      dirs.set(branch, dir);
      f.relatedTests = () => ({ ok: false, text: `FAIL  |in process| ${test}\nError: boom\n` });
      expect(await land(branch, { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);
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
        "failed join checks, last day:",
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

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);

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

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain("part fails pnpm check:static");
    expect(f.errors.join("\n")).toContain("error TS2322");
    expect(readState(main).state.entries).toEqual([]);
    expect(f.queue()).toEqual([]);
  });

  it("a checkout whose pnpm land is older than next's refuses before any wait, naming next's change and how to update", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";

    expect(
      await runCommand(
        { kind: "land", branch: "part", opts: { hold: true, keep: false } },
        dir,
        f.deps,
      ),
    ).toBe(REFUSED);

    expect(f.errors.join("\n")).toMatch(
      /older than next's \(1a2b3c4d5 fix\(scripts\): a newer rule for the queue\).*git merge --ff-only forgejo\/next.*rebase this one's branch on forgejo\/next and push it/,
    );
    expect(f.asked).toEqual([]);
    expect(f.queue()).toEqual([]);
  });

  it("--status of a checkout whose pnpm land is older than next's, when next's can't be set up, shows this checkout's view after a line naming next's change, and changes nothing", async () => {
    const f = fake();
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    const stateBefore = gitOk(["rev-parse", "--verify", "--quiet", STATE_REF], main)
      ? git(["rev-parse", STATE_REF], main).trim()
      : "";
    const look = f.caller(2);

    expect(await runCommand({ kind: "status" }, main, look.deps)).toBe(0);

    expect(look.lines[0]).toBe(
      "this checkout's pnpm land answers, not next's, and may be older: this checkout's pnpm land is older than next's (1a2b3c4d5 fix(scripts): a newer rule for the queue), and next's couldn't be set up",
    );
    expect(look.lines).toContain("no entry waits");
    const stateAfter = gitOk(["rev-parse", "--verify", "--quiet", STATE_REF], main)
      ? git(["rev-parse", STATE_REF], main).trim()
      : "";
    expect(stateAfter).toBe(stateBefore);
  });

  it.each([
    ["--wait", { kind: "wait", branch: "part" }],
    ["--status", { kind: "status" }],
  ] as const)(
    "%s of a checkout older than next's, on a queue state it can't read, runs next's in its place and ends with its exit code",
    async (_flag, command) => {
      stateOfVersion99();
      const f = fake();
      f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
      const ran: Array<string> = [];
      f.rerun = (next, stale) => {
        ran.push(`${next} ${stale}`);
        return 6;
      };

      // next's own run decides the exit code, whatever it is.
      expect(await runCommand(command, main, f.caller(2).deps)).toBe(6);
      expect(ran).toEqual([
        `${git(["rev-parse", "forgejo/next"], main).trim()} 1a2b3c4d5 fix(scripts): a newer rule for the queue`,
      ]);
    },
  );

  it("--wait of a checkout older than next's, on a queue state it can't read, refuses naming how to update when next's can't be set up", async () => {
    stateOfVersion99();
    const f = fake();
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    const caller = f.caller(2);

    expect(await runCommand({ kind: "wait", branch: "part" }, main, caller.deps)).toBe(REFUSED);

    expect(caller.errors.join("\n")).toMatch(
      /older than next's \(1a2b3c4d5 fix\(scripts\): a newer rule for the queue\).*git merge --ff-only forgejo\/next in a checkout of next.*then run it again/,
    );
    expect(caller.errors.join("\n")).not.toContain("version 99");
  });

  it("a queue state of another version makes land, pnpm land and --status refuse before anything changes", async () => {
    const dir = branchWith("part");
    stateOfVersion99();
    const f = fake();
    f.drives = false;

    const state = git(["rev-parse", STATE_REF], main).trim();

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(await drive(main, f.caller(2).deps)).toBe(REFUSED);
    const look = f.caller(3);
    expect(await status(main, look.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain("version 99");
    expect(look.errors.join("\n")).toContain("version 99");
    expect(f.queue()).toEqual([]);
    expect(git(["rev-parse", STATE_REF], main).trim()).toBe(state);
  });
});

describe("pnpm land: the real-tool tests its changes reach, on Linux before it joins and on Windows beside the queue", () => {
  const tools = ["packages/core/test/media.tools.test.ts"];
  const treeOf = (rev: string) => git(["rev-parse", `${rev}^{tree}`], main).trim();

  const red = (n: number, ...tests: string[]) => ({
    kind: "failed" as const,
    ms: 0,
    link: link(n),
    text: `manual failed:\n${tests.map((t) => `  FAIL  |real tools| ${t}\n    AssertionError: red`).join("\n")}`,
  });
  const dashTest = "packages/core/test/media.tools.test.ts > merges a DASH";

  it("a branch whose real-tool tests fail on Windows is in the queue already and stays there: the red goes to its caller and the queue's log, which --status counts, and the queue's own run judges it", async () => {
    const dir = branchWith("part");
    await notIdle();
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.toolsTests = () => tools;
    f.toolsCheck = async (a) =>
      a.sha === sha && a.runner === "windows"
        ? red(7, dashTest)
        : { kind: "passed", ms: 0, link: link(6) };
    // The queue's Windows suite fails the stack too.
    f.breaks = [{ files: ["part.txt"], test: dashTest }];

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(EJECTED);
    // Its driver is done before the queue is made busy again.
    await f.driverOf(f);

    expect(f.toolsCalls.map((c) => [treeOf(c.sha), c.files, c.runner])).toEqual([
      [treeOf(sha), tools, "docker"],
      [treeOf(sha), tools, "windows"],
      [treeOf("forgejo/next"), tools, "windows"],
    ]);
    expect(f.errors.join("\n")).toContain(
      "part fails the real-tool tests its changes reach (1 file) on Windows",
    );
    expect(f.errors.join("\n")).toContain(dashTest);
    // It went into a stack, whose run ejected it: no withdrawal.
    expect(readState(main).state.entries.map((e) => [e.branch, e.outcome?.kind])).toEqual([
      ["part", "ejected"],
    ]);
    expect(stateLog()).toContain(
      `join reported part at ${sha.slice(0, 10)}: real tools on Windows: ${dashTest}`,
    );
    expect(stateLog()).toContain(`real-tool tests part at ${sha.slice(0, 10)}: failed on Windows`);
    const look = fake();
    expect(await status(main, look.deps)).toBe(0);
    expect(look.lines.join("\n")).toContain(`${dashTest}: 1 branch (part)`);

    // A red on Windows the queue's run passes: the branch lands.
    const other = branchWith("other");
    const otherAt = git(["rev-parse", "HEAD"], other).trim();
    f.toolsCheck = async (a) =>
      a.sha === otherAt && a.runner === "windows"
        ? red(9, dashTest)
        : { kind: "passed", ms: 0, link: link(6) };
    await notIdle();
    expect(await land("other", { hold: true, keep: false }, other, f.deps)).toBe(LANDED);
    expect(f.errors.join("\n")).toContain(
      "other fails the real-tool tests its changes reach (1 file) on Windows",
    );
  });

  it("a rejoin runs only the real-tool and screens tests that what changed since its last passed check reaches, and says what it kept", async () => {
    const gallery = "packages/core/test/gallery.tools.test.ts";
    const screen = "packages/renderer/test/screens/queue.test.ts";
    const dir = branchWith("part");
    await notIdle();
    const first = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.toolsTests = () => [...tools, gallery];
    f.screensTests = () => ({ run: [screen], left: 0 });
    // Windows fails the first join, after Linux's check passed, and so does its stack's run.
    f.toolsCheck = async (a) =>
      a.sha === first && a.runner === "windows"
        ? red(7, dashTest)
        : { kind: "passed", ms: 60_000, link: link(6) };
    f.breaks = [{ files: ["part.txt"], test: dashTest }];
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(EJECTED);
    // Its driver is done before the queue is made busy again.
    await f.driverOf(f);
    f.breaks = [];

    // Next moves under it, reaching one of its real-tool tests.
    commitFilesOnNext({ "packages/core/src/gallery.ts": "export const g = 1;\n" });
    f.reached = (_, paths) =>
      paths.includes("packages/core/src/gallery.ts") ? [gallery] : undefined;
    f.toolsCalls.length = 0;
    await notIdle();
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);

    expect(f.toolsCalls.map((c) => [c.runner, c.files])).toEqual([
      ["docker", [gallery]],
      ["windows", [...tools, gallery]],
    ]);
    const kept = `2 files passed at ${first.slice(0, 10)}, an earlier join of part, and nothing changed since reaches them`;
    expect(f.lines.join("\n")).toContain(
      `its real-tool and screens tests passed on Linux (${link(6)}); the other ${kept}`,
    );
    expect(stateLog()).toContain(
      `: passed on Linux, 1 file in 1.0 min; ${kept}; ${WINDOWS_RUNNING}`,
    );
    expect(stateLog()).toContain(
      `real-tool tests part at ${first.slice(0, 10)}: passed on Windows, 2 files in 1.0 min`,
    );
  });

  it("a check with no verdict, or whose failures next fails too, records no pass: the branch's next join runs it in full", async () => {
    const dir = branchWith("part");
    await notIdle();
    const f = fake();
    f.toolsTests = () => tools;
    // Nothing the branch changes next reaches them: only a recorded pass is missing.
    f.reached = () => [];
    f.toolsCheck = async (a) =>
      a.runner === "docker"
        ? { kind: "skipped", reason: "no runner took it" }
        : {
            kind: "failed",
            ms: 0,
            link: link(7),
            text: "manual failed:\n  FAIL  |real tools| packages/core/test/media.tools.test.ts > merges a DASH\n    AssertionError: red",
          };
    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);
    expect(f.lines.join("\n")).toContain("fail on next itself");

    // A module, which imports trace, and one that touches what Windows does differently.
    commit(dir, "packages/core/src/part2.ts", 'export { tmpdir } from "node:os";\n');
    git(["push", "-q", "forgejo", "part"], dir);
    f.toolsCheck = async () => ({ kind: "passed", ms: 60_000, link: link(8) });
    f.toolsCalls.length = 0;
    await notIdle();
    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => [c.runner, c.files])).toEqual([
      ["docker", tools],
      ["windows", tools],
    ]);
  });

  it("a branch whose own screens test passed slowly joins the queue", async () => {
    const own = "packages/renderer/test/screens/mine.test.ts";
    const dir = branchWithFiles("part", { [own]: "test('shows a thousand rows')" });
    const f = fake();
    f.screensTests = () => ({ run: [own], left: 0 });
    f.toolsCheck = async () => ({
      kind: "passed",
      ms: 20_000,
      link: link(6),
      slow: [`20 s of 45 s: ${own} > shows a thousand rows`],
    });
    await notIdle();
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.some((c) => c.files.includes(own))).toBe(true);
  });

  /** `name` at `dir`'s commit, ejected by the queue for `file` in the Windows suite. */
  const ejectedFor = (name: string, dir: string, file: string): string => {
    const vetted = git(["rev-parse", "HEAD"], dir).trim();
    const base = git(["rev-parse", "forgejo/next"], main).trim();
    writeStateNow((s) => {
      const r = joinQueue(s, {
        branch: name,
        base,
        vetted,
        caller: { pid: 9, start: null },
        now: T0,
      });
      const outcome = {
        kind: "ejected" as const,
        at: T0,
        sha: vetted,
        link: link(5),
        failures: [
          "windows suite failed:",
          `  FAIL  |screens| ${file} > Show more adds no rows twice`,
        ],
        flake: false,
      };
      return {
        ...r.state,
        entries: r.state.entries.map((e) => (e.id === r.id ? { ...e, outcome } : e)),
      };
    }, `ejected ${name}`);
    return vetted;
  };

  it("a branch the queue ejected for a test file joins again only after that file passes five times in a row on the runner kind that failed it: a failure refuses it with 3, the file and the run, which --status counts among the failed join checks, and five passes let it join and land", async () => {
    const file = "packages/renderer/test/screens/arroxyView.test.ts";
    const dir = branchWith("part");
    const vetted = ejectedFor("part", dir, file);
    const f = fake();
    f.toolsCheck = async () => ({
      kind: "failed",
      ms: 0,
      link: link(7),
      text: `manual failed:\n  FAIL  |screens| ${file} > Show more adds no rows twice\n    TimeoutError: locator.click`,
    });

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.toolsCalls.map((c) => [c.runner, c.files, c.repeat, c.suite])).toEqual([
      ["windows", [file], 5, true],
    ]);
    expect(f.errors.join("\n")).toContain(
      `part was ejected for ${file} (${link(5)}), so it joins again once that file passes 5 times in a row on Windows, and it failed again: ${link(7)}`,
    );
    expect(readState(main).state.entries.filter((e) => e.outcome === undefined)).toEqual([]);
    expect(stateLog()).toContain(
      `rejoin repeats on Windows: ${file} > Show more adds no rows twice`,
    );
    const look = f.caller(9);
    expect(await status(main, look.deps)).toBe(0);
    expect(look.lines.join("\n")).toContain(
      [
        "failed join checks, last day:",
        `  ${file} > Show more adds no rows twice: 1 branch (part)`,
      ].join("\n"),
    );

    f.toolsCalls.length = 0;
    f.toolsCheck = async () => ({ kind: "passed", ms: 60_000, link: link(8) });
    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => c.repeat)).toEqual([5]);
    expect(stateLog()).toContain(
      `rejoin repeats part at ${vetted.slice(0, 10)}: ${file} on Windows: passed 5 times`,
    );
  });

  it("a branch the queue ejected for a test file joins without its repeats when they give no verdict, saying why", async () => {
    const file = "packages/renderer/test/screens/arroxyView.test.ts";
    const dir = branchWith("part");
    ejectedFor("part", dir, file);
    const f = fake();
    f.toolsCheck = async () => ({ kind: "skipped", reason: "no run of the check showed in 3 min" });

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.lines.join("\n")).toContain(
      "and they couldn't be run: no run of the check showed in 3 min: joining without them",
    );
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

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);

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
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain(
      "and they couldn't be run: no run of the check showed in 3 min: land it again",
    );

    f.errors.length = 0;
    f.toolsCalls.length = 0;
    f.lifts = () => [{ file, name, runner: "unknown" }];
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain(
      `lifts a quarantine in ${file} whose skip isn't on one platform`,
    );
    expect(f.toolsCalls).toEqual([]);

    // A name that can't be told asks for the file's every test ten times: refused, with the way out.
    f.lifts = () => [{ file, runner: "windows" }];
    f.toolsCalls.length = 0;
    f.errors.length = 0;
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain("the test it was on can't be named");
    expect(f.toolsCalls).toEqual([]);

    // Test files it can't read refuse it: that is no pass.
    f.lifts = () => {
      throw new Error("fatal: bad object");
    };
    f.errors.length = 0;
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);
    expect(f.errors.join("\n")).toContain("can't be read to tell whether it lifts a quarantine");

    // Two quarantines of one file on one runner are one check, of both names, that file's own run.
    f.lifts = () => [
      { file, name: "a (1)", runner: "windows" },
      { file, name: "b", runner: "windows" },
    ];
    f.toolsCheck = async () => ({ kind: "passed", ms: 60_000, link: link(8) });
    await notIdle();
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => [c.files, c.name])).toEqual([[[file], "a \\(1\\)|b"]]);
    expect(f.lines.join("\n")).toContain(
      `${file} > a (1), ${file} > b passed 10 times in a row on Windows (${link(8)}): lifting it`,
    );
  });

  it("the screens tests its changes call for run on Linux with the real-tool tests, never on Windows: one that fails refuses the branch with 3 and its name, and the ones it leaves to the queue's run are said", async () => {
    const screen = "packages/renderer/test/screens/finished.test.ts";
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

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);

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
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => [c.runner, c.files])).toEqual([["docker", [screen]]]);
    expect(stateLog()).toContain(
      `real-tool tests part at ${sha.slice(0, 10)}: passed on Linux, 1 file in 3.0 min`,
    );
  });

  it("a real-tool test on Windows that fails on next too is named as next's, with who last changed it, in the log; the failures only the branch brings are reported as its own", async () => {
    const dash = dashTest;
    const subs = "packages/core/test/media.tools.test.ts > keeps subtitles";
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
    f.breaks = [{ files: ["part.txt"], test: subs }];

    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(EJECTED);
    // Its driver is done before the queue is made busy again.
    await f.driverOf(f);

    expect(
      f.toolsCalls.filter((c) => c.runner === "windows").map((c) => [treeOf(c.sha), c.files]),
    ).toEqual([
      [treeOf(sha), tools],
      [nextTree, tools],
    ]);
    expect(f.errors.join("\n")).toContain(subs);
    expect(f.errors.join("\n")).toMatch(/fail on next itself[^\n]*merges a DASH/);
    expect(stateLog()).toContain(
      `join reported part at ${sha.slice(0, 10)}: real tools on Windows: ${subs}`,
    );
    expect(stateLog()).not.toContain(`real tools on Windows: ${dash}`);

    // Every failure is next's: nothing is reported as the branch's.
    f.breaks = [];
    f.errors.length = 0;
    f.toolsCheck = async (a) =>
      a.runner !== "windows"
        ? { kind: "passed", ms: 0, link: link(6) }
        : red(treeOf(a.sha) === nextTree ? 8 : 7, dash, subs);
    const two = branchWith("two");
    await notIdle();
    expect(await land("two", { hold: true, keep: false }, two, f.deps)).toBe(LANDED);
    expect(f.errors.join("\n")).not.toContain("fails the real-tool tests");

    expect(f.lines.join("\n")).toMatch(
      /real-tool tests that fail on Windows fail on next itself[^\n]*media\.tools\.test\.ts > merges a DASH[^\n]*last changed on next in/,
    );
    expect(f.lines.join("\n")).toContain(nextTip.slice(0, 7));
    expect(stateLog()).toMatch(
      /real-tool tests two at \w+: [^\n]*failing on next itself on Windows, [^\n]*merges a DASH[^\n]*last changed on next in/,
    );
  });

  it.each([
    [4, true],
    [3, false],
  ])(
    "with %i other entries waiting for a stack, the Linux check waits on past 25 minutes while they still wait: %s",
    async (waiting, holds) => {
      const f = fake();
      f.toolsTests = () => tools;
      // Red on the branch, green on next: it is refused before it joins.
      f.toolsCheck = async () =>
        f.toolsCalls.length === 1
          ? { kind: "failed", ms: 60_000, link: link(1), text: `FAIL  ${tools[0]} > merges` }
          : { kind: "passed", ms: 60_000, link: link(2) };
      const base = git(["rev-parse", "forgejo/next"], main).trim();
      writeStateNow((s) => {
        let state: State = {
          ...s,
          stopped: { at: 0, sha: "0".repeat(40), why: "a test's busy queue" },
        };
        for (let n = 0; n < waiting; n++)
          state = joinQueue(state, {
            branch: `other-${n}`,
            base,
            vetted: base,
            caller: { pid: 9, start: null },
            now: T0,
          }).state;
        return state;
      }, "joined: others");

      expect(await land("busy", { keep: false }, branchWith("busy"), f.deps)).toBe(3);

      const linux = f.toolsCalls[0];
      expect(linux?.runner).toBe("docker");
      expect(linux?.holds?.() ?? false).toBe(holds);
      expect(linux?.until !== undefined).toBe(holds);
    },
  );

  it("a branch whose check on Windows still runs goes into stacks at once, with a branch that joins behind it, and its landing waits for the check's verdict, which may come past 25 minutes, so the queue's log has it: a red that comes after the branch landed is told as only on record", async () => {
    const slow = branchWith("slow");
    const slowAt = git(["rev-parse", "HEAD"], slow).trim().slice(0, 10);
    // Prose touches nothing Windows does differently: Linux's check alone.
    const notes = branchWithFiles("notes", { "notes.md": "words" });
    await notIdle();
    const nextTree = treeOf("forgejo/next");
    const f = fake();
    // Hours of the queue in few looks.
    f.pollMs = 10 * 60_000;
    f.toolsTests = () => tools;
    f.toolsCheck = async (a) => {
      if (a.runner === "windows") {
        // A busy Windows runner: 40 minutes to its verdict, on the callers' clock.
        f.clock.enter(1);
        try {
          await f.clock.sleep(40 * 60_000);
        } finally {
          f.clock.leave();
        }
        // Red for the branch, which next's tree alone passes.
        if (treeOf(a.sha) !== nextTree) return red(7, dashTest);
      }
      return { kind: "passed", ms: 60_000, link: link(6) };
    };
    const start = f.clock.now;
    const first = f.caller(11);
    const second = f.caller(12);

    const [a, b] = fulfilled(
      await f.together([
        () => land("slow", { hold: true, keep: false }, slow, first.deps),
        () =>
          after(second, 60_000, () =>
            land("notes", { hold: true, keep: false }, notes, second.deps),
          ),
      ]),
    );

    expect([a, b]).toEqual([LANDED, LANDED]);
    const entries = readState(main).state.entries;
    const of = (branch: string) => entries.find((e) => e.branch === branch);
    // slow joined first and landed no later than notes, before its check's verdict.
    expect(of("slow")!.joined).toBeLessThan(of("notes")!.joined);
    const landedAt = (branch: string) => {
      const o = of(branch)?.outcome;
      return o?.kind === "landed" ? o.at : Infinity;
    };
    expect(landedAt("slow")).toBeLessThanOrEqual(landedAt("notes"));
    expect(landedAt("slow")).toBeLessThan(start + 40 * 60_000);
    expect(first.lines.join("\n")).toContain(
      "waiting for slow's real-tool tests on Windows to end, so the queue has their verdict",
    );
    expect(first.errors.join("\n")).toContain(
      `slow fails the real-tool tests its changes reach (1 file) on Windows, ${link(7)}: it already landed before this verdict came, so the verdict is only on record: fix them on a branch and land that`,
    );
    expect(stateLog()).toContain(
      `real-tool tests slow at ${slowAt}: failed on Windows, 1 file: ${link(7)}`,
    );
    // Its check waits for a verdict nearly as long as its landing follows the queue.
    const windows = f.toolsCalls.find((c) => c.runner === "windows");
    expect(windows?.until).toBe(start + FOLLOW_MS - CHECK_MARGIN_MS);
  });
});
