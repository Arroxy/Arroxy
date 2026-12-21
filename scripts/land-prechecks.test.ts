// pnpm land's checks of a branch: those that stop it before it joins (static,
// an older checkout, the queue's state version, the runs of the quarantines it
// lifts), and the runs of its real-tool and screens tests on the gate's runners
// while it waits.  The fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { git, gitOk } from "./git.ts";
import { drive, EJECTED, land, LANDED, REFUSED, relatedTests, runCommand, status } from "./land.ts";
import {
  branchWith,
  branchWithFiles,
  commit,
  commitFilesOnNext,
  fake,
  link,
  main,
  nextLog,
  notIdle,
  repos,
  root,
  T0,
  writeStateNow,
} from "./land.fake.ts";
import { join as joinQueue } from "./queue/decide.ts";
import { readState, STATE_REF } from "./queue/store.ts";
repos();

/** The queue's whole log: each state change's message, which the flow collector reads. */
const stateLog = (): string => git(["log", "--format=%B", STATE_REF], main);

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

  // Each boots vitest on the repo, a few seconds on a Windows runner, so each
  // promise is a test of its own.
  const repo = fileURLToPath(new URL("..", import.meta.url));

  // A failure says the nested run's whole output: a toEqual diff of the
  // result cuts it short, and a run that failed once under load is triaged from it.
  const passes = (files: ReadonlyArray<string>) => {
    const r = relatedTests(repo, files);
    expect(r.ok, (r.failures ?? [r.text]).join("\n")).toBe(true);
    expect(r.text).toBe("");
  };

  it("pnpm's related tests are the in-process project's tests that import the files: a file with tests passes", () => {
    passes(["scripts/queue/decide.ts"]);
  });

  it("pnpm's related tests of a file nothing imports pass with none run", () => {
    passes(["ARCHITECTURE.md"]);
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

describe("pnpm land: the real-tool tests its changes reach, and those a branch must pass before it joins", () => {
  const tools = ["packages/core/test/media.tools.test.ts"];
  const treeOf = (rev: string) => git(["rev-parse", `${rev}^{tree}`], main).trim();

  const red = (n: number, ...tests: string[]) => ({
    kind: "failed" as const,
    ms: 0,
    link: link(n),
    text: `manual failed:\n${tests.map((t) => `  FAIL  |real tools| ${t}\n    AssertionError: red`).join("\n")}`,
  });
  const dashTest = "packages/core/test/media.tools.test.ts > merges a DASH";

  it("a rejoin runs only the real-tool and screens tests that what changed since its last passed check reaches, and says what it kept", async () => {
    const gallery = "packages/core/test/gallery.tools.test.ts";
    const screen = "packages/renderer/test/screens/queue.test.ts";
    const dir = branchWith("part");
    await notIdle();
    const first = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.toolsTests = () => [...tools, gallery];
    f.screensTests = () => ({ run: [screen], left: 0 });
    // The first join's check passes, and its stack's run fails.
    f.toolsCheck = async () => ({ kind: "passed", ms: 60_000, link: link(6) });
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

    expect(f.toolsCalls.map((c) => [c.runner, c.files])).toEqual([["docker", [gallery]]]);
    const kept = `2 files passed at ${first.slice(0, 10)}, an earlier join of part, and nothing changed since reaches them`;
    expect(f.lines.join("\n")).toContain(
      `its real-tool and screens tests passed on Linux (${link(6)}); the other ${kept}`,
    );
    expect(stateLog()).toContain(`: passed on Linux, 1 file in 1.0 min; ${kept}`);
  });

  it("a check with no verdict, or whose failures next fails too, records no pass: the branch's next join runs it in full", async () => {
    const dir = branchWith("part");
    await notIdle();
    const f = fake();
    f.toolsTests = () => tools;
    // Nothing the branch changes next reaches them: only a recorded pass is missing.
    f.reached = () => [];
    const again = async (n: number) => {
      commit(dir, `packages/core/src/part${n}.ts`, `export const part = ${n};\n`);
      git(["push", "-q", "forgejo", "part"], dir);
      f.toolsCalls.length = 0;
      await notIdle();
      expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);
      return f.toolsCalls[0]?.files;
    };
    f.toolsCheck = async () => ({ kind: "skipped", reason: "no runner took it" });
    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);

    f.toolsCheck = async () => red(7, dashTest);
    expect(await again(2)).toEqual(tools);
    expect(f.lines.join("\n")).toContain("fail on next itself");

    f.toolsCheck = async () => ({ kind: "passed", ms: 60_000, link: link(8) });
    expect(await again(3)).toEqual(tools);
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

  it("the screens tests its changes call for run with the real-tool tests: one that fails takes the branch out of the queue and ends its landing with 3 and its name, and the ones it leaves to the queue's run are said", async () => {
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

    // No driver takes it into a stack before the check ends.
    f.drives = false;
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
    expect(readState(main).state.entries.map((e) => e.outcome)).toMatchObject([
      { kind: "withdrawn", by: "check", why: link(7) },
    ]);
    f.drives = true;

    // With no real-tool test reached, the screens alone make a check.
    f.toolsTests = () => [];
    f.toolsCalls.length = 0;
    f.toolsCheck = async () => ({ kind: "passed", ms: 3 * 60_000, link: link(8) });
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => [c.runner, c.files])).toEqual([["docker", [screen]]]);
    expect(stateLog()).toContain(
      `real-tool tests part at ${sha.slice(0, 10)}: passed on Linux, 1 file in 3.0 min`,
    );
  });

  it("a real-tool test that fails on next too is named as next's, with who last changed it, and takes no branch out of the queue; one only the branch brings takes it out, as its own alone", async () => {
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
    f.toolsCheck = async (a) => (treeOf(a.sha) === nextTree ? red(8, dash) : red(7, dash, subs));

    f.drives = false;
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(REFUSED);

    expect(f.toolsCalls.map((c) => [treeOf(c.sha), c.files])).toEqual([
      [treeOf(sha), tools],
      [nextTree, tools],
    ]);
    expect(f.errors.join("\n")).toContain(subs);
    expect(f.errors.join("\n")).toMatch(/fail on next itself[^\n]*merges a DASH/);
    expect(stateLog()).toContain(
      `join refused part at ${sha.slice(0, 10)}: real tools on Linux: ${subs}`,
    );
    expect(stateLog()).not.toContain(`real tools on Linux: ${dash}`);

    // Every failure is next's.
    f.drives = true;
    f.toolsCheck = async (a) => red(treeOf(a.sha) === nextTree ? 8 : 7, dash, subs);
    expect(await land("part", { hold: true, keep: false }, dir, f.deps)).toBe(LANDED);
    expect(f.lines.join("\n")).toMatch(
      /real-tool tests that fail on Linux fail on next itself[^\n]*media\.tools\.test\.ts > merges a DASH[^\n]*last changed on next in/,
    );
    expect(f.lines.join("\n")).toContain(nextTip.slice(0, 7));
    expect(stateLog()).toMatch(
      /real-tool tests part at \w+: [^\n]*failing on next itself on Linux, [^\n]*merges a DASH[^\n]*last changed on next in/,
    );
  });

  it("a branch that joins an idle queue runs no real-tool tests of its own, as its stack's run does alone with it, and one that joins while it waits runs them", async () => {
    const f = fake();
    f.drives = false;
    f.toolsTests = () => ["packages/core/test/media.tools.test.ts"];

    expect(await land("a", { keep: false }, branchWith("a"), f.deps)).toBe(LANDED);
    expect(f.toolsCalls).toEqual([]);
    expect(f.lines.join("\n")).toContain("are its stack's run's: the queue was idle");

    expect(await land("b", { keep: false }, branchWith("b"), f.deps)).toBe(LANDED);
    expect(f.toolsCalls.map((c) => c.runner)).toEqual(["docker"]);
    expect(readState(main).state.entries.map((e) => [e.branch, e.tools])).toEqual([
      ["a", undefined],
      ["b", "passed"],
    ]);
  });

  it("a branch whose check still runs is taken into a stack, whose run then judges it: the check is waited for no longer than usual from then on, and its red changes nothing in the queue and is told to the landing's caller", async () => {
    const f = fake();
    await notIdle();
    f.toolsTests = () => tools;
    const held: Array<string | undefined> = [];
    f.toolsCheck = async (a) => {
      // The rerun of its failing files on next's tree.
      if (f.toolsCalls.length > 1) return { kind: "passed", ms: 0, link: link(8) };
      held.push(a.worth?.());
      while (readState(main).state.stacks.length === 0) await f.deps.sleep(f.pollMs);
      held.push(a.worth?.());
      return red(7, dashTest);
    };

    expect(await land("part", { hold: true, keep: false }, branchWith("part"), f.deps)).toBe(
      LANDED,
    );

    expect(held).toEqual(["longer", "usual"]);
    expect(f.errors.join("\n")).toContain(
      "part stays in the queue: its stack's run goes already, and judges it",
    );
    expect(f.errors.join("\n")).toContain(dashTest);
    expect(nextLog()[0]).toBe("part.txt: part");
    expect(f.violations()).toEqual([]);
  });

  it("a red that comes while Forgejo is out of reach is told at once, and takes the branch out of the queue once Forgejo is back", async () => {
    const f = fake();
    await notIdle();
    f.drives = false;
    f.toolsTests = () => tools;
    f.toolsCheck = async () => {
      if (f.toolsCalls.length > 1) return { kind: "passed", ms: 0, link: link(8) };
      f.outage(5);
      return red(7, dashTest);
    };

    expect(await land("part", { keep: false }, branchWith("part"), f.deps)).toBe(REFUSED);

    expect(f.errors.join("\n")).toContain(dashTest);
    expect(readState(main).state.entries.map((e) => e.outcome)).toMatchObject([
      { kind: "withdrawn", by: "check", why: link(7) },
    ]);
  });

  it("a red of a branch landed after a waiting parent, in a test the parent breaks, isn't the branch's: its check's failing files run again on next with the parent", async () => {
    const f = fake();
    f.drives = false;
    branchWith("p");
    expect(await land("p", { keep: false }, join(root, "p"), f.deps)).toBe(LANDED);
    const child = join(root, "c");
    git(["worktree", "add", "-q", "-b", "c", child, "p"], main);
    commit(child, "c.txt", "c");
    git(["push", "-q", "forgejo", "c"], child);
    f.toolsTests = () => tools;
    f.toolsCheck = async () => red(7, dashTest);

    expect(await land("c", { keep: false, after: "p" }, child, f.deps)).toBe(LANDED);

    expect(f.toolsCalls.map((c) => treeOf(c.sha))).toEqual([treeOf("c"), treeOf("p")]);
    expect(f.lines.join("\n")).toContain("fail on next with p, so they are not the branch's");
  });
});
