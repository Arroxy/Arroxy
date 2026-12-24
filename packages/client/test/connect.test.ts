// The client's side of the frozen handshake, against a daemon this test
// plays by hand, so it controls how the bytes are cut into chunks.

import * as fs from "node:fs";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { Clock, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import { afterEach, expect, it, vi } from "vitest";
import { encodeFrame, proofMac, randomToken } from "@arroxy/contract/proof";
import { DatabaseSync } from "node:sqlite";
import {
  appExecutableOf,
  ended,
  endedAfterStart,
  ensure,
  offersFor,
  hello,
  loopbackEndpoint,
  type Start,
} from "../src/node/connect.ts";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import { lockHeld } from "@arroxy/os/lock";
import { ConnectError } from "../src/session.ts";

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

// Bug: a start of the app's own that held the folder past its wait, then
// failed before it listened, read as a client's stop, which ended the app
// without a word.
it("a start whose daemon ends unproved fails with that start's own failure where the start knows one, and as a stop where it doesn't", async () => {
  // Hand-written, modeled on the app's start of a daemon whose boot failed (shell daemon.ts).
  const failed = new ConnectError({
    code: "not_started",
    message: "The daemon's start failed: database_corrupt",
    failure: { code: "database_corrupt", params: { path: "arroxy.db" }, message: "damaged" },
  });
  // A start whose daemon took the folder and let go of it unproved, each time.
  const unproved = (): Start => () => Effect.succeed("other");
  const knows = Object.assign(unproved(), { ended: Effect.succeed(failed) });
  const told = Object.assign(unproved(), { ended: Effect.succeed(undefined) });
  const ensured = (start: Start) =>
    Effect.runPromise(Effect.flip(ensure(dataFolder(), "test", start)));
  expect(await ensured(knows)).toBe(failed);
  for (const start of [unproved(), told]) expect(endedAfterStart(await ensured(start))).toBe(true);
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

// Bug: on a slow Windows computer, reading whether the process the discovery
// file names has ended outlasted the whole wait, and the core that began to
// answer during that read was called hung.
it("a daemon that begins to answer while a slow look at its data folder outlasts the wait is proved, not called hung", async () => {
  const ready = await scriptedDaemon(["ready"]);
  const data = dataFolder();
  leftBehind(data, "before");
  let late = 0;
  cleanups.push(() => (lockRead.read = undefined));
  // The look takes a minute, and the daemon answers by its end.
  lockRead.read = () => {
    if (late === 0) discovers(data, ready.dir);
    late = 60_000;
    return true;
  };
  const r = await Effect.runPromise(
    Effect.clockWith((real) =>
      ensure(data, "test", () => Effect.succeed("other")).pipe(
        Effect.provideService(Clock.Clock, {
          currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe() + late,
          currentTimeMillis: Effect.map(real.currentTimeMillis, (at) => at + late),
          currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
          currentTimeNanos: real.currentTimeNanos,
          monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
          monotonicTimeNanos: real.monotonicTimeNanos,
          sleep: (d) => real.sleep(d),
        }),
      ),
    ),
  );
  expect({ state: r.hello.state.code, started: r.started }).toEqual({
    state: "ready",
    started: true,
  });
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
