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
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "./git.ts";
import {
  busyFolder,
  land,
  landFiles,
  LANDED,
  NO_VERDICT,
  outOfReach,
  removedTestGuard,
  rerunFromNext,
  staleBy,
} from "./land.ts";
import {
  branchWith,
  commit,
  type Fake,
  fake,
  logPush,
  main,
  moveNext,
  nextLog,
  remote,
  remoteRef,
  repos,
  root,
  RUN_MS,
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
    // A commit git can't find never stops a landing.
    expect(staleBy(scripts, "0".repeat(40))).toBeUndefined();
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
});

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

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

    expect(remoteRef("refs/heads/next")).toBe(sha);
    expect(f.minutes()).toBeGreaterThanOrEqual(20);
  });

  it("a fetch that finds a ref locked by another fetch is tried again, not taken for a refusal", async () => {
    const dir = branchWith("part");
    moveNext("other.txt", "other");
    const lock = join(main, ".git", "refs", "remotes", "forgejo", "next.lock");
    writeFileSync(lock, "");
    const f = fake();
    f.onSleep = () => rmSync(lock, { force: true });

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

    expect(f.errors.join("\n")).toContain("cannot lock ref");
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

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(NO_VERDICT);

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

    expect(await land("part", { keep: false }, dir, f.deps)).toBe(NO_VERDICT);

    expect(f.minutes() - outageAt).toBeGreaterThanOrEqual(30);
    expect(f.minutes() - outageAt).toBeLessThanOrEqual(31);
    expect(f.errors.join("\n")).toContain("part's entry stays in the queue");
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
// receive-pack dies right after it moved `ref`, once.  Git for Windows'
// shell can't signal its parent this way, so these run elsewhere.
const loseAnswerOnce = (ref: string) => {
  const hook = join(remote, "hooks", "post-receive");
  writeFileSync(
    hook,
    `#!/bin/sh\nwhile read o n r; do ${logPush}; [ "$r" = ${ref} ] || continue; [ -e lost ] && exit 0; : > lost; kill -9 $PPID; done\n`,
  );
  chmodSync(hook, 0o755);
};

describe.skipIf(process.platform === "win32")("pnpm land: a push whose answer was lost", () => {
  it("the push to next went through, and the branch lands", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    loseAnswerOnce("refs/heads/next");
    const f = fake();

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

    expect(existsSync(join(remote, "lost"))).toBe(true);
    expect(remoteRef("refs/heads/next")).toBe(sha);
  });

  it("the push to queue went through, and its stack's one run lands it", async () => {
    const dir = branchWith("part");
    const sha = git(["rev-parse", "HEAD"], dir).trim();
    loseAnswerOnce("refs/heads/queue");
    const f = fake();

    expect(await land("part", { keep: true }, dir, f.deps)).toBe(LANDED);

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
      const running = spawn("sh", ["-c", 'node -e "setInterval(() => {}, 1000)"; :'], {
        cwd: dir,
        stdio: "ignore",
      });
      try {
        await new Promise((r) => running.once("spawn", r));
        expect(busyFolder(dir)).toBe(true);
      } finally {
        running.kill();
      }
    },
  );
});
