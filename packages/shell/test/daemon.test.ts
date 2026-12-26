// How a computer gets the right daemon (ARCHITECTURE.md, Daemon): the
// app's private start, run here on plain Node as the app runs it on its own
// binary, and `connect()`'s computer path around it, against real daemons.

import { type ChildProcess, spawn } from "node:child_process";
import { EventEmitter } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterAll, afterEach, expect, it, onTestFinished, vi } from "vitest";
import {
  connect,
  ended,
  ensure,
  forceStop,
  hello,
  type Launch,
  LOCK_LOOK_MS,
  LOCK_LOOKS,
  openApp,
  released,
  stop,
} from "@arroxy/client/node/connect";
import { DAEMON_EXIT, readLifecycle } from "@arroxy/contract/handshake";
import { reaped } from "@arroxy/dev/reaper";
import { discoveryPath } from "@arroxy/os/discovery";
import { lockHeld } from "@arroxy/os/lock";
import { type DaemonProgram, startDaemon, whyNoSession } from "../src/daemon.ts";

// A test that holds a window of the lock read open: while `read` is set, it
// answers in place of the real read, everywhere in this file's process.
const lockRead = vi.hoisted(() => ({
  read: undefined as ((dataFolder: string) => boolean | undefined) | undefined,
}));
vi.mock("@arroxy/os/lock", async (original) => {
  const real = await original<typeof import("@arroxy/os/lock")>();
  return {
    ...real,
    lockHeld: (dataFolder: string) =>
      lockRead.read === undefined ? real.lockHeld(dataFolder) : lockRead.read(dataFolder),
  };
});

const entry = fileURLToPath(import.meta.resolve("@arroxy/core/main"));

// Each folder's daemon is stopped, and its drain waited out, before the
// folder goes.  Windows frees a killed daemon's files a moment after its
// lock, so the removal tries again as Node's own retries do.
const folders: Array<string> = [];
afterEach(async () => {
  lockRead.read = undefined;
  for (const dir of folders.splice(0)) {
    const data = path.join(dir, "data");
    // A folder a test put where the lock is, to make it unreadable: no lock ever reads free with it.
    const lock = path.join(data, "lock.db");
    if (fs.statSync(lock, { throwIfNoEntry: false })?.isDirectory())
      fs.rmSync(lock, { recursive: true });
    await Effect.runPromiseExit(stop(data, "test"));
    await Effect.runPromise(released(data));
    await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 10 });
  }
});
// The file's folder, whose daemons end with this process however it ends:
// a run killed before `afterEach`, or a test whose start outlived its time
// limit and so the hook, leaves none running.  Deleted at the end once
// empty.
const run = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-shell-"));
reaped(run);
afterAll(() => {
  if (fs.readdirSync(run).length === 0) fs.rmdirSync(run);
});
const folder = () => {
  const dir = fs.mkdtempSync(path.join(run, "test-"));
  folders.push(dir);
  return { data: path.join(dir, "data"), home: path.join(dir, "home") };
};
// Where the app's daemon writes all it prints, which its crash dialog names.
const daemonLog = (data: string) => path.join(data, "daemon.log");
// The events of the lifecycle lines in the log of `data`, once one of them
// is `event`.
const logged = (data: string, event: string) =>
  new Promise<ReadonlyArray<string>>((resolve) => {
    const events = () =>
      (fs.existsSync(daemonLog(data)) ? fs.readFileSync(daemonLog(data), "utf8") : "")
        .split("\n")
        .flatMap((l) => readLifecycle(l)?.event ?? []);
    const watcher = fs.watch(data, () => {
      if (!events().includes(event)) return;
      watcher.close();
      resolve(events());
    });
  });
// The real core, as the app starts it, but looking for no tool on this
// computer, which no test here is about.
const args = ["--no-tool-search"];
const appStart = (home: string) => startDaemon({ runtime: process.execPath, entry, home, args });
const startIdOf = async (data: string) =>
  (await Effect.runPromise(hello(data, "test"))).daemon.startId;

it("the app starts a daemon when none runs, opens a session with it, and sees it close as stopped when the daemon stops", async () => {
  const f = folder();
  const started = await Effect.runPromise(ensure(f.data, "test", appStart(f.home)));
  expect({ started: started.started, replaced: started.replaced }).toEqual({
    started: true,
    replaced: false,
  });
  const seen = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const s = yield* connect(f.data, "test");
        yield* stop(f.data, "test");
        yield* s.closed;
        return { ended: yield* ended(f.data, s.hello.daemon.startId) };
      }),
    ),
  );
  // The session's `hello.state` is the greeting's, and a daemon that was
  // still starting then may be ready when the session opens, so a session
  // that opened is the proof of readiness, not that field.
  expect(seen).toEqual({ ended: "stopped" });
});

it("once the app's session closes, a daemon still serving reads as running and one that died without draining as crashed, and the app's next connect, which finds its endpoint dead, finds that start crashed", async () => {
  const f = folder();
  await Effect.runPromise(ensure(f.data, "test", appStart(f.home)));
  const after = await Effect.runPromise(
    Effect.gen(function* () {
      // The session breaks on the app's side; the daemon keeps serving.
      const first = yield* Effect.scoped(Effect.map(connect(f.data, "test"), (s) => s.hello));
      const broke = yield* ended(f.data, first.daemon.startId);
      const died = yield* Effect.scoped(
        Effect.gen(function* () {
          const s = yield* connect(f.data, "test");
          process.kill(s.hello.daemon.pid, "SIGKILL");
          yield* s.closed;
          return {
            startId: s.hello.daemon.startId,
            now: yield* ended(f.data, s.hello.daemon.startId),
          };
        }),
      );
      const next = yield* Effect.flip(Effect.scoped(connect(f.data, "test")));
      return {
        broke,
        died: died.now,
        // Windows may still take the connection on the dying daemon's pipe
        // and close it: an endpoint that closes the connection as it opens
        // names its start as one that doesn't answer does (connect.ts
        // `local`), and the app asks the same of both.
        next: {
          endpointDead: next.code === "unreachable" || next.code === "closed",
          ofTheKilled: next.startId === died.startId,
        },
        why: yield* whyNoSession(next, (startId: string) => ended(f.data, startId)),
      };
    }),
  );
  // The next connect names the start whose endpoint it found dead.
  expect(after).toEqual({
    broke: "running",
    died: "crashed",
    next: { endpointDead: true, ofTheKilled: true },
    why: "crashed",
  });
});

// The app: a process that starts the daemon of the folder it is given, as
// the shell does, says so, then waits to be killed.  Once the test's process
// has ended, which its stdin closing tells it, it ends too, as soon as its
// start has: a test that never killed it leaves it running no longer than
// the run, and its daemon to the reaper.
const app = `
import { Effect } from "effect";
import { startDaemon } from ${JSON.stringify(new URL("../src/daemon.ts", import.meta.url).href)};
const [data, home, entry, ...args] = process.argv.slice(1);
let started = false;
let orphaned = false;
process.stdin.once("close", () => {
  orphaned = true;
  if (started) process.exit(0);
});
process.stdin.resume();
await Effect.runPromise(startDaemon({ runtime: process.execPath, entry, home, args })(data));
console.log("started");
started = true;
if (orphaned) process.exit(0);
`;

it("a launch after the app crashed adopts the daemon it left running", async () => {
  const f = folder();
  const crashing = spawn(
    process.execPath,
    ["--input-type=module", "-e", app, f.data, f.home, entry, ...args],
    { cwd: import.meta.dirname, detached: true, stdio: ["pipe", "pipe", "inherit"] },
  );
  await new Promise((resolve, reject) => {
    crashing.stdout.once("data", resolve);
    crashing.once("exit", (code) =>
      reject(new Error(`The app exited (${code}) before it started`)),
    );
  });
  const first = await startIdOf(f.data);
  const gone = new Promise((r) => crashing.once("exit", r));
  // Its whole process group on POSIX, as a crash of the app takes it.
  if (process.platform === "win32") crashing.kill("SIGKILL");
  else process.kill(-crashing.pid!, "SIGKILL");
  await gone;
  const again = await Effect.runPromise(ensure(f.data, "test", appStart(f.home)));
  expect(again).toMatchObject({
    hello: { daemon: { startId: first } },
    started: false,
    replaced: false,
  });
});

it("a daemon from an older app version is stopped and replaced; a newer one is left alone, and so is a ready one at the user's Restart", async () => {
  const f = folder();
  const start = appStart(f.home);
  await Effect.runPromise(ensure(f.data, "test", start));
  const first = await startIdOf(f.data);
  // Clients of the lowest version semantic versioning orders, and of one
  // above any release: the running daemon is newer than the first and older
  // than the second.
  const fromOlderApp = await Effect.runPromise(
    ensure(f.data, "test", start, { version: "0.0.0-0" }),
  );
  expect(fromOlderApp).toMatchObject({ hello: { daemon: { startId: first } }, replaced: false });
  const fromNewerApp = await Effect.runPromise(
    ensure(f.data, "test", start, { version: "999999.0.0" }),
  );
  expect(fromNewerApp.replaced).toBe(true);
  expect(fromNewerApp.hello.daemon.startId).not.toBe(first);
  expect(await startIdOf(f.data)).toBe(fromNewerApp.hello.daemon.startId);
  // One that hung and then answered again too, though none is started where none runs.
  const again = await Effect.runPromise(
    ensure(f.data, "test", start, { version: "999999.0.0", startIfNone: false }),
  );
  expect(again.replaced).toBe(true);
  expect(again.hello.daemon.startId).not.toBe(fromNewerApp.hello.daemon.startId);
  const restarted = await Effect.runPromise(ensure(f.data, "test", start, { replaceFailed: true }));
  // The same daemon: its first hello may still have said starting.
  expect(restarted).toMatchObject({
    hello: { daemon: { startId: again.hello.daemon.startId } },
    started: false,
    replaced: false,
  });
});

// The app starts no other daemon until the user asks, and their
// Restart is that ask (ARCHITECTURE.md, Daemon, "Startup state").
it("a daemon whose boot failed is kept by a launch and replaced by the user's Restart, unless a newer app's", async () => {
  const f = folder();
  fs.mkdirSync(f.data, { recursive: true });
  // Hand-written: a file of something else where the database goes, which
  // SQLite reads as not a database.
  fs.writeFileSync(path.join(f.data, "arroxy.db"), "not a database");
  const start = appStart(f.home);
  const failed = await Effect.runPromise(ensure(f.data, "test", start));
  expect(failed.hello.state.code).toBe("failed");
  const launched = await Effect.runPromise(ensure(f.data, "test", start));
  expect(launched).toMatchObject({ hello: failed.hello, started: false });
  // A client of the lowest version semantic versioning orders.
  const fromOlderApp = await Effect.runPromise(
    ensure(f.data, "test", start, { version: "0.0.0-0", replaceFailed: true }),
  );
  expect(fromOlderApp).toMatchObject({ hello: failed.hello, started: false });
  const restarted = await Effect.runPromise(ensure(f.data, "test", start, { replaceFailed: true }));
  expect(restarted.started).toBe(true);
  expect(restarted.hello.daemon.startId).not.toBe(failed.hello.daemon.startId);
  expect(await startIdOf(f.data)).toBe(restarted.hello.daemon.startId);
});

it("a start that fails before the daemon listens says why, by the daemon's code", async () => {
  const f = folder();
  fs.writeFileSync(f.data, "a file where the data folder goes");
  const exit = await Effect.runPromiseExit(ensure(f.data, "test", appStart(f.home)));
  expect(Exit.isFailure(exit) ? exit.cause.reasons : []).toMatchObject([
    {
      error: {
        code: "not_started",
        failure: {
          code: "data_folder_unwritable",
          params: { path: f.data },
          message: "Can't write the data folder",
        },
      },
    },
  ]);
});

it("a runtime the OS refuses to run fails the start not_started, naming it in the user's words", async () => {
  const f = folder();
  // A path through a file: on macOS and Linux Node throws for it at once
  // (ENOTDIR) rather than emitting, as it does for a broken install; on
  // Windows it is simply missing, which Node emits.  Either way the user
  // reads the same.
  fs.mkdirSync(f.home, { recursive: true });
  const file = path.join(f.home, "a-file");
  fs.writeFileSync(file, "");
  const runtime = path.join(file, "electron");
  const exit = await Effect.runPromiseExit(
    startDaemon({ runtime, entry, home: f.home, args })(f.data),
  );
  // The OS's code for why, such as ENOTDIR, varies by system.
  const said = (Exit.isFailure(exit) ? exit.cause.reasons : []).map((r) =>
    r._tag === "Fail"
      ? {
          code: (r.error as { code: string }).code,
          message: (r.error as { message: string }).message.replace(/\([A-Z_]+\)$/, "(<code>)"),
        }
      : r,
  );
  expect(said).toEqual([
    { code: "not_started", message: `The daemon didn't start: ${runtime} won't run (<code>)` },
  ]);
});

// A daemon whose boot fails before it listens, in a folder that holds its log.
const bootFails = `
console.log(JSON.stringify({
  event: "failed",
  reason: { code: "database_corrupt", params: { path: "arroxy.db" }, message: "The database is damaged" },
}));
process.exit(${DAEMON_EXIT.bootFailed});
`;

it("a start that fails before the daemon listens says why from its log, by the daemon's code", async () => {
  const f = folder();
  fs.mkdirSync(f.data, { recursive: true });
  const script = path.join(path.dirname(f.data), "boot-fails.mjs");
  fs.writeFileSync(script, bootFails);
  const exit = await Effect.runPromiseExit(
    startDaemon({ runtime: process.execPath, entry: script, home: f.home })(f.data),
  );
  expect(Exit.isFailure(exit) ? exit.cause.reasons : []).toMatchObject([
    {
      error: {
        code: "not_started",
        failure: { code: "database_corrupt", params: { path: "arroxy.db" } },
      },
    },
  ]);
});

// A start that never listens, such as one stuck on a dead mount, and
// takes the data folder's lock first when told to, saying so as a daemon
// does then, before any discovery file, which a daemon writes only once it
// listens: it says where it runs, then waits forever.
const stuck = `
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
const data = process.argv[process.argv.indexOf("--data") + 1];
if (process.argv.includes("--lock")) {
  globalThis.lock = new DatabaseSync(path.join(data, "lock.db"));
  globalThis.lock.exec("BEGIN EXCLUSIVE");
  process.stdout.write(JSON.stringify({ event: "lock_taken", pid: process.pid }) + "\\n");
}
// Told to, it takes the lock only once no other process holds it, saying so then.
if (process.argv.includes("--lock-later")) {
  const take = () => {
    const db = new DatabaseSync(path.join(data, "lock.db"));
    try {
      db.exec("BEGIN EXCLUSIVE");
      globalThis.lock = db;
      process.stdout.write(JSON.stringify({ event: "lock_taken", pid: process.pid }) + "\\n");
    } catch {
      db.close();
      setTimeout(take, 20);
    }
  };
  take();
}
// Told to, it fails as a boot that fails does once the file named appears.
const failOn = process.argv.indexOf("--fail-on");
if (failOn >= 0) {
  const file = process.argv[failOn + 1];
  fs.watch(path.dirname(file), () => {
    if (!fs.existsSync(file)) return;
    process.stdout.write(JSON.stringify({
      event: "failed",
      reason: { code: "database_corrupt", params: { path: "arroxy.db" }, message: "The database is damaged" },
    }) + "\\n");
    process.exit(${DAEMON_EXIT.bootFailed});
  });
}
fs.writeFileSync(path.join(data, "pid.tmp"), String(process.pid));
fs.renameSync(path.join(data, "pid.tmp"), path.join(data, "pid"));
setInterval(() => {}, 1e6);
`;

interface StuckRow {
  readonly name: string;
  readonly lock: boolean;
  readonly other?: boolean;
  readonly unreadable?: boolean;
  /** A discovery file a killed daemon left, naming a process that ended. */
  readonly leftover?: boolean;
  /** What each read of the lock says once the start has been silent for its limit. */
  readonly reads?: ReadonlyArray<boolean | undefined>;
  readonly expected: {
    readonly exit: Exit.Exit<unknown, unknown>;
    /** Whether the start still runs; for one the app's Force stop ended, whether the folder is still held, as the OS frees it before the process is reaped. */
    readonly alive: boolean;
    /** What the app's Force stop did then, for a start left running as its own. */
    readonly forced?: string;
  };
}
it.each([
  {
    name: "a start stuck before it takes the data folder is ended and fails not_started",
    lock: false,
    expected: { exit: Exit.fail(expect.objectContaining({ code: "not_started" })), alive: false },
  },
  {
    // Such as a drain's, which the start's caller waits out.
    name: "a start stuck while another daemon holds the data folder is left running, saying the folder is another's",
    lock: false,
    other: true,
    expected: { exit: Exit.succeed("other"), alive: true },
  },
  {
    // A read that fails once says nothing; the lock's contract has the start read again.
    name: "a start stuck while one read of the data folder's lock fails is left running as another's, once the lock reads held",
    lock: false,
    other: true,
    reads: [undefined, true],
    expected: { exit: Exit.succeed("other"), alive: true },
  },
  {
    name: "a start stuck while the data folder's lock stays unreadable is ended and fails not_started, saying so",
    lock: false,
    unreadable: true,
    expected: {
      exit: Exit.fail(
        expect.objectContaining({
          code: "not_started",
          message: expect.stringContaining("whose lock can't be read"),
        }),
      ),
      alive: false,
    },
  },
  {
    // Not `own`: one that then ended without listening would read as a
    // client's stop of the app's own start, ending the app without a word.
    name: "a start stuck after it took the data folder, with no discovery file yet, is left running as one no discovery file proves its own, which the app's Force stop ends",
    lock: true,
    expected: { exit: Exit.succeed("other"), alive: false, forced: "killed" },
  },
  {
    // As after a Force stop and a Restart that hangs again.
    name: "a start stuck after it took the data folder, beside a discovery file a killed daemon left, is ended by the app's Force stop too",
    lock: true,
    leftover: true,
    expected: { exit: Exit.succeed("other"), alive: false, forced: "killed" },
  },
])("$name", async ({ lock, other, unreadable, reads, leftover, expected }: StuckRow) => {
  const f = folder();
  fs.mkdirSync(f.data, { recursive: true });
  if (leftover === true) {
    // A process that has ended: its PID names no daemon.
    const ended = spawn(process.execPath, ["-e", ""]);
    await new Promise((r) => ended.once("exit", r));
    fs.writeFileSync(
      discoveryPath(f.data),
      JSON.stringify({
        format: 1,
        endpoint: "",
        pid: ended.pid,
        pidStartedAt: "0",
        startId: "s",
        token: "t",
      }),
    );
  }
  // A folder where the lock database should be: opening it fails, and not as a busy lock.
  if (unreadable === true) fs.mkdirSync(path.join(f.data, "lock.db"));
  const another = other === true ? new DatabaseSync(path.join(f.data, "lock.db")) : undefined;
  another?.exec("BEGIN EXCLUSIVE");
  const script = path.join(path.dirname(f.data), "stuck.mjs");
  fs.writeFileSync(script, stuck);
  const pidFile = path.join(f.data, "pid");
  const watcher = fs.watch(f.data);
  const running = new Promise<number>((resolve) =>
    watcher.on("change", () => {
      if (fs.existsSync(pidFile)) resolve(Number(fs.readFileSync(pidFile, "utf8")));
    }),
  );
  const program = { runtime: process.execPath, entry: script, home: f.home };
  const start = startDaemon({ ...program, args: lock ? ["--lock"] : [] });
  const exit = await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.exit(start(f.data)), {
        startImmediately: true,
      });
      const pid = yield* Effect.promise(() => running);
      watcher.close();
      // The silence's limit, then the time the lock's reads may take.
      if (reads !== undefined) {
        let looks = 0;
        lockRead.read = () => reads[Math.min(looks++, reads.length - 1)];
      }
      yield* TestClock.adjust(`${10_000 + LOCK_LOOK_MS * LOCK_LOOKS} millis`);
      return { pid, exit: yield* Fiber.join(fiber) };
    }).pipe(Effect.provide(TestClock.layer())),
  );
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  // The app's Force stop, given the start it holds, as the app asks it.
  const forced =
    expected.forced === undefined
      ? undefined
      : (await Effect.runPromise(forceStop(f.data, undefined, undefined, start.holder)))._tag;
  const left = forced === undefined ? alive(exit.pid) : lockHeld(f.data) === true;
  if (alive(exit.pid)) process.kill(exit.pid, "SIGKILL");
  another?.close();
  // The folder's cleanup waits for a lock that is free, which an unreadable one never is.
  if (unreadable === true) fs.rmSync(path.join(f.data, "lock.db"), { recursive: true });
  expect({ exit: exit.exit, alive: left, ...(forced === undefined ? {} : { forced }) }).toEqual(
    expected,
  );
});

// Bug: at a busy login a core said nothing for 10 seconds, so the app ended it
// and told a person who had opened nothing that Arroxy couldn't start.
it.each<{
  readonly name: string;
  readonly how: Partial<DaemonProgram>;
  /** The seconds of silence, in the steps the start may wait them in. */
  readonly seconds: ReadonlyArray<number>;
}>([
  {
    name: "a translated start, as an x64 app's under Rosetta, is looked at after a minute of silence",
    how: { translated: true },
    seconds: [10, 50],
  },
  {
    name: "a start nobody waits in front of, as a login's, is looked at after a minute of silence",
    how: { unattended: async () => true },
    seconds: [10, 50],
  },
  {
    name: "a start a person asked for is looked at after 10 seconds of silence",
    how: { unattended: async () => false },
    seconds: [10],
  },
])("$name", async ({ how, seconds }) => {
  const f = folder();
  fs.mkdirSync(f.data, { recursive: true });
  // Another daemon holds the folder, so the look, once it comes, settles at
  // once: the start is left running as another's.
  const another = new DatabaseSync(path.join(f.data, "lock.db"));
  another.exec("BEGIN EXCLUSIVE");
  const script = path.join(path.dirname(f.data), "stuck.mjs");
  fs.writeFileSync(script, stuck);
  const pidFile = path.join(f.data, "pid");
  const watcher = fs.watch(f.data);
  const running = new Promise<number>((resolve) =>
    watcher.on("change", () => {
      if (fs.existsSync(pidFile)) resolve(Number(fs.readFileSync(pidFile, "utf8")));
    }),
  );
  const program = { runtime: process.execPath, entry: script, home: f.home, ...how };
  const looks = LOCK_LOOK_MS * LOCK_LOOKS;
  let pid: number | undefined;
  try {
    const { early, late } = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.exit(startDaemon(program)(f.data)), {
          startImmediately: true,
        });
        pid = yield* Effect.promise(() => running);
        watcher.close();
        const early: Array<unknown> = [];
        for (const step of seconds) {
          yield* TestClock.adjust(`${step * 1000 - 1} millis`);
          early.push(fiber.pollUnsafe());
          yield* TestClock.adjust("1 millis");
          // What the start asks for then is answered before the clock goes on.
          yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
        }
        yield* TestClock.adjust(`${looks} millis`);
        return { early, late: fiber.pollUnsafe() };
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect(early).toEqual(seconds.map(() => undefined));
    expect(late).toEqual(Exit.succeed(Exit.succeed("other")));
  } finally {
    if (pid !== undefined) process.kill(pid, "SIGKILL");
    another.close();
  }
});

// A daemon that writes down the environment it got, then exits.
const environment = `
import * as fs from "node:fs";
import * as path from "node:path";
const data = process.argv[process.argv.indexOf("--data") + 1];
fs.writeFileSync(path.join(data, "env.json"), JSON.stringify(process.env));
`;

it("the daemon runs in Node mode with a fixed environment, never its caller's", async () => {
  const f = folder();
  const script = path.join(path.dirname(f.data), "environment.mjs");
  fs.writeFileSync(script, environment);
  process.env["ARROXY_CALLERS_OWN"] = "leaks";
  try {
    await Effect.runPromiseExit(
      startDaemon({ runtime: process.execPath, entry: script, home: f.home })(f.data),
    );
  } finally {
    delete process.env["ARROXY_CALLERS_OWN"];
  }
  const env = JSON.parse(fs.readFileSync(path.join(f.data, "env.json"), "utf8"));
  expect({ mode: env.ELECTRON_RUN_AS_NODE, leaked: env.ARROXY_CALLERS_OWN }).toEqual({
    mode: "1",
    leaked: undefined,
  });
});

// Holds the data folder's lock as a daemon does, says so, and on a line
// from stdin writes the discovery file it is given as its own.
const holder = `
import * as fs from "node:fs";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
const [data, discovery] = process.argv.slice(2);
globalThis.lock = new DatabaseSync(path.join(data, "lock.db"));
globalThis.lock.exec("BEGIN EXCLUSIVE");
console.log("holding");
process.stdin.once("data", () => {
  fs.copyFileSync(discovery, path.join(data, "discovery.tmp"));
  fs.renameSync(path.join(data, "discovery.tmp"), path.join(data, "discovery.json"));
});
`;

// The holder, written beside the data folder `data`.
const holderScript = (data: string) => {
  const script = path.join(path.dirname(data), "holder.mjs");
  fs.writeFileSync(script, holder);
  return script;
};

it("a start that finds the data folder held succeeds, saying the daemon is another's, and the app proves the daemon holding it once that one writes its discovery file", async () => {
  const f = folder();
  // A real daemon elsewhere, whose discovery file the holder takes as its own.
  const other = folder();
  await Effect.runPromise(ensure(other.data, "test", appStart(other.home)));
  fs.mkdirSync(f.data, { recursive: true });
  const holding = spawn(
    process.execPath,
    [holderScript(f.data), f.data, discoveryPath(other.data)],
    {
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const gone = new Promise((r) => holding.once("exit", r));
  try {
    await new Promise((resolve) => holding.stdout.once("data", resolve));
    // The app's own start exits 3 and says the folder is another's; only
    // then does the holder say where it listens.
    const whose: Array<string> = [];
    const start = (data: string) =>
      Effect.tap(appStart(f.home)(data), (w) =>
        Effect.sync(() => {
          whose.push(w);
          holding.stdin.write("go\n");
        }),
      );
    const proved = await Effect.runPromise(ensure(f.data, "test", start));
    expect({ proved, whose }).toMatchObject({
      proved: { hello: { daemon: { startId: await startIdOf(other.data) } }, replaced: false },
      whose: ["other"],
    });
  } finally {
    holding.kill("SIGKILL");
    await gone;
  }
});

it("the app's daemon leaves its lifecycle lines in its log, those it writes after the app stopped reading included", async () => {
  const f = folder();
  await Effect.runPromise(ensure(f.data, "test", appStart(f.home)));
  const stopped = logged(f.data, "stopped");
  await Effect.runPromise(stop(f.data, "test"));
  expect(await stopped).toEqual(expect.arrayContaining(["listening", "stopping", "stopped"]));
});

it.each([
  {
    name: "a start moves a log past 64 KiB aside, as the previous log",
    size: 1 << 16,
    held: false,
    moved: true,
  },
  { name: "a start keeps a smaller log and adds to it", size: 1000, held: false, moved: false },
  {
    name: "a start that finds the folder held keeps the running daemon's log, however large",
    size: 1 << 16,
    held: true,
    moved: false,
  },
  {
    name: "a start that can't move the log aside adds to it",
    size: 1 << 16,
    held: false,
    moved: false,
    blocked: true,
  },
])("$name", async ({ size, held, moved, blocked }) => {
  const f = folder();
  fs.mkdirSync(f.data, { recursive: true });
  const old = "x".repeat(size) + "\n";
  fs.writeFileSync(daemonLog(f.data), old);
  const previous = path.join(f.data, "daemon.previous.log");
  // A folder that holds a file, where no rename can put the log.
  if (blocked === true) {
    fs.mkdirSync(previous);
    fs.writeFileSync(path.join(previous, "kept"), "");
  }
  const holding = held
    ? spawn(process.execPath, [holderScript(f.data), f.data, ""], {
        stdio: ["pipe", "pipe", "inherit"],
      })
    : undefined;
  try {
    if (holding !== undefined) await new Promise((r) => holding.stdout!.once("data", r));
    await Effect.runPromise(
      startDaemon({ runtime: process.execPath, entry, home: f.home, args })(f.data),
    );
    const now = fs.readFileSync(daemonLog(f.data), "utf8");
    expect({
      previous: fs.statSync(previous, { throwIfNoEntry: false })?.isFile()
        ? fs.readFileSync(previous, "utf8")
        : undefined,
      logStartsWithOld: now.startsWith(old),
      listening: now.includes('"listening"') || held,
    }).toEqual({ previous: moved ? old : undefined, logStartsWithOld: !moved, listening: true });
  } finally {
    holding?.kill("SIGKILL");
  }
});

// The app as another client opens it: writes down the arguments it got,
// makes sure the daemon of the folder they name runs, as the shell does
// (`ensure` over its `startDaemon`, which starts again once when its first
// daemon found the folder held and ended), and ends; or, told to fail, ends
// with code 1 and starts nothing.
const openedApp = `
import * as fs from "node:fs";
import { Effect } from "effect";
import { ensure } from ${JSON.stringify(import.meta.resolve("@arroxy/client/node/connect"))};
import { startDaemon } from ${JSON.stringify(new URL("../src/daemon.ts", import.meta.url).href)};
const [home, entry, fail, ...args] = process.argv.slice(1);
fs.mkdirSync(home, { recursive: true });
fs.writeFileSync(home + "/args.json", JSON.stringify(args));
if (fail === "fail") process.exit(1);
const data = args[args.indexOf("--data") + 1];
await Effect.runPromise(
  ensure(
    data,
    "shell",
    startDaemon({ runtime: process.execPath, entry, home, args: ["--no-tool-search"] }),
  ),
);
`;
const launching =
  (home: string, fail: boolean): Launch =>
  (args) => {
    // What it prints goes beside its arguments, for a failure to show.
    fs.mkdirSync(home, { recursive: true });
    const out = fs.openSync(path.join(home, "app.out"), "w");
    const app = spawn(
      process.execPath,
      ["--input-type=module", "-e", openedApp, home, entry, fail ? "fail" : "", ...args],
      { cwd: import.meta.dirname, stdio: ["ignore", out, out] },
    );
    fs.closeSync(out);
    return { process: app, release: () => app.unref() };
  };

// What the app and its daemon printed, for a failure to show: the daemon's
// log is in the test's data folder, which is deleted after it.
const printed = (f: { readonly home: string; readonly data: string }) =>
  ["app.out", "daemon.log"]
    .map((name) => {
      const file = name === "app.out" ? path.join(f.home, name) : path.join(f.data, name);
      return `--- ${name}\n${fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "(none)"}`;
    })
    .join("\n");

// A reader's look at the folder's lock, as a client's while it waits for
// the app: held from before the app's first daemon tries to take the folder
// until that daemon finds it held and ends, which it says in its log.  The
// caller ends it, whatever happened, before the folder is removed: on
// Windows an open database file can't be deleted.
const lookingAtLock = (data: string) => {
  fs.mkdirSync(data, { recursive: true });
  const reader = new DatabaseSync(path.join(data, "lock.db"));
  reader.exec("BEGIN");
  reader.prepare("SELECT count(*) FROM sqlite_master").get();
  const log = path.join(data, "daemon.log");
  const said = () => {
    try {
      return fs.readFileSync(log, "utf8").includes("lock_held");
    } catch {
      return false;
    }
  };
  const watcher = fs.watch(data);
  const end = () => {
    watcher.close();
    if (reader.isOpen) reader.close();
  };
  watcher.on("change", () => {
    if (reader.isOpen && said()) end();
  });
  watcher.on("error", end);
  return end;
};

// The client's open of the app, which ends with the core the app started;
// with `look`, while the client's look at the lock is held (`lookingAtLock`).
// What it got and what it should have, with what the app and its daemon
// printed, for a failure to show.
const opensHidden = async (look: boolean) => {
  const f = folder();
  const end = look ? lookingAtLock(f.data) : () => {};
  try {
    const opened = await Effect.runPromise(
      ensure(f.data, "test", openApp("arroxy", launching(f.home, false))),
    ).catch((e: unknown) => {
      throw new Error(printed(f), { cause: e });
    });
    return {
      got: {
        args: JSON.parse(fs.readFileSync(path.join(f.home, "args.json"), "utf8")),
        startId: opened.hello.daemon.startId,
      },
      want: { args: ["--hidden", "--data", f.data], startId: await startIdOf(f.data) },
      printed: printed(f),
    };
  } finally {
    end();
  }
};

it("a client that finds no core opens the app hidden on its data folder, and gets the core the app starts", async () => {
  const { got, want, printed } = await opensHidden(false);
  expect(got, printed).toEqual(want);
});

it("a client that finds no core gets the core the app starts even when its look at the lock makes the app's first daemon find the folder held", async () => {
  const { got, want, printed } = await opensHidden(true);
  expect(got, printed).toEqual(want);
});

it("a client whose app ends before any core holds the folder fails not_started as the app ends", async () => {
  const f = folder();
  const exit = await Effect.runPromiseExit(
    ensure(f.data, "test", openApp("arroxy", launching(f.home, true))),
  );
  expect(Exit.isFailure(exit) ? exit.cause.reasons : []).toMatchObject([
    { error: { code: "not_started", message: "Arroxy closed before its core started (1)" } },
  ]);
});

it("a client whose app file is missing, or one the OS refuses to run, fails not_started: Arroxy didn't open", async () => {
  const f = folder();
  // An empty file, as a broken install: Node throws for it at once
  // (ENOEXEC, or a bad .exe on Windows) rather than emitting.  Linux hands
  // such a file to /bin/sh, which runs it, so that row has nothing to check
  // there; a path through a file (ENOTDIR) throws there too.
  const refused = path.join(f.home, process.platform === "win32" ? "refused.exe" : "refused");
  fs.mkdirSync(f.home, { recursive: true });
  fs.writeFileSync(refused, "");
  fs.chmodSync(refused, 0o755);
  const absent = path.join(f.home, "absent");
  const throughFile = path.join(refused, "arroxy");
  for (const app of process.platform === "linux"
    ? [absent, throughFile]
    : [absent, refused, throughFile]) {
    const exit = await Effect.runPromiseExit(openApp(app)(f.data));
    // The OS's code for why, such as ENOEXEC, varies by system.
    const said = (Exit.isFailure(exit) ? exit.cause.reasons : []).map((r) =>
      r._tag === "Fail"
        ? {
            ...(r.error as { code: string; message: string }),
            message: (r.error as { message: string }).message.replace(/\([A-Z_]+\)$/, "(<code>)"),
          }
        : r,
    );
    expect(said, app).toMatchObject([
      { code: "not_started", message: `Arroxy didn't open: ${app} won't run (<code>)` },
    ]);
  }
});

it("a client whose app never starts a core fails not_started after 2 minutes, and lets the app go", async () => {
  const f = folder();
  // An app that runs on and never takes the folder.
  const app = new EventEmitter() as ChildProcess;
  let released = false;
  const launch: Launch = () => ({ process: app, release: () => void (released = true) });
  const exit = await Effect.runPromise(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.exit(openApp("arroxy", launch)(f.data)), {
        startImmediately: true,
      });
      yield* TestClock.adjust("119 seconds");
      const early = fiber.pollUnsafe();
      yield* TestClock.adjust("1 second");
      return { early, exit: yield* Fiber.join(fiber) };
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect({ early: exit.early, exit: exit.exit, released }).toEqual({
    early: undefined,
    exit: Exit.fail(
      expect.objectContaining({
        code: "not_started",
        message: "Arroxy didn't start its core within 2 minutes",
      }),
    ),
    released: true,
  });
});

// Bugs: the app stopped reading a start's lines once its wait ended, so a
// start that took the data folder only then was no holder its Force stop
// could end, and one that then failed before it listened read as a
// client's stop, ending the app without a word.
it("a start left running after its wait is followed until it listens or ends, by its own lines alone: one that takes the data folder only then is the holder the app's Force stop ends, and one that then fails before it listens is the failure its start gives once it ended", async () => {
  const f = folder();
  fs.mkdirSync(f.data, { recursive: true });
  const script = path.join(path.dirname(f.data), "stuck.mjs");
  fs.writeFileSync(script, stuck);
  const pidFile = path.join(f.data, "pid");
  const trigger = path.join(path.dirname(f.data), "fail");
  // A start, the pid it runs as and how its wait went, once the wait has passed.
  const silent = async (args: ReadonlyArray<string>) => {
    fs.rmSync(pidFile, { force: true });
    const watcher = fs.watch(f.data);
    const running = new Promise<number>((resolve) =>
      watcher.on("change", () => {
        if (fs.existsSync(pidFile)) resolve(Number(fs.readFileSync(pidFile, "utf8")));
      }),
    );
    const start = startDaemon({ runtime: process.execPath, entry: script, home: f.home, args });
    const { pid, exit } = await Effect.runPromise(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(Effect.exit(start(f.data)), {
          startImmediately: true,
        });
        const pid = yield* Effect.promise(() => running);
        watcher.close();
        yield* TestClock.adjust(`${10_000 + LOCK_LOOK_MS * LOCK_LOOKS} millis`);
        return { pid, exit: yield* Fiber.join(fiber) };
      }).pipe(Effect.provide(TestClock.layer())),
    );
    onTestFinished(() => {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        // Ended already.
      }
    });
    return { start, pid, exit };
  };

  // Waiting behind another holder, it takes the folder once that one lets
  // go; another process's line in the log they share, as a second launch's
  // start that listened, says nothing of it.
  const another = new DatabaseSync(path.join(f.data, "lock.db"));
  another.exec("BEGIN EXCLUSIVE");
  const late = await silent(["--lock-later"]);
  expect(late.exit).toEqual(Exit.succeed("other"));
  expect(late.start.holder()).toBeUndefined();
  fs.appendFileSync(daemonLog(f.data), `${JSON.stringify({ event: "listening", pid: 1 })}\n`);
  another.close();
  await vi.waitFor(() => expect(late.start.holder()).toBe(late.pid));
  expect(
    (await Effect.runPromise(forceStop(f.data, undefined, undefined, late.start.holder)))._tag,
  ).toBe("killed");

  // Holding the folder, it fails once its wait has passed.
  const failing = await silent(["--lock", "--fail-on", trigger]);
  expect(failing.exit).toEqual(Exit.succeed("other"));
  fs.writeFileSync(trigger, "");
  expect(await Effect.runPromise(failing.start.ended!)).toMatchObject({
    code: "not_started",
    failure: { code: "database_corrupt", params: { path: "arroxy.db" } },
  });
});
