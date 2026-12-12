// Force stop, and how a daemon that died is told from one that stopped,
// against a process this test starts and a discovery file it writes, so a
// wrong check kills the test's own child, never a daemon (ARCHITECTURE.md,
// Daemon, "The discovery file").

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it } from "vitest";
import { lockHeld } from "@arroxy/os/lock";
import { ended, ensure, forceStop } from "../src/node/connect.ts";

// Undone last first: a stand-in daemon ends before its folder goes, since
// Windows deletes no file a live process holds open.
const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

// A data folder with its lock left on disk unheld, as every daemon that
// exited leaves it.
const folder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-force-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  new DatabaseSync(path.join(dir, "lock.db")).close();
  return dir;
};

// A process that stands in for a hung daemon of `dir`: it takes the
// folder's lock as a daemon does when `locks`, prints its runtime's start
// by its own clock, as a daemon writes it, then never ends by itself.
const hung = async (dir: string, locks: boolean) => {
  const child = spawn(
    process.execPath,
    [
      "-e",
      `if (process.argv[2] === "lock") {
         globalThis.lock = new (require("node:sqlite").DatabaseSync)(require("node:path").join(process.argv[1], "lock.db"));
         globalThis.lock.exec("BEGIN EXCLUSIVE");
       }
       console.log(Math.floor(performance.timeOrigin));
       setInterval(() => {}, 1e6);`,
      dir,
      locks ? "lock" : "no",
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  const exited = new Promise<NodeJS.Signals | null>((r) => child.on("exit", (_, s) => r(s)));
  cleanups.push(() => (child.kill("SIGKILL"), exited));
  const startedAt = await new Promise<string>((r) =>
    child.stdout.once("data", (b: Buffer) => r(b.toString("utf8").trim())),
  );
  // How it ended once this test ends it: SIGTERM only if nothing killed it first.
  const end = () => (child.kill("SIGTERM"), exited);
  return { pid: child.pid!, startedAt, exited, end };
};

// The discovery file, hand-written as the daemon writes it (`writeDiscovery`).
const discovery = (dir: string, pid: number, pidStartedAt: string) => {
  fs.writeFileSync(
    path.join(dir, "discovery.json"),
    JSON.stringify({ format: 1, endpoint: "", pid, pidStartedAt, startId: "s", token: "t" }),
  );
  return dir;
};

it("kills the daemon its discovery file names while the folder's lock is held, and answers once the folder is free for the next start", async () => {
  const dir = folder();
  const p = await hung(dir, true);
  const r = await Effect.runPromise(forceStop(discovery(dir, p.pid, p.startedAt)));
  expect(r).toEqual({ _tag: "killed", pid: p.pid });
  expect(lockHeld(dir)).toBe(false);
  expect(await p.exited).toBe(process.platform === "win32" ? null : "SIGKILL");
});

it("says the kill didn't free the folder when the daemon it killed still holds it once the wait is over", async () => {
  const dir = folder();
  // The lock's holder stands apart from the PID the discovery file names, so the kill can't free it.
  const holder = await hung(dir, true);
  const named = await hung(dir, false);
  const image = fs.realpathSync.native(process.execPath);
  const r = await Effect.runPromise(
    forceStop(discovery(dir, named.pid, named.startedAt), image, "0 millis"),
  );
  expect(r).toEqual({ _tag: "not_killed", reason: "still_held", pid: named.pid });
  expect(await named.exited).toBe(process.platform === "win32" ? null : "SIGKILL");
  expect(await holder.end()).toBe("SIGTERM");
});

// Windows frees a killed process's files only once its teardown ends: on a
// busy 8-core VM that came up to 6.5 s after `taskkill` returned, and past
// 5 s on CI's Windows runner.
it("waits for the folder a killed daemon frees seconds after the kill, as on a busy Windows computer, and answers killed once it is free", async () => {
  const dir = folder();
  const holder = await hung(dir, true);
  const named = await hung(dir, false);
  const image = fs.realpathSync.native(process.execPath);
  const r = await Effect.runPromise(
    Effect.gen(function* () {
      const stopping = yield* Effect.forkChild(
        forceStop(discovery(dir, named.pid, named.startedAt), image),
      );
      yield* Effect.promise(() => named.exited);
      yield* TestClock.adjust("10 seconds");
      expect(stopping.pollUnsafe()).toBeUndefined();
      // Its exit means the OS has let go of its files.
      yield* Effect.promise(() => holder.end());
      yield* TestClock.adjust("1 second");
      return yield* Fiber.join(stopping);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(r).toEqual({ _tag: "killed", pid: named.pid });
});

it("takes a daemon that no longer answers, whose folder is freed seconds after it died, as on a busy Windows computer, for crashed", async () => {
  const dir = folder();
  // Its discovery file names an endpoint nobody listens at, as a dead daemon's does.
  const dying = await hung(dir, true);
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "d.sock");
  fs.writeFileSync(
    path.join(dir, "discovery.json"),
    JSON.stringify({
      format: 1,
      endpoint,
      pid: dying.pid,
      pidStartedAt: dying.startedAt,
      startId: "s",
      token: "t",
    }),
  );
  const r = await Effect.runPromise(
    Effect.gen(function* () {
      const reading = yield* Effect.forkChild(ended(dir, "s"));
      yield* TestClock.adjust("10 seconds");
      expect(reading.pollUnsafe()).toBeUndefined();
      yield* Effect.promise(() => dying.end());
      yield* TestClock.adjust("1 second");
      return yield* Fiber.join(reading);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(r).toBe("crashed");
});

it("takes a daemon that no longer answers and still holds its folder once the OS has had its time to free it for hung, for Force stop", async () => {
  const dir = folder();
  const holding = await hung(dir, true);
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "d.sock");
  fs.writeFileSync(
    path.join(dir, "discovery.json"),
    JSON.stringify({
      format: 1,
      endpoint,
      pid: holding.pid,
      pidStartedAt: holding.startedAt,
      startId: "s",
      token: "t",
    }),
  );
  const exit = await Effect.runPromiseExit(
    Effect.gen(function* () {
      const reading = yield* Effect.forkChild(ended(dir, "s"));
      yield* TestClock.adjust("1 minute");
      return yield* Fiber.join(reading);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(Exit.isFailure(exit) ? exit.cause.reasons : []).toMatchObject([
    { error: { code: "not_answering" } },
  ]);
  expect(await holding.end()).toBe("SIGTERM");
});

it("kills nothing while no one holds the lock, and says none runs", async () => {
  const dir = folder();
  const p = await hung(dir, false);
  const r = await Effect.runPromise(forceStop(discovery(dir, p.pid, p.startedAt)));
  expect(r).toEqual({ _tag: "none_running" });
  expect(await p.end()).toBe("SIGTERM");
});

it("kills nothing whose start is later than the file says, a stranger that got the PID", async () => {
  const dir = folder();
  const p = await hung(dir, true);
  const r = await Effect.runPromise(
    forceStop(discovery(dir, p.pid, String(Number(p.startedAt) - 10_000))),
  );
  expect(r).toEqual({ _tag: "not_killed", reason: "not_daemon", pid: p.pid });
  expect(await p.end()).toBe("SIGTERM");
});

it("kills nothing while the lock is held but no discovery file names a daemon", async () => {
  const dir = folder();
  const p = await hung(dir, true);
  expect(await Effect.runPromise(forceStop(dir))).toEqual({
    _tag: "not_killed",
    reason: "no_discovery",
  });
  expect(await p.end()).toBe("SIGTERM");
});

// A start right after a crash, as the CLI's can be: Windows lets go of a
// killed daemon's folder only once its teardown ends, measured at up to
// 6.5 s under load, past a handshake's time.
it("a start that finds the folder held while its discovery file names a dead daemon waits past a handshake's time for the OS to free it, starts again once it is free, and calls the holder hung past the OS's time", async () => {
  const dead = spawn(process.execPath, ["-e", ""]);
  await new Promise((r) => dead.on("exit", r));
  const crashed = async () => {
    const dir = folder();
    // Hand-written as the dead daemon wrote it, naming its endpoint, now gone.
    fs.writeFileSync(
      path.join(dir, "discovery.json"),
      JSON.stringify({
        format: 1,
        endpoint:
          process.platform === "win32"
            ? `\\\\.\\pipe\\${path.basename(dir)}`
            : path.join(dir, "d.sock"),
        pid: dead.pid,
        pidStartedAt: "0",
        startId: "s",
        token: "t",
      }),
    );
    // The dying daemon's teardown, which still holds the lock.
    return { dir, dying: await hung(dir, true) };
  };
  const ensuring = (
    dir: string,
    starts: { n: number },
    wait: (f: Fiber.Fiber<unknown, unknown>) => Effect.Effect<void>,
  ) =>
    Effect.runPromiseExit(
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const f = yield* Effect.forkChild(
          ensure(
            dir,
            "test",
            () =>
              Effect.sync(() => (starts.n++, "other" as const)).pipe(
                Effect.tap(() => Deferred.succeed(started, undefined)),
              ),
            // Each look is real work, as much as 30 ms on a loaded Windows computer, and the
            // clock here runs the 30 seconds of the OS's time at once: a look a second keeps it short.
            { look: "1 second" },
          ),
        );
        yield* Deferred.await(started);
        yield* wait(f);
        return yield* Fiber.join(f);
      }).pipe(Effect.provide(TestClock.layer())),
    );
  const freed = await crashed();
  const freedStarts = { n: 0 };
  const freedExit = await ensuring(freed.dir, freedStarts, (f) =>
    Effect.gen(function* () {
      yield* TestClock.adjust("11 seconds");
      expect(f.pollUnsafe()).toBeUndefined();
      yield* Effect.promise(freed.dying.end);
      yield* TestClock.adjust("1 second");
    }),
  );
  const held = await crashed();
  const heldExit = await ensuring(held.dir, { n: 0 }, () => TestClock.adjust("30 seconds"));
  await held.dying.end();
  // Its second start finds the folder free, so no daemon held it; one
  // never freed holds it past the OS's time.
  expect({
    starts: freedStarts.n,
    freed: Exit.isFailure(freedExit) ? freedExit.cause.reasons : [],
    held: Exit.isFailure(heldExit) ? heldExit.cause.reasons : [],
  }).toMatchObject({
    starts: 2,
    freed: [{ error: { code: "not_started" } }],
    held: [{ error: { code: "not_answering" } }],
  });
});

it("reports hung, for Force stop, a daemon that holds the lock and never proves itself within a handshake's time, whether or not its discovery file names it", async () => {
  for (const named of [false, true]) {
    const dir = folder();
    const p = await hung(dir, true);
    // Named as a live daemon names itself, at an endpoint it never listens on.
    if (named)
      fs.writeFileSync(
        path.join(dir, "discovery.json"),
        JSON.stringify({
          format: 1,
          endpoint:
            process.platform === "win32"
              ? `\\\\.\\pipe\\${path.basename(dir)}`
              : path.join(dir, "d.sock"),
          pid: p.pid,
          pidStartedAt: p.startedAt,
          startId: "s",
          token: "t",
        }),
      );
    // A start that finds the folder held, as a second daemon does by exiting 3.
    const exit = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const ensuring = yield* Effect.forkChild(
          ensure(dir, "test", () => Effect.succeed("other" as const)),
        );
        // The holder may not have written its discovery file yet: it gets a
        // handshake's time to prove itself.
        yield* TestClock.adjust("9 seconds");
        expect(ensuring.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("1 second");
        return yield* Fiber.join(ensuring);
      }).pipe(Effect.provide(TestClock.layer())),
    );
    expect({
      named,
      failed: Exit.isFailure(exit) ? exit.cause.reasons : [],
    }).toMatchObject({
      named,
      failed: [{ error: { code: "not_answering" } }],
    });
  }
});
