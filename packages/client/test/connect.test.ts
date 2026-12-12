// The client's side of the frozen handshake, against a daemon this test
// plays by hand, so it controls how the bytes are cut into chunks.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it, vi } from "vitest";
import { encodeFrame, proofMac, randomToken } from "@arroxy/contract/proof";
import { DatabaseSync } from "node:sqlite";
import {
  appExecutableOf,
  connect,
  ended,
  endedAfterStart,
  ensure,
  offersFor,
  hello,
  loopbackEndpoint,
  older,
  type Start,
  stop,
} from "../src/node/connect.ts";
import { clientHandshakeSeconds, ConnectError } from "../src/session.ts";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import { lockHeld } from "@arroxy/os/lock";

// A test that times a daemon's start by the reads of the lock: while `read`
// is set, it answers in place of the real read.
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

type Frame = { readonly _tag: string; readonly [k: string]: unknown };

const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

// A daemon that answers one connection's handshake through `stop`, sending
// its hello as `hello`'s bytes cut where `cut` says.  The bytes before the
// cut go with the proof frame, and the rest only once the client has
// answered that proof, so the client reads them as two chunks.
// With `slow`, it answers only once that settles: a core still busy with its
// first start.
const fakeDaemon = async (
  state: { code: string; message: string },
  cut: (hello: Buffer) => number,
  slow?: Promise<void>,
) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-client-"));
  // Where a daemon listens on this OS: a named pipe on Windows.
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "d.sock");
  const token = randomToken();
  const server = net.createServer((socket) => {
    // A client that gave up has hung up.
    socket.on("error", () => {});
    let buffer = "";
    const waiting: Array<(f: Frame) => void> = [];
    socket.on("data", (b) => {
      buffer += b.toString("utf8");
      let i: number;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const f = JSON.parse(buffer.slice(0, i)) as Frame;
        buffer = buffer.slice(i + 1);
        waiting.shift()?.(f);
      }
    });
    const next = () => new Promise<Frame>((resolve) => waiting.push(resolve));
    void (async () => {
      const challenge = await next();
      await slow;
      const nonce = randomToken();
      const clientNonce = String(challenge["nonce"]);
      const hello = Buffer.from(
        encodeFrame({
          _tag: "hello",
          versions: { app: "0.0.0", contract: 1 },
          capabilities: [],
          daemon: { startId: "s", pid: 1, startedAt: "2026-01-01T00:00:00Z" },
          state,
        }),
      );
      const at = cut(hello);
      const proof = Buffer.from(
        encodeFrame({
          _tag: "proof",
          kind: "token_hmac",
          nonce,
          mac: await proofMac(token, "daemon", clientNonce, nonce),
        }),
      );
      // The client's proof and hello come in one write, so both may be read
      // before the first wait returns.
      const answered = Promise.all([next(), next()]);
      socket.write(Buffer.concat([proof, hello.subarray(0, at)]));
      await answered;
      const stopped = next();
      socket.write(hello.subarray(at));
      await stopped;
      socket.write(encodeFrame({ _tag: "stopping" }));
    })();
  });
  await new Promise<void>((resolve) => server.listen(endpoint, resolve));
  fs.writeFileSync(
    path.join(dir, "discovery.json"),
    JSON.stringify({
      format: 1,
      endpoint,
      // This process's start, as a daemon writes its own.
      pid: process.pid,
      pidStartedAt: String(Math.floor(performance.timeOrigin)),
      startId: "s",
      token,
    }),
  );
  cleanups.push(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return dir;
};

// Bug: each chunk was decoded on its own, so a character cut between two
// chunks came out as two replacement characters.
it("reads a frame whose multi-byte character a chunk boundary cuts", async () => {
  const message = "Готово 🎉";
  const dir = await fakeDaemon({ code: "ready", message }, (hello) => {
    // Inside the emoji's four bytes.
    const at = hello.indexOf(Buffer.from("🎉")) + 2;
    expect(at).toBeGreaterThan(2);
    return at;
  });
  const hello = await Effect.runPromise(stop(dir, "cli"));
  expect(hello.state.message).toBe(message);
});

it("gives up after the handshake's 10 s, not sooner, on a daemon that takes the connection but never proves itself, and once a session ends, reports it hung for Force stop, and tells the app's window it is hung, not gone", async () => {
  // The shipped wait, whatever the run's environment asks for.
  const asked = process.env["ARROXY_TEST_HANDSHAKE_SECONDS"];
  delete process.env["ARROXY_TEST_HANDSHAKE_SECONDS"];
  cleanups.push(() => {
    if (asked !== undefined) process.env["ARROXY_TEST_HANDSHAKE_SECONDS"] = asked;
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-client-"));
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "s");
  // A hung daemon: it accepts and never sends its proof.
  const server = net.createServer(() => {});
  await new Promise<void>((resolve) => server.listen(endpoint, resolve));
  cleanups.push(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  // Hand-written, as the daemon writes it (`writeDiscovery`).
  fs.writeFileSync(
    path.join(dir, "discovery.json"),
    JSON.stringify({
      format: 1,
      endpoint,
      pid: process.pid,
      pidStartedAt: String(Math.floor(performance.timeOrigin)),
      startId: "s",
      token: "t",
    }),
  );
  const exit = await Effect.runPromiseExit(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(
        Effect.all(
          [
            Effect.exit(hello(dir, "test")),
            Effect.exit(ended(dir, "s")),
            Effect.exit(loopbackEndpoint(dir, "test")),
          ],
          { concurrency: 3 },
        ),
        { startImmediately: true },
      );
      // Users get the whole 10 s.
      yield* TestClock.adjust("9999 millis");
      expect(fiber.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 millis");
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  const hung = Exit.fail(expect.objectContaining({ code: "not_answering" }));
  expect(exit).toEqual(Exit.succeed([hung, hung, Exit.succeed({ _tag: "hung" })]));
});

// Under Rosetta an x64 app's first start spent about 16 s translating before
// its core answered, past the client's 10 s: the app saw no core on first
// launch.  The shell gives such a start a minute (`startSeconds`).
it.each([
  ["a client translated like the app waits out a core's 16 s first start", true],
  ["a client that isn't translated gives it only a handshake's 10 s", false],
] as const)("%s", async (_, translated) => {
  const asked = process.env["ARROXY_TEST_HANDSHAKE_SECONDS"];
  delete process.env["ARROXY_TEST_HANDSHAKE_SECONDS"];
  cleanups.push(() => {
    if (asked !== undefined) process.env["ARROXY_TEST_HANDSHAKE_SECONDS"] = asked;
  });
  const busy = Promise.withResolvers<void>();
  const dir = await fakeDaemon(
    { code: "starting", message: "Starting" },
    (hello) => hello.length,
    busy.promise,
  );
  const exit = await Effect.runPromiseExit(
    Effect.gen(function* () {
      const fiber = yield* Effect.forkChild(Effect.exit(hello(dir, "test", translated)), {
        startImmediately: true,
      });
      yield* TestClock.adjust("16 seconds");
      busy.resolve();
      return yield* Fiber.join(fiber);
    }).pipe(Effect.provide(TestClock.layer())),
  );
  const answered = Exit.succeed(
    expect.objectContaining({ state: { code: "starting", message: "Starting" } }),
  );
  const hung = Exit.fail(expect.objectContaining({ code: "not_answering" }));
  expect(exit).toEqual(Exit.succeed(translated ? answered : hung));
});

it("a test may shorten the client's wait for a hung daemon to 1 to 10 s; any other value leaves the shipped 10 s", () => {
  const asked = (v: string) => clientHandshakeSeconds({ ARROXY_TEST_HANDSHAKE_SECONDS: v });
  expect(["2", "0", "11", "two"].map(asked)).toEqual([2, 10, 10, 10]);
});

it("a client inside a package opens the app as its user does: a Flatpak's command, an AppImage's or a portable's file, a tar.gz's launcher, else the app's binary", () => {
  const binary = "/opt/Arroxy/arroxy-app.bin";
  expect({
    flatpak: appExecutableOf({ kind: "flatpak" }, binary),
    appimage: appExecutableOf({ kind: "appimage", file: "/home/jo/Arroxy.AppImage" }, binary),
    // The `.exe` the user ran, which the portable's launcher names
    // (`PORTABLE_EXECUTABLE_FILE`), not the copy it unpacked to run.
    portable: appExecutableOf({ kind: "portable", file: "D:\\Arroxy.exe" }, binary),
    // The launcher beside the binary, which drops Chromium's sandbox where
    // the system refuses it.
    tarball: appExecutableOf({ kind: "tarball", file: "/opt/Arroxy/arroxy-app" }, binary),
    installer: appExecutableOf({ kind: "installer", winget: false }, binary),
  }).toEqual({
    // The command the launcher runs, which starts the app through zypak.
    flatpak: "/app/bin/arroxy.sh",
    appimage: "/home/jo/Arroxy.AppImage",
    portable: "D:\\Arroxy.exe",
    tarball: "/opt/Arroxy/arroxy-app",
    installer: binary,
  });
});

// The order semantic versioning 2.0.0 gives (its item 11's example, then
// numbers before prereleases): a daemon is stale only when its app version
// is older than the client's.
it("orders app versions as semantic versioning does", () => {
  const order = [
    "0.0.0-next",
    "0.0.0",
    "1.0.0-alpha",
    "1.0.0-alpha.1",
    "1.0.0-alpha.beta",
    "1.0.0-beta",
    "1.0.0-beta.2",
    "1.0.0-beta.11",
    "1.0.0-rc.1",
    "1.0.0",
    "1.0.1",
    "1.2.0",
    "1.10.0",
    "2.0.0+build.5",
    "2.0.1",
  ];
  for (const [i, a] of order.entries())
    for (const [j, b] of order.entries()) expect([a, b, older(a, b)]).toEqual([a, b, i < j]);
});

it("a failed start offers Restart unless a newer app's core holds the folder, and Force stop for a core that doesn't answer", () => {
  const refused = (code: string, more: { older?: string; appVersion?: string } = {}) =>
    new ConnectError({
      code: "refused",
      message: code,
      refused: { code, message: code, ...(more.older === undefined ? {} : { older: more.older }) },
      ...(more.appVersion === undefined ? {} : { appVersion: more.appVersion }),
    });
  const offered = (e: ConnectError) => offersFor(e, "1.2.0");
  expect({
    startEnded: offered(new ConnectError({ code: "not_started", message: "ended" })),
    sameAppFailed: offered(refused("not_ready", { appVersion: "1.2.0" })),
    olderAppFailed: offered(refused("not_ready", { appVersion: "1.1.9" })),
    newerAppFailed: offered(refused("not_ready", { appVersion: "1.3.0" })),
    newerContract: offered(refused("contract_mismatch", { older: "client" })),
    olderContract: offered(refused("contract_mismatch", { older: "daemon" })),
    hung: offered(new ConnectError({ code: "not_answering", message: "hung" })),
    unreachable: offered(new ConnectError({ code: "unreachable", message: "gone" })),
  }).toEqual({
    startEnded: "restart",
    sameAppFailed: "restart",
    olderAppFailed: "restart",
    newerAppFailed: "newer",
    newerContract: "newer",
    olderContract: "none",
    hung: "hung",
    unreachable: "none",
  });
});

// A daemon whose connections answer the handshake with `states`, one per
// connection in turn, the last for every later one; a session is refused
// `not_ready` unless its hello said ready, as the daemon refuses it.  A state
// `a>b` says hello as `a` and refuses the session as `b`, as a daemon whose
// boot failed between the two does.  `onHello` is told of each hello it
// answered.
const scriptedDaemon = async (states: ReadonlyArray<string>, onHello?: () => void) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-client-"));
  const endpoint =
    process.platform === "win32" ? `\\\\.\\pipe\\${path.basename(dir)}` : path.join(dir, "d.sock");
  const token = randomToken();
  const sessions: Array<string> = [];
  let n = 0;
  const server = net.createServer((socket) => {
    const [state, sessionState = state] = states[Math.min(n++, states.length - 1)]!.split(">") as [
      string,
      string?,
    ];
    socket.on("error", () => {});
    let buffer = "";
    socket.on("data", async (b) => {
      buffer += b.toString("utf8");
      let i: number;
      while ((i = buffer.indexOf("\n")) >= 0) {
        const f = JSON.parse(buffer.slice(0, i)) as Frame;
        buffer = buffer.slice(i + 1);
        if (f._tag === "challenge") {
          const nonce = randomToken();
          const mac = await proofMac(token, "daemon", String(f["nonce"]), nonce);
          socket.write(encodeFrame({ _tag: "proof", kind: "token_hmac", nonce, mac }));
        }
        if (f._tag === "hello") {
          socket.write(
            encodeFrame({
              _tag: "hello",
              versions: { app: "0.0.0", contract: CONTRACT_VERSION },
              capabilities: [],
              daemon: { startId: "s", pid: 1, startedAt: "2026-01-01T00:00:00Z" },
              state: {
                code: state,
                message: state,
                // A failed boot names its failure, as a daemon with a damaged database does.
                ...(state === "failed"
                  ? {
                      params: {
                        reason: {
                          code: "database_corrupt",
                          params: { path: "/data/arroxy.db" },
                          message: "The database is damaged",
                        },
                      },
                    }
                  : {}),
              },
            }),
          );
          onHello?.();
        }
        if (f._tag === "session") {
          sessions.push(sessionState);
          socket.write(
            encodeFrame(
              sessionState === "ready"
                ? { _tag: "session", device: "d" }
                : {
                    _tag: "refused",
                    code: "not_ready",
                    message: "Not ready",
                    params: { state: sessionState },
                  },
            ),
          );
        }
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(endpoint, resolve));
  fs.writeFileSync(
    path.join(dir, "discovery.json"),
    JSON.stringify({
      format: 1,
      endpoint,
      pid: process.pid,
      pidStartedAt: String(Math.floor(performance.timeOrigin)),
      startId: "s",
      token,
    }),
  );
  cleanups.push(() => {
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, sessions };
};

it("waits for a daemon that is starting or migrating, and a failed boot's refusal names its failure and the daemon's app version", async () => {
  const waited = await scriptedDaemon(["starting", "starting", "migrating", "ready"]);
  const told: Array<string> = [];
  const opened = await Effect.runPromise(
    Effect.scoped(
      Effect.map(
        connect(waited.dir, "test", (h) => told.push(h.state.code)),
        (s) => s.hello.state.code,
      ),
    ),
  );
  expect({ opened, told, sessions: waited.sessions }).toEqual({
    opened: "ready",
    told: ["starting", "migrating"],
    sessions: ["starting", "ready"],
  });

  const failed = await scriptedDaemon(["failed"]);
  const exit = await Effect.runPromiseExit(
    Effect.scoped(connect(failed.dir, "test", (h) => told.push(h.state.code))),
  );
  expect(exit).toEqual(
    Exit.fail(
      expect.objectContaining({
        code: "refused",
        refused: expect.objectContaining({ code: "not_ready" }),
        failure: {
          code: "database_corrupt",
          params: { path: "/data/arroxy.db" },
          message: "The database is damaged",
        },
        appVersion: "0.0.0",
      }),
    ),
  );
  expect(failed.sessions).toEqual(["failed"]);

  const failedMeanwhile = await scriptedDaemon(["starting>failed", "failed"]);
  const meanwhile = await Effect.runPromiseExit(
    Effect.scoped(connect(failedMeanwhile.dir, "test")),
  );
  expect(meanwhile).toEqual(exit);
});

// A data folder of the test's own.
const dataFolder = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-client-"));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// The lock of the data folder `data`, held as a daemon holds it until the
// answer is called.
const holdLock = (data: string) => {
  const db = new DatabaseSync(path.join(data, "lock.db"));
  db.exec("BEGIN EXCLUSIVE");
  let held = true;
  const release = () => {
    if (held) db.close();
    held = false;
  };
  cleanups.unshift(release);
  return release;
};
// Points the data folder `data` at the daemon of the folder `daemon`, by its
// discovery file, as that daemon's start writes it.
const discovers = (data: string, daemon: string) =>
  fs.copyFileSync(path.join(daemon, "discovery.json"), path.join(data, "discovery.json"));

// Bug: a drain closed its listeners at once, so a launch during one
// read the folder as held by a daemon that didn't answer; a drain says
// `stopping` for as long as it runs, which `ensure` must wait out.
it("waits out a daemon that is draining, whether its first look finds it or its start does, and starts one once the drain lets go of the folder", async () => {
  const ready = await scriptedDaemon(["ready"]);
  // What each start of the test's own found: whether the folder was held.
  const found: Array<boolean | undefined> = [];
  const starting =
    (first: (data: string) => "own" | "other"): Start =>
    (data) =>
      Effect.sync(() => {
        found.push(lockHeld(data));
        if (found.length === 1) return first(data);
        discovers(data, ready.dir);
        return "own";
      });
  const ensured = async (data: string, start: Start) => {
    found.length = 0;
    const r = await Effect.runPromise(ensure(data, "test", start));
    return { state: r.hello.state.code, started: r.started, replaced: r.replaced, found };
  };

  // Draining when the client first looks: its start comes once the folder is free.
  const atLook = dataFolder();
  let releaseAtLook = () => {};
  // A drain that ends once the client has seen it.
  const drainingAtLook = await scriptedDaemon(["stopping"], () => releaseAtLook());
  releaseAtLook = holdLock(atLook);
  discovers(atLook, drainingAtLook.dir);
  expect(
    await ensured(
      atLook,
      starting((data) => {
        discovers(data, ready.dir);
        return "own";
      }),
    ),
  ).toEqual({ state: "ready", started: true, replaced: false, found: [false] });

  // A drain that began after that look: the start finds the folder held by it.
  const atStart = dataFolder();
  let releaseAtStart = () => {};
  const drainingAtStart = await scriptedDaemon(["stopping"], () => releaseAtStart());
  expect(
    await ensured(
      atStart,
      starting((data) => {
        releaseAtStart = holdLock(data);
        discovers(data, drainingAtStart.dir);
        return "other";
      }),
    ),
  ).toEqual({ state: "ready", started: true, replaced: false, found: [false, false] });

  // A drain the start found holding the folder, which ended before the proof.
  const ended = dataFolder();
  expect(
    await ensured(
      ended,
      starting(() => "other"),
    ),
  ).toEqual({ state: "ready", started: true, replaced: false, found: [false, false] });
});

it("with startIfNone false starts no daemon: none running fails as the hello did, and a drain is answered as it is, neither waited out nor followed by a start", async () => {
  let starts = 0;
  const start: Start = () => Effect.sync(() => (starts++, "own" as const));
  const none = await Effect.runPromiseExit(
    ensure(dataFolder(), "test", start, { startIfNone: false }),
  );

  // Its lock is never released: waiting it out would hang.
  const drained = dataFolder();
  holdLock(drained);
  discovers(drained, (await scriptedDaemon(["stopping"])).dir);
  const draining = await Effect.runPromise(ensure(drained, "test", start, { startIfNone: false }));

  expect(none).toEqual(Exit.fail(expect.objectContaining({ code: "none_running" })));
  expect({ state: draining.hello.state.code, started: draining.started, starts }).toEqual({
    state: "stopping",
    started: false,
    starts: 0,
  });
});

// A daemon takes the lock before it listens and writes its discovery file
// (ARCHITECTURE.md, Daemon, "Startup state"), so for a while the folder is
// held and nothing answers.
it("with startIfNone false waits for a daemon that holds the folder but doesn't answer yet, as for a start's, says none running once that holder is gone, and not_answering if it never answers", async () => {
  let starts = 0;
  const start: Start = () => Effect.sync(() => (starts++, "own" as const));
  const ready = await scriptedDaemon(["ready"]);
  const looking = (data: string) =>
    Effect.runPromiseExit(ensure(data, "test", start, { startIfNone: false }));
  try {
    // The daemon listens as the wait begins, which reads the lock a second time.
    const coming = dataFolder();
    let reads = 0;
    lockRead.read = (data) => {
      if (++reads === 2) discovers(data, ready.dir);
      return true;
    };
    const arrived = await looking(coming);

    // A holder that lets go without ever answering was no start.
    const failed = dataFolder();
    let held = true;
    lockRead.read = () => (held ? ((held = false), true) : false);
    const left = await looking(failed);

    // A holder that never answers is hung, as for a start's, once a start's time has passed.
    lockRead.read = () => true;
    const hung = await Effect.runPromiseExit(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(
          ensure(dataFolder(), "test", start, { startIfNone: false }),
          { startImmediately: true },
        );
        yield* TestClock.adjust("2 minutes");
        return yield* Fiber.join(fiber);
      }).pipe(Effect.provide(TestClock.layer())),
    );

    expect([arrived, left, hung, starts]).toEqual([
      Exit.succeed(
        expect.objectContaining({
          hello: expect.objectContaining({ state: expect.objectContaining({ code: "ready" }) }),
          started: false,
        }),
      ),
      Exit.fail(expect.objectContaining({ code: "none_running" })),
      Exit.fail(expect.objectContaining({ code: "not_answering" })),
      0,
    ]);
  } finally {
    lockRead.read = undefined;
  }
});

it("without a start, which a client that can't open the app has, ensure only reports: it waits for a start in progress, told once, and replaces nothing", async () => {
  const ready = await scriptedDaemon(["ready"]);
  try {
    const coming = dataFolder();
    let reads = 0;
    lockRead.read = (data) => {
      if (++reads === 2) discovers(data, ready.dir);
      return true;
    };
    let told = 0;
    const arrived = await Effect.runPromise(
      ensure(coming, "test", undefined, { onStarting: () => told++ }),
    );
    expect({ state: arrived.hello.state.code, started: arrived.started, told }).toEqual({
      state: "ready",
      started: false,
      told: 1,
    });
    lockRead.read = undefined;

    // Not even an older daemon is stopped.
    const stale = dataFolder();
    discovers(stale, ready.dir);
    const kept = await Effect.runPromise(ensure(stale, "test", undefined, { version: "9.9.9" }));
    expect({ state: kept.hello.state.code, replaced: kept.replaced }).toEqual({
      state: "ready",
      replaced: false,
    });
    expect(ready.sessions).toEqual([]);

    // None running is none, whatever the start.
    const none = await Effect.runPromiseExit(ensure(dataFolder(), "test", undefined));
    expect(none).toEqual(Exit.fail(expect.objectContaining({ code: "none_running" })));
  } finally {
    lockRead.read = undefined;
  }
});

it("a stop of the daemon its own start ran, which another client sent before it proved that daemon, stands: no other daemon is started", async () => {
  const own = dataFolder();
  const stopped = await scriptedDaemon(["stopping"]);
  let starts = 0;
  const r = await Effect.runPromise(
    ensure(own, "test", (data) =>
      Effect.sync(() => {
        starts++;
        discovers(data, stopped.dir);
        return "own" as const;
      }),
    ),
  );
  expect({ state: r.hello.state.code, started: r.started, starts }).toEqual({
    state: "stopping",
    started: true,
    starts: 1,
  });
});

// A discovery file in the data folder `data` naming start `startId` at
// `endpoint`, by default one nobody listens at, as a daemon that no longer
// answers leaves it.  Hand-written, as the daemon writes it
// (`writeDiscovery`).
const leftBehind = (
  data: string,
  startId: string,
  endpoint = process.platform === "win32"
    ? `\\\\.\\pipe\\${path.basename(data)}-gone`
    : path.join(data, "gone.sock"),
) =>
  fs.writeFileSync(
    path.join(data, "discovery.json"),
    JSON.stringify({
      format: 1,
      endpoint,
      pid: process.pid,
      pidStartedAt: String(Math.floor(performance.timeOrigin)),
      startId,
      token: "t",
    }),
  );

// ARCHITECTURE.md, Daemon: only a daemon's clean stop removes its discovery
// file, a crash leaves it naming its start, and each start writes its own.
it("a daemon that no longer answers reads as stopped once its discovery file no longer names its start, crashed once the lock is free and the file still names it, and, while the lock or the file can't be read, as neither until it can, or unknown once the OS has had its time to free the folder", async () => {
  const clean = dataFolder();
  const crashed = dataFolder();
  leftBehind(crashed, "s");
  const replaced = dataFolder();
  holdLock(replaced);
  leftBehind(replaced, "t");
  const now = await Promise.all(
    [clean, crashed, replaced].map((dir) => Effect.runPromise(ended(dir, "s"))),
  );
  expect(now).toEqual(["stopped", "crashed", "stopped"]);

  // A file the app can't read: one half written, and a folder in its
  // place, which fails the read itself, as a file another program holds
  // open does on Windows.  A lock that isn't a database can't be read
  // either, as one a scan holds for a moment.
  const fileLater = dataFolder();
  fs.writeFileSync(path.join(fileLater, "discovery.json"), '{"format": 1, "endpoint"');
  const fileNever = dataFolder();
  fs.mkdirSync(path.join(fileNever, "discovery.json"));
  const unreadLock = (dir: string) => {
    leftBehind(dir, "s");
    fs.writeFileSync(path.join(dir, "lock.db"), "not a database");
  };
  const lockLater = dataFolder();
  unreadLock(lockLater);
  const lockNever = dataFolder();
  unreadLock(lockNever);
  const later = await Effect.runPromise(
    Effect.gen(function* () {
      const looks = [fileLater, fileNever, lockLater, lockNever].map((dir) => ended(dir, "s"));
      const fibers = yield* Effect.forEach(looks, (look) =>
        Effect.forkChild(look, { startImmediately: true }),
      );
      yield* TestClock.adjust("1 second");
      const before = fibers.map((f) => f.pollUnsafe());
      leftBehind(fileLater, "s");
      fs.rmSync(path.join(lockLater, "lock.db"));
      yield* TestClock.adjust("1 minute");
      return { before, after: yield* Effect.forEach(fibers, Fiber.join) };
    }).pipe(Effect.provide(TestClock.layer())),
  );
  expect(later).toEqual({
    before: [undefined, undefined, undefined, undefined],
    after: ["crashed", "unknown", "crashed", "unknown"],
  });
});

it("a daemon its own start ran that ended without draining before it proved itself, leaving its discovery file, is a failed start that offers Restart, never a stop", async () => {
  const e = await Effect.runPromise(
    Effect.flip(
      ensure(dataFolder(), "test", (data) =>
        Effect.sync(() => {
          leftBehind(data, "s");
          return "own" as const;
        }),
      ),
    ),
  );
  expect({ code: e.code, offers: offersFor(e), stop: endedAfterStart(e) }).toEqual({
    code: "not_started",
    offers: "restart",
    stop: false,
  });
});

// A data folder whose discovery file names start "s" at an endpoint that
// closes each connection as it opens, as a daemon's drain closes its
// sessions, in the data folder `data`; `onClose` runs first, as a drain
// then removes its file.
const closingAt = (data: string, onClose: () => void = () => {}) =>
  servingAt(data, (socket) => {
    onClose();
    socket.destroy();
  });

// A data folder whose discovery file names start "s" at an endpoint where
// `serve` answers each connection, in the data folder `data`.
const servingAt = async (data: string, serve: (socket: net.Socket) => void) => {
  const endpoint =
    process.platform === "win32"
      ? `\\\\.\\pipe\\${path.basename(data)}-serving`
      : path.join(data, "serving.sock");
  const server = net.createServer((socket) => {
    socket.on("error", () => {});
    serve(socket);
  });
  await new Promise<void>((resolve) => server.listen(endpoint, resolve));
  cleanups.push(() => server.close());
  leftBehind(data, "s", endpoint);
  return data;
};

// A stop that lands while a client opens its session closes the
// connection mid-handshake; the client asks how that start's daemon left,
// as it does for an endpoint that doesn't answer.
it("a connection the daemon closes as it opens fails closed naming the start whose discovery file named its endpoint, for a session, a hello and a stop", async () => {
  const data = await closingAt(dataFolder());
  const seen = await Promise.all(
    [Effect.scoped(connect(data, "test")), hello(data, "test"), stop(data, "test")].map((e) =>
      Effect.runPromise(
        Effect.flip(e as Effect.Effect<unknown, ConnectError>).pipe(
          Effect.map((f) => ({ code: f.code, startId: f.startId })),
        ),
      ),
    ),
  );
  expect(seen).toEqual(Array(3).fill({ code: "closed", startId: "s" }));
});

// `closed` means only that the connection ended: a peer that sends a
// handshake frame out of turn is broken, and no wait for how its start
// left mends it, so its failure names no start.
it("an endpoint that answers the challenge with a frame out of turn fails as an unexpected frame, naming no start", async () => {
  const data = await servingAt(dataFolder(), (socket) =>
    socket.once("data", () => socket.write(`${JSON.stringify({ _tag: "stopping" })}\n`)),
  );
  const e = await Effect.runPromise(Effect.flip(hello(data, "test")));
  expect({ code: e.code, startId: e.startId }).toEqual({
    code: "unexpected_frame",
    startId: undefined,
  });
});

it("the app's own start whose daemon a stop drains as the app proves it ends as a stop, never a failed start", async () => {
  const e = await Effect.runPromise(
    Effect.flip(
      ensure(dataFolder(), "test", (data) =>
        Effect.promise(async () => {
          // The drain closes the connection, then removes its file.
          await closingAt(data, () =>
            fs.rmSync(path.join(data, "discovery.json"), { force: true }),
          );
          return "own" as const;
        }),
      ),
    ),
  );
  expect({ code: e.code, stop: endedAfterStart(e) }).toEqual({ code: "not_started", stop: true });
});

// An endpoint that never ends its first line can't make the client
// buffer without limit until the handshake's timeout; it is cut off as the
// daemon cuts off such a client.
// A broken peer, not one that went away: its failure names no start.
it("cuts off an endpoint whose line grows past 64 KiB without ending, failing as an unexpected frame that names no start", async () => {
  const data = await servingAt(dataFolder(), (socket) => socket.write("x".repeat(64 * 1024 + 1)));
  const e = await Effect.runPromise(Effect.flip(hello(data, "test")));
  expect({ code: e.code, startId: e.startId }).toEqual({
    code: "unexpected_frame",
    startId: undefined,
  });
});
