import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { git } from "../git.ts";
import {
  callerOf,
  emptyState,
  history,
  HOST,
  isAlive,
  psLocalStart,
  psStart,
  readState,
  STATE_REF,
  type State,
  transact,
  VERSION,
  VersionMismatch,
} from "./store.ts";

// The git processes this file's modules start through execFileSync, which the
// store's and git.ts's both use.
const started: Array<ReadonlyArray<string>> = [];
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  return {
    ...real,
    execFileSync: (cmd: string, args: ReadonlyArray<string>, options: object) => {
      started.push([cmd, ...args]);
      return real.execFileSync(cmd, args, options);
    },
  };
});

let repo: string;
const NOW = Date.UTC(2026, 10, 13, 9, 0);
const MINUTE = 60_000;

beforeEach(() => {
  repo = realpathSync(mkdtempSync(join(tmpdir(), "store-")));
  git(["init", "-q", "-b", "next", repo]);
});

afterEach(() => rmSync(repo, { recursive: true, force: true }));

const bump = (s: State, line = "bump") => ({
  state: { ...s, seq: s.seq + 1 },
  lines: [line],
  result: s.seq + 1,
});
const pause = async () => {};

describe("the queue's state", () => {
  it("starts empty, and each change is a commit on the one before, its message saying what changed", async () => {
    expect(readState(repo)).toEqual({ oid: undefined, state: emptyState });

    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "join a"),
    );
    await transact(
      repo,
      () => NOW + MINUTE,
      pause,
      (s) => bump(s, "join b"),
    );

    expect(readState(repo).state.seq).toBe(2);
    expect(git(["log", "--format=%s", STATE_REF], repo).trim().split("\n")).toEqual([
      "join b",
      "join a",
    ]);
  });

  it("a change that says nothing changed writes no commit", async () => {
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "join a"),
    );
    const before = git(["rev-parse", STATE_REF], repo).trim();

    const unchanged = await transact(
      repo,
      () => NOW + MINUTE,
      pause,
      (s) => ({ state: s, lines: [], result: 0 }),
    );

    expect(unchanged.written).toBe(false);
    expect(git(["rev-parse", STATE_REF], repo).trim()).toBe(before);
  });

  it("its history lists the changes of the last window before a time, newest first, each with its message's lines and the machine that wrote it", async () => {
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "join a"),
    );
    await transact(
      repo,
      () => NOW + MINUTE,
      pause,
      (s) => bump(s, "join b"),
    );

    expect(history(repo, NOW + MINUTE, MINUTE)).toEqual([
      { at: NOW + MINUTE, lines: ["join b"], host: HOST },
      { at: NOW, lines: ["join a"], host: HOST },
    ]);
    expect(history(repo, NOW + 2 * MINUTE, MINUTE).map((c) => c.lines)).toEqual([["join b"]]);
  });

  it("a writer that loses the race decides again on the winner's state, losing neither change", async () => {
    let calls = 0;
    const r = await transact(
      repo,
      () => NOW,
      pause,
      async (s) => {
        if (calls++ === 0)
          await transact(
            repo,
            () => NOW,
            pause,
            (o) => bump(o, "racer"),
          );
        return bump(s, "mine");
      },
    );
    expect(calls).toBe(2);
    expect(r.result).toBe(2);
    expect(git(["log", "--format=%s", STATE_REF], repo).trim().split("\n")).toEqual([
      "mine",
      "racer",
    ]);
  });

  it("a ref git can't lock is tried again until it can", async () => {
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s),
    );
    const lock = join(repo, ".git", `${STATE_REF}.lock`);
    writeFileSync(lock, "");
    let pauses = 0;
    const r = await transact(
      repo,
      () => NOW,
      async () => {
        if (++pauses === 3) rmSync(lock);
      },
      (s) => bump(s),
    );
    expect(pauses).toBe(3);
    expect(r.result).toBe(2);
    expect(readState(repo).state.seq).toBe(2);
  });

  it("reads and writes the state with no git process once the ref is a file: a poll that finds it unmoved, a write, and a read of what it wrote; git finds the objects and the ref its own", async () => {
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "first"),
    );
    started.length = 0;

    expect(readState(repo).state.seq).toBe(1);
    await transact(
      repo,
      () => NOW + MINUTE,
      pause,
      (s) => bump(s, "second"),
    );
    expect(readState(repo).state.seq).toBe(2);

    expect(started).toEqual([]);
    git(["fsck", "--strict", "--no-dangling"], repo);
    expect(git(["log", "--format=%an <%ae> %s", STATE_REF], repo).trim().split("\n")).toEqual([
      "pnpm land <land@localhost> second",
      "pnpm land <land@localhost> first",
    ]);
    expect(JSON.parse(git(["show", `${STATE_REF}:state.json`], repo)).seq).toBe(2);
  });

  it("reads the state git wrote, not the one it knew, when another writer moved the ref, and writes on top of it", async () => {
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "mine"),
    );
    const there = (input: string, ...args: ReadonlyArray<string>) =>
      execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
        cwd: repo,
        input,
        encoding: "utf8",
      }).trim();
    const blob = there(
      `${JSON.stringify({ ...emptyState, seq: 40 })}\n`,
      "hash-object",
      "-w",
      "--stdin",
    );
    const tree = there(`100644 blob ${blob}\tstate.json\n`, "mktree");
    const parent = git(["rev-parse", STATE_REF], repo).trim();
    const commit = there("theirs\n", "commit-tree", tree, "-p", parent);
    git(["update-ref", STATE_REF, commit, parent], repo);

    expect(readState(repo)).toMatchObject({ oid: commit, state: { seq: 40 } });
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "after"),
    );
    expect(git(["log", "--format=%s", STATE_REF], repo).trim().split("\n")).toEqual([
      "after",
      "theirs",
      "mine",
    ]);
    expect(readState(repo).state.seq).toBe(41);
  });

  it("writes over a ref git packed, which only git could read, and the next read finds the new state", async () => {
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "first"),
    );
    git(["pack-refs", "--all"], repo);
    expect(readState(repo).state.seq).toBe(1);

    await transact(
      repo,
      () => NOW,
      pause,
      (s) => bump(s, "second"),
    );

    expect(readState(repo).state.seq).toBe(2);
    expect(git(["log", "--format=%s", STATE_REF], repo).trim().split("\n")).toEqual([
      "second",
      "first",
    ]);
  });

  it("leaves the objects and the ref to git when git's environment moves the repository", async () => {
    process.env["GIT_DIR"] = join(repo, ".git");
    started.length = 0;
    try {
      await transact(
        repo,
        () => NOW,
        pause,
        (s) => bump(s),
      );
      expect(started.some((c) => c.includes("fast-import"))).toBe(true);
      expect(started.some((c) => c.includes("update-ref"))).toBe(true);
      expect(readState(repo).state.seq).toBe(1);
    } finally {
      delete process.env["GIT_DIR"];
    }
  });

  it("a state of another version is refused, not read", async () => {
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => ({
        state: { ...s, version: 99 },
        lines: ["v99"],
        result: 0,
      }),
    );
    expect(() => readState(repo)).toThrow(VersionMismatch);
    await expect(
      transact(
        repo,
        () => NOW,
        pause,
        (s) => bump(s),
      ),
    ).rejects.toThrow(/version 99/);
  });

  it("a version 1 state reads as the current version: no landing waits for its own run, no entry carries `kept`, and a withdrawn one was withdrawn on request", async () => {
    const caller = { pid: 1, start: null };
    const entry = { id: 1, branch: "a", base: "b", vetted: "v", caller, joined: NOW, kept: true };
    // Version 1 withdrew an entry whose caller was gone, with no cause.
    const gone = { ...entry, id: 2, branch: "c", outcome: { kind: "withdrawn", at: NOW } };
    const { starting: _starting, ...v1 } = emptyState;
    await transact(
      repo,
      () => NOW,
      pause,
      () => ({
        state: { ...v1, version: 1, seq: 2, entries: [entry, gone] } as unknown as State,
        lines: ["v1"],
        result: 0,
      }),
    );

    const { kept: _kept, ...entryNow } = entry;
    const { kept: _goneKept, ...goneNow } = gone;
    const here = { ...caller, host: HOST };
    expect(readState(repo).state).toEqual({
      ...emptyState,
      seq: 2,
      entries: [
        { ...entryNow, caller: here },
        { ...goneNow, caller: here, outcome: { ...gone.outcome, by: "request" } },
      ],
    });
  });

  it.each([2, 3])(
    "a version %i state reads as the current version, each caller it names this machine's, as only this clone wrote it",
    async (version) => {
      const caller = { pid: 1, start: null };
      const entry = { id: 1, branch: "a", base: "b", vetted: "v", caller, joined: NOW };
      await transact(
        repo,
        () => NOW,
        pause,
        (s) => ({
          state: { ...s, version, seq: 5, entries: [entry], drivers: [caller] },
          lines: ["old"],
          result: 0,
        }),
      );
      const here = { ...caller, host: HOST };
      expect(readState(repo).state).toEqual({
        ...emptyState,
        version: VERSION,
        seq: 5,
        entries: [{ ...entry, caller: here }],
        drivers: [here],
      });
    },
  );

  it("an entry that left the queue a day ago is dropped with the next change, unless it is the newest of a branch a waiting entry joined after or may not go public yet, and a waiting one stays", async () => {
    const caller = { pid: 1, start: null };
    await transact(
      repo,
      () => NOW,
      pause,
      (s) => ({
        state: {
          ...s,
          entries: [
            {
              id: 1,
              branch: "a",
              base: "b",
              vetted: "v",
              caller,
              joined: NOW,
              outcome: { kind: "withdrawn", at: NOW, by: "request" },
            },
            { id: 2, branch: "b", base: "b", vetted: "v", caller, joined: NOW },
            {
              id: 3,
              branch: "p",
              base: "b",
              vetted: "v",
              caller,
              joined: NOW,
              outcome: { kind: "withdrawn", at: NOW, by: "request" },
            },
            { id: 5, branch: "c", base: "b", vetted: "v", caller, joined: NOW, after: "p" },
            {
              id: 4,
              branch: "p",
              base: "b",
              vetted: "v2",
              caller,
              joined: NOW,
              outcome: { kind: "withdrawn", at: NOW, by: "request" },
            },
            {
              id: 6,
              branch: "hole",
              base: "b",
              vetted: "v",
              caller,
              joined: NOW,
              notPublic: "a hole",
              outcome: { kind: "withdrawn", at: NOW, by: "request" },
            },
          ],
        },
        lines: ["two"],
        result: 0,
      }),
    );
    await transact(
      repo,
      () => NOW + 24 * 60 * MINUTE,
      pause,
      (s) => bump(s),
    );
    expect(readState(repo).state.entries.map((e) => e.id)).toEqual([2, 5, 4, 6]);
  });

  it("two processes changing it at once lose none of each other's changes", async () => {
    const worker = join(repo, "worker.ts");
    writeFileSync(
      worker,
      `import { transact } from ${JSON.stringify(pathToFileURL(join(import.meta.dirname, "store.ts")).href)};
for (let i = 0; i < 15; i++)
  await transact(process.argv[2], Date.now, (ms) => new Promise((r) => setTimeout(r, ms)), (s) => ({ state: { ...s, seq: s.seq + 1 }, lines: ["bump"], result: 0 }));
`,
    );
    const run = () =>
      new Promise<number | null>((done) => {
        const child = spawn(process.execPath, [worker, repo], { stdio: "inherit" });
        child.once("exit", done);
      });
    expect(await Promise.all([run(), run()])).toEqual([0, 0]);
    expect(readState(repo).state.seq).toBe(30);
    expect(git(["rev-list", "--count", STATE_REF], repo).trim()).toBe("30");
  });
});

describe("the queue's state on Forgejo", () => {
  let forgejo: string;
  const clone = (name: string): string => {
    const dir = join(repo, name);
    git(["init", "-q", "-b", "next", dir]);
    git(["remote", "add", "forgejo", forgejo], dir);
    return dir;
  };
  beforeEach(() => {
    forgejo = join(repo, "forgejo.git");
    git(["init", "-q", "--bare", forgejo]);
  });

  it("is one state for every clone: a change one clone makes is under the next another makes, and neither is lost", async () => {
    const mac = clone("mac");
    const vm = clone("vm");
    await transact(
      mac,
      () => NOW,
      pause,
      (s) => bump(s, "join a"),
    );
    await transact(
      vm,
      () => NOW,
      pause,
      (s) => bump(s, "join b"),
    );
    // The mac's copy is older than Forgejo's: its lease loses, and it decides again on b's state.
    const c = await transact(
      mac,
      () => NOW,
      pause,
      (s) => bump(s, "join c"),
    );

    expect(c.state.seq).toBe(3);
    expect(git(["log", "--format=%s", STATE_REF], forgejo).trim().split("\n")).toEqual([
      "join c",
      "join b",
      "join a",
    ]);
  });

  it("starts on Forgejo from the history of the clone that writes first, which a clone that had kept its state to itself goes on from", async () => {
    const alone = join(repo, "alone");
    git(["init", "-q", "-b", "next", alone]);
    await transact(
      alone,
      () => NOW,
      pause,
      (s) => bump(s, "join a"),
    );
    const mac = clone("mac");
    git(["fetch", "-q", alone, `${STATE_REF}:${STATE_REF}`], mac);

    await transact(
      mac,
      () => NOW,
      pause,
      (s) => bump(s, "join b"),
    );
    const vm = clone("vm");
    const c = await transact(
      vm,
      () => NOW,
      pause,
      (s) => bump(s, "join c"),
    );

    expect(c.state.seq).toBe(3);
    expect(git(["log", "--format=%s", STATE_REF], forgejo).trim().split("\n")).toEqual([
      "join c",
      "join b",
      "join a",
    ]);
  });
});

describe("callers", () => {
  // Hand-written in the shape `ps -o lstart=` prints on macOS and Linux.
  const start = "Fri Nov 13 09:00:00 2026";

  it.each<[string, (pid: number) => string | undefined, string | null, boolean]>([
    ["running, started when it did, is alive", () => start, start, true],
    ["gone is not", () => undefined, start, false],
    ["whose PID a later process reuses is not", () => "Fri Nov 13 10:00:00 2026", start, false],
    ["running, its start never read, is alive", () => start, null, true],
    [
      "the probe can't tell about is alive",
      () => {
        throw new Error("no ps");
      },
      start,
      true,
    ],
  ])("a caller %s", (_n, probe, known, alive) => {
    expect(isAlive({ pid: 42, start: known }, probe)).toBe(alive);
  });

  it("a caller whose start can't be read is named with none", () => {
    expect(
      callerOf(42, () => {
        throw new Error("no ps");
      }),
    ).toEqual({ host: HOST, pid: 42, start: null });
  });

  it("a caller on another machine is alive, whatever this machine's processes say: only its own machine can tell it gone", () => {
    expect(isAlive({ host: `not-${HOST}`, pid: 42, start: "x" }, () => undefined)).toBe(true);
    expect(isAlive({ host: HOST, pid: 42, start: "x" }, () => undefined)).toBe(false);
  });

  it("a caller recorded in local time, as older code did, is alive while its process's local start matches, and one recorded in UTC is read in UTC", () => {
    const utc = `${start} UTC`;
    const local = "Fri Nov 13 11:00:00 2026";
    const probe = () => utc;
    const legacy = () => local;
    expect(isAlive({ pid: 42, start: local }, probe, legacy)).toBe(true);
    expect(isAlive({ pid: 42, start: "Fri Nov 13 12:00:00 2026" }, probe, legacy)).toBe(false);
    expect(isAlive({ pid: 42, start: utc }, probe, legacy)).toBe(true);
    expect(isAlive({ pid: 42, start: `Fri Nov 13 10:00:00 2026 UTC` }, probe, legacy)).toBe(false);
  });

  it("a process's start reads the same in every time zone, so a daylight-saving change never makes a running caller look gone", () => {
    const zone = process.env["TZ"];
    const at = (tz: string) => {
      process.env["TZ"] = tz;
      return psStart(process.pid);
    };
    try {
      const reads = ["Pacific/Auckland", "America/New_York", "UTC"].map(at);
      expect(new Set(reads).size).toBe(1);
      expect(reads[0]).toMatch(/\d\d:\d\d:\d\d \d{4} UTC$|^$/);
    } finally {
      if (zone === undefined) delete process.env["TZ"];
      else process.env["TZ"] = zone;
    }
  });

  it("a running process is alive and one that ended is gone, wherever `ps` can't read a start, as on Windows", async () => {
    const mine = psStart(process.pid);
    expect(mine).toBeDefined();
    expect(isAlive(callerOf(process.pid, psStart), psStart, psLocalStart)).toBe(true);
    const child = spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
    const pid = child.pid ?? 0;
    const before = callerOf(pid, psStart);
    await new Promise((r) => child.once("exit", r));
    expect(psStart(pid)).toBeUndefined();
    expect(isAlive(before, psStart, psLocalStart)).toBe(false);
  });
});
