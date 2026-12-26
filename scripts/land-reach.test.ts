// pnpm land with Forgejo out of reach or a push whose answer was lost, the
// guard that can't run, a busy folder, and the checkout older than next's.  The
// fake Forgejo is land.fake.ts.

import { describe, expect, it } from "vitest";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "./git.ts";
import { isQueueCode } from "./queue/decide.ts";
import {
  busyFolder,
  land,
  landFiles,
  LANDED,
  lockedRef,
  NO_VERDICT,
  outOfReach,
  REFUSED,
  removedTestGuard,
  rerunFromNext,
  runCommand,
  staleBy,
  STILL_WAITING,
} from "./land.ts";
import {
  branchWith,
  commit,
  type Fake,
  fake,
  main,
  MINUTE,
  moveNext,
  nextLog,
  remote,
  remoteRef,
  repos,
  root,
  RUN_MS,
  T0,
} from "./land.fake.ts";
import { readState } from "./queue/store.ts";
repos();

describe("removedTestGuard", () => {
  it("a guard that can't run says so, rather than reading as findings", () => {
    const r = removedTestGuard(root, "part");
    expect(r.ok).toBe(false);
    expect(r.text).toMatch(/^the removed-test guard couldn't run/);
  });
});

describe("rerunFromNext", () => {
  it("runs next's scripts/land.ts from the same folder with the same arguments and the time it stops following, once unpacked for the clone, and gives its exit code; next's own copy starts none", () => {
    const dir = join(root, "rerun");
    git(["init", "-q", "-b", "next", dir]);
    mkdirSync(join(dir, "scripts"));
    const next = commit(
      dir,
      "scripts/land.ts",
      'import { writeFileSync } from "node:fs";\nwriteFileSync("ran.txt", [process.argv.slice(2).join(" "), process.env.LAND_UNTIL].join(" "));\nprocess.exit(5);\n',
    );
    const out: Array<string> = [];
    const saved = process.env["LAND_FROM_NEXT"];
    delete process.env["LAND_FROM_NEXT"];
    try {
      expect(
        rerunFromNext(dir, next, "1a2b3c4 older", ["part", "--front"], (l) => out.push(l), 1234),
      ).toBe(5);
      expect(readFileSync(join(dir, "ran.txt"), "utf8")).toBe("part --front 1234");
      const unpacked = readdirSync(join(dir, ".git", "land-queue"));
      expect(rerunFromNext(dir, next, "1a2b3c4 older", ["part"], (l) => out.push(l), 1234)).toBe(5);
      expect(readdirSync(join(dir, ".git", "land-queue"))).toEqual(unpacked);
      expect(unpacked).toEqual([`next-${next.slice(0, 12)}`]);
      expect(out).toHaveLength(2);
      expect(out[0]).toMatch(
        /older than next's \(1a2b3c4 older\): running next's, [0-9a-f]{10}, in its place/,
      );
      process.env["LAND_FROM_NEXT"] = next;
      expect(rerunFromNext(dir, next, "1a2b3c4 older", ["part"], () => {}, 1234)).toBeUndefined();
      process.env["LAND_FROM_NEXT"] = "";
      delete process.env["LAND_FROM_NEXT"];
      // A commit git can't find is undefined, which refuses with the old advice.
      expect(rerunFromNext(dir, "0".repeat(40), "x", [], () => {}, 1234)).toBeUndefined();
    } finally {
      if (saved === undefined) delete process.env["LAND_FROM_NEXT"];
      else process.env["LAND_FROM_NEXT"] = saved;
    }
  });
});

describe("rerunFromNext's copies", () => {
  it("keeps the copy of an older next that a run may still use, so its words' merge driver stays, and removes one no run used for hours", () => {
    const dir = join(root, "rerun-copies");
    git(["init", "-q", "-b", "next", dir]);
    mkdirSync(join(dir, "scripts"));
    const older = commit(dir, "scripts/land.ts", "process.exit(0);\n");
    const newer = commit(dir, "scripts/land.ts", "process.exit(1);\n");
    const copies = join(dir, ".git", "land-queue");
    const saved = process.env["LAND_FROM_NEXT"];
    delete process.env["LAND_FROM_NEXT"];
    try {
      expect(rerunFromNext(dir, older, "x", [], () => {}, 1234)).toBe(0);
      // A landing of next later, another checkout's command runs the newer copy.
      expect(rerunFromNext(dir, newer, "x", [], () => {}, 1234)).toBe(1);
      expect(readdirSync(copies).toSorted()).toEqual(
        [`next-${older.slice(0, 12)}`, `next-${newer.slice(0, 12)}`].toSorted(),
      );
      // Unused for three hours: no run can still be on it.
      const hoursAgo = new Date(Date.now() - 3 * 3_600_000);
      utimesSync(join(copies, `next-${older.slice(0, 12)}`), hoursAgo, hoursAgo);
      expect(rerunFromNext(dir, newer, "x", [], () => {}, 1234)).toBe(1);
      expect(readdirSync(copies)).toEqual([`next-${newer.slice(0, 12)}`]);
    } finally {
      if (saved === undefined) delete process.env["LAND_FROM_NEXT"];
      else process.env["LAND_FROM_NEXT"] = saved;
    }
  });
});

describe("staleBy", () => {
  it("names next's newest change to pnpm land's own files that the checkout lacks, from any folder of it, leaving their tests, copies of the same change and everything else aside", () => {
    const dir = join(root, "stale");
    git(["init", "-q", "-b", "next", dir]);
    const change = (file: string): string => {
      mkdirSync(join(dir, dirname(file)), { recursive: true });
      return commit(dir, file, "1");
    };
    const short = (sha: string) => git(["rev-parse", "--short", sha], dir).trim();
    mkdirSync(join(dir, "scripts"));
    const old = commit(
      dir,
      "scripts/land.ts",
      'import { a } from "./ci-wait.ts";\nexport { b } from "./queue/decide.ts";\n',
    );
    change("scripts/queue/decide.test.ts");
    const unchanged = change("packages/core/src/a.ts");
    const older = change("scripts/ci-wait.ts");
    const newest = change("scripts/queue/decide.ts");
    // One checkout from before them all; this one has a copy of next's
    // ci-wait change, as a branch stacked on it does once the queue replays it.
    const behind = join(root, "stale-behind");
    git(["worktree", "add", "-q", "--detach", behind, old], dir);
    git(["checkout", "-q", "-b", "mine", old], dir);
    git(["cherry-pick", older], dir);
    const scripts = join(dir, "scripts");

    expect(staleBy(scripts, unchanged)).toBeUndefined();
    expect(staleBy(scripts, older)).toBeUndefined();
    expect(staleBy(scripts, newest)).toBe(`${short(newest)} scripts/queue/decide.ts: 1`);
    expect(staleBy(join(behind, "scripts"), newest)).toBe(
      `${short(newest)} scripts/queue/decide.ts: 1`,
    );
    // A commit git can't find leaves it unknown, which is not "not older".
    expect(() => staleBy(scripts, "0".repeat(40))).toThrow();
  });

  it("pnpm land's own files are land.ts, the modules it loads, through each other, and the scripts it starts", () => {
    const files = landFiles(fileURLToPath(new URL("..", import.meta.url)));
    expect(files).toEqual(
      expect.arrayContaining([
        "scripts/land.ts",
        "scripts/git.ts",
        "scripts/queue/decide.ts",
        "scripts/queue/store.ts",
        "scripts/tests-removed.ts",
      ]),
    );
    expect(
      files.filter((f) => !/^scripts\/[\w/-]+\.ts$/.test(f) || f.endsWith(".test.ts")),
    ).toEqual([]);
  });

  it.each([
    [["scripts/ci-gate.ts"], true],
    [["README.md", "scripts/queue/store.ts"], true],
    [[".forgejo/workflows/check.yml"], true],
    [[".forgejo/workflows/manual.yml"], true],
    [["scripts/queue/decide.test.ts", "scripts/land-queue.test.ts"], false],
    [[".forgejo/workflows/screens.yml", ".forgejo/workflows/mutants.yml"], false],
    [["packages/core/src/tasks.ts"], false],
  ])("a change to %j is queue code: %s", (changed, is) => {
    const land = new Set(landFiles(fileURLToPath(new URL("..", import.meta.url))));
    expect(isQueueCode(changed, land)).toBe(is);
  });
});

/**
 * A checkout holding this tree's own land files, as a clone of the repo
 * does, on `next`, whose `forgejo` remote is `forgejo`.
 */
const checkout = (forgejo: string): string => {
  const repo = fileURLToPath(new URL("..", import.meta.url));
  const dir = join(root, "old");
  git(["init", "-q", "-b", "next", dir]);
  for (const file of landFiles(repo)) {
    if (!existsSync(join(repo, file))) continue;
    mkdirSync(join(dir, dirname(file)), { recursive: true });
    writeFileSync(join(dir, file), readFileSync(join(repo, file)));
  }
  writeFileSync(join(dir, "package.json"), '{ "type": "module" }\n');
  writeFileSync(join(dir, ".gitignore"), "node_modules\n");
  symlinkSync(join(repo, "node_modules"), join(dir, "node_modules"));
  git(["add", "-A"], dir);
  commit(dir, "base.txt", "base");
  git(["remote", "add", "forgejo", forgejo], dir);
  return dir;
};

/** `node scripts/land.ts <args>` run from the checkout at `dir`, as a person runs it. */
const landIn = (dir: string, ...args: ReadonlyArray<string>) => {
  const env = { ...process.env };
  delete env["LAND_FROM_NEXT"];
  delete env["LAND_UNTIL"];
  return spawnSync(process.execPath, [join(dir, "scripts", "land.ts"), ...args], {
    cwd: dir,
    env,
    encoding: "utf8",
  });
};

describe("pnpm land: Forgejo out of reach", () => {
  it.each([
    ["from before it starts", (f: Fake) => f.outage(20)],
    ["during the wait", (f: Fake) => (f.onFirstAsk = () => f.outage(20))],
  ] as const)("20 minutes of it %s are ridden out, and the branch lands", async (_n, when) => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const f = fake();
    f.pollMs = RUN_MS;
    when(f);

    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(f.minutes()).toBeGreaterThanOrEqual(20);
  });

  // Captured from git fetch with a lock file left on the remote-tracking
  // ref: Apple git 2.54.0 on macOS, and git 2.53.0 on Linux, 2026-12-13,
  // `git fetch origin` in a clone whose `refs/remotes/origin/main.lock` exists;
  // the older wording's ref and path are shortened stand-ins.
  it.each([
    [
      "before git 2.53",
      "error: cannot lock ref 'refs/remotes/forgejo/next': Unable to create '/repo/.git/refs/remotes/forgejo/next.lock': File exists.",
    ],
    [
      "since git 2.53",
      "error: fetching ref refs/remotes/origin/main failed: reference already exists",
    ],
  ])(
    "a ref another fetch holds locked is told apart from a refusal, in git's wording %s",
    (_when, message) => {
      expect(lockedRef(message)).toBe(true);
      expect(lockedRef("fatal: couldn't find remote ref refs/heads/gone")).toBe(false);
    },
  );

  it("20 minutes of it at the start of a command from a checkout older than next's are ridden out, and next's runs in its place, stopping to follow when this one would have", async () => {
    const f = fake();
    f.pollMs = RUN_MS;
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    const ran: Array<string> = [];
    f.rerun = (_next, stale, until) => {
      ran.push(`${stale} until ${(until - T0) / MINUTE}`);
      return 6;
    };
    f.outage(20);

    expect(await runCommand({ kind: "wait", branch: "part" }, main, f.deps)).toBe(6);

    expect(ran).toEqual(["1a2b3c4d5 fix(scripts): a newer rule for the queue until 110"]);
    expect(f.minutes()).toBeGreaterThanOrEqual(20);
  });

  it("20 minutes of it at the start of a --wait count toward its 110 minutes", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.drives = false;
    f.pollMs = 5 * MINUTE;
    expect(
      await runCommand({ kind: "land", branch: "part", opts: { keep: false } }, dir, f.deps),
    ).toBe(LANDED);
    f.outage(20);

    expect(await runCommand({ kind: "wait", branch: "part" }, dir, f.deps)).toBe(STILL_WAITING);

    expect(f.minutes()).toBeGreaterThanOrEqual(110);
    expect(f.minutes()).toBeLessThan(116);
  });

  it.each([
    [
      "past 30 minutes of it",
      (f: Fake) => f.outage(45),
      /^refused: next's head is unknown, as Forgejo is out of reach after 30 minutes \(fatal: unable to access .*\), and nothing ran: run it again once Forgejo answers$/,
    ],
    [
      "git failing to compare this checkout with next",
      (f: Fake) => (f.stale = new Error("fatal: bad object")),
      /^refused: whether this checkout's pnpm land is older than next's is unknown, as git couldn't compare them \(fatal: bad object\), and nothing ran: fix what it says, then run it again$/,
    ],
  ] as const)(
    "%s at the start of --wait refuses (3) saying why, and nothing runs in its place or here",
    async (_n, when, refusal) => {
      const f = fake();
      f.pollMs = RUN_MS;
      f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
      const ran: Array<string> = [];
      f.rerun = (_next, stale) => {
        ran.push(String(stale));
        return 0;
      };
      when(f);

      expect(await runCommand({ kind: "wait", branch: "part" }, main, f.deps)).toBe(REFUSED);

      expect(ran).toEqual([]);
      expect(f.lines).toEqual([]);
      expect(f.errors.filter((l) => l.startsWith("refused"))).toEqual([
        expect.stringMatching(refusal),
      ]);
    },
  );

  it("at the start of --status, which changes nothing, it waits for nothing: the queue shows, after a line saying this checkout's may be older than next's and why", async () => {
    const f = fake();
    f.pollMs = RUN_MS;
    f.stale = "1a2b3c4d5 fix(scripts): a newer rule for the queue";
    f.outage(45);

    expect(await runCommand({ kind: "status" }, main, f.deps)).toBe(0);

    expect(f.minutes()).toBe(0);
    expect(f.lines[0]).toMatch(
      /^this checkout's pnpm land answers, not next's, and may be older: next's head is unknown, as Forgejo is out of reach \(/,
    );
    expect(f.lines).toContain("no entry waits");
  });

  it("a Forgejo that answers next's head with an error, not an outage, makes pnpm land --wait refuse (3), saying so, before this checkout's copy does anything", () => {
    const dir = checkout(join(root, "gone.git"));
    const r = landIn(dir, "--wait", "part");

    expect(r.status).toBe(3);
    expect(r.stderr).toMatch(
      /^refused: next's head is unknown, as reading it from Forgejo failed with an error that is no outage \(fatal: .*does not appear to be a git repository.*\), and nothing ran: fix what it says, then run it again$/m,
    );
    expect(`${r.stdout}${r.stderr}`).not.toMatch(/no landing of part/);
  });

  it.each([["--drive"], ["--help"]])(
    "%s, which this checkout's pnpm land may not know, runs next's in its place when this one is older, with the same arguments",
    (flag) => {
      const forgejo = join(root, "old-forgejo.git");
      const dir = checkout(forgejo);
      const old = git(["rev-parse", "HEAD"], dir).trim();
      commit(
        dir,
        "scripts/land.ts",
        'console.log(`next\'s pnpm land ran: ${process.argv.slice(2).join(" ")}`);\n',
      );
      git(["clone", "-q", "--bare", dir, forgejo]);
      git(["reset", "-q", "--hard", old], dir);

      const r = landIn(dir, flag);

      expect(r.status).toBe(0);
      expect(r.stdout).toContain(`next's pnpm land ran: ${flag}`);
    },
  );

  it("a fetch that finds a ref locked by another fetch is tried again, not taken for a refusal", async () => {
    const dir = branchWith("part");
    moveNext("other.txt", "other");
    const lock = join(main, ".git", "refs", "remotes", "forgejo", "next.lock");
    writeFileSync(lock, "");
    const f = fake();
    f.onSleep = () => rmSync(lock, { force: true });

    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);

    expect(f.errors.join("\n")).toContain("git fetch forgejo failed; trying again for 30 minutes");
    expect(f.errors.join("\n")).toContain("refs/remotes/forgejo/next");
    expect(f.errors.join("\n")).not.toContain("refused");
    expect(nextLog()).toEqual(["part.txt: part", "other.txt: other", "base.txt: base"]);
  });

  it("past 30 minutes of it gives no verdict and leaves next and the branch", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    const before = remoteRef("refs/heads/next");
    const f = fake();
    f.pollMs = RUN_MS;
    f.onFirstAsk = () => f.outage(45);

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(await f.driverOf(f)).toBe(NO_VERDICT);

    expect(f.minutes()).toBeGreaterThanOrEqual(30);
    expect(f.minutes()).toBeLessThan(31);
    expect(remoteRef("refs/heads/next")).toBe(before);
    expect(remoteRef("refs/heads/part")).toBe(sha);
    expect(existsSync(dir)).toBe(true);
  });

  it("past 30 minutes of it in the queue gives no verdict, saying the entry stays", async () => {
    const dir = branchWith("part");
    const f = fake();
    f.pollMs = RUN_MS;
    let pushed = false;
    let outageAt = 0;
    f.kill = (_pid, point) => {
      if (point === "after pushing queue" && !pushed) {
        pushed = true;
        outageAt = f.minutes();
        f.outage(45);
      }
      return false;
    };

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(LANDED);
    expect(await f.driverOf(f)).toBe(NO_VERDICT);

    expect(f.minutes() - outageAt).toBeGreaterThanOrEqual(30);
    expect(f.minutes() - outageAt).toBeLessThanOrEqual(31);
    expect(f.errors.join("\n")).toContain("the waiting entries stay in the queue");
    expect(readState(main).state.entries[0]?.outcome).toBeUndefined();
  });

  // Captured 2026-11-13 from git 2.54.0 (Apple Git-157) under LC_ALL=C:
  // pushes to an address nothing listens on, an unknown host and a server
  // answering 502, 401 and 404, and to a bare repository whose next had
  // moved, whose pre-receive hook exits 1, and with a lease gone stale.
  it.each([
    [
      "fatal: unable to access 'http://127.0.0.1:1/x.git/': Failed to connect to 127.0.0.1 port 1 after 0 ms: Couldn't connect to server",
      true,
    ],
    [
      "fatal: unable to access 'http://nohost.invalid/x.git/': Could not resolve host: nohost.invalid",
      true,
    ],
    [
      "fatal: unable to access 'http://127.0.0.1:18502/x.git/': The requested URL returned error: 502",
      true,
    ],
    [
      "fatal: could not read Username for 'http://127.0.0.1:18401': terminal prompts disabled",
      false,
    ],
    ["fatal: repository 'http://127.0.0.1:18404/x.git/' not found", false],
    [
      " ! [rejected]        next -> next (fetch first)\nerror: failed to push some refs to '../r.git'",
      false,
    ],
    [
      " ! [remote rejected] next -> next (pre-receive hook declined)\nerror: failed to push some refs to '../r.git'",
      false,
    ],
    [
      " ! [rejected]        next -> next (stale info)\nerror: failed to push some refs to '../r.git'",
      false,
    ],
    // Hand-written on the captured lines' model: a proxy that refuses the
    // pack's size, which git reports as a failed RPC.
    [
      "error: RPC failed; HTTP 413 curl 22 The requested URL returned error: 413\nfatal: the remote end hung up unexpectedly",
      false,
    ],
  ])("git saying %j is Forgejo out of reach: %s", (message, expected) => {
    expect(outOfReach(message)).toBe(expected);
  });
});

// A push Forgejo carried out but whose answer never came back: the remote's
// receive-pack dies right after it moved `ref`, once.
const loseAnswerOnce = (ref: string) => {
  const hook = join(remote, "hooks", "post-receive");
  writeFileSync(
    hook,
    `#!/bin/sh\nwhile read o n r; do [ "$r" = ${ref} ] || continue; [ -e lost ] && exit 0; : > lost; kill -9 $PPID; done\n`,
  );
  chmodSync(hook, 0o755);
};

describe("pnpm land: a push whose answer was lost", () => {
  it("the push to next went through, and the branch lands", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    loseAnswerOnce("refs/heads/next");
    const f = fake();

    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);

    expect(existsSync(join(remote, "lost"))).toBe(true);
    expect(remoteRef("refs/heads/next")).toBe(sha);
  });

  it("the push to queue went through, and its stack's one run lands it", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    loseAnswerOnce("refs/heads/queue");
    const f = fake();

    expect(await land("part", { hold: true, keep: true }, dir, f.deps)).toBe(LANDED);

    expect(existsSync(join(remote, "lost"))).toBe(true);
    expect(f.queue()).toHaveLength(1);
    expect(f.violations()).toEqual([]);
    expect(remoteRef("refs/heads/next")).toBe(sha);
  });
});

describe("busyFolder", () => {
  // Without lsof (Windows, minimal Linux images) busyFolder answers "busy" on purpose.
  it.skipIf(spawnSync("lsof", ["-v"]).error !== undefined)(
    "sees a process running from the folder, and no one in an empty one",
    async () => {
      const busy = join(root, "busy");
      const idle = join(root, "idle");
      git(["init", "-q", busy]);
      git(["init", "-q", idle]);
      const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        cwd: busy,
        stdio: "ignore",
      });
      try {
        await new Promise((r) => child.once("spawn", r));
        expect(busyFolder(busy)).toBe(true);
        expect(busyFolder(idle)).toBe(false);
      } finally {
        child.kill();
      }
    },
  );

  it.skipIf(spawnSync("lsof", ["-v"]).error !== undefined)(
    "does not count an idle shell in the folder, but counts what a shell runs there",
    async () => {
      const dir = join(root, "shell");
      git(["init", "-q", dir]);
      const shell = spawn("sh", ["-c", "read line"], {
        cwd: dir,
        stdio: ["pipe", "ignore", "ignore"],
      });
      try {
        await new Promise((r) => shell.once("spawn", r));
        expect(busyFolder(dir)).toBe(false);
      } finally {
        shell.kill();
      }
      // A group of its own, so that what the shell runs ends with it.
      const running = spawn("sh", ["-c", 'node -e "setInterval(() => {}, 1000)"; :'], {
        cwd: dir,
        stdio: "ignore",
        detached: true,
      });
      try {
        await new Promise((r) => running.once("spawn", r));
        expect(busyFolder(dir)).toBe(true);
      } finally {
        process.kill(-running.pid!);
      }
    },
  );
});
