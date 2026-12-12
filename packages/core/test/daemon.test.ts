// The daemon's start, run in this process (ARCHITECTURE.md, Daemon,
// "The discovery file" and "Startup state").

import * as fs from "node:fs";
import * as http from "node:http";
import * as net from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it, vi } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber } from "effect";
import { TestClock } from "effect/testing";
import * as NodeWS from "@effect/platform-node/NodeWS";
import { DAEMON_EXIT, RENDERER_ORIGIN } from "@arroxy/contract/handshake";
import { type Discovery, discoveryPath, readDiscovery } from "@arroxy/os/discovery";
import { runDaemon } from "../src/daemon.ts";
import { openDatabase } from "../src/db.ts";
import { dataFolderFiles, fileOps } from "../src/files.ts";
import { type Mount, pathOps } from "../src/host.ts";
import { writeDiscovery } from "../src/process.ts";
import { manualTimers } from "./timers.ts";
import { greet } from "./greet.ts";
import { requests } from "../../contract/test/rpc-lines.ts";

// The daemon's own signal handlers, which this process must not keep.
const snapshotSignals = () => {
  const before = new Map(
    (["SIGTERM", "SIGINT"] as const).map((s) => [s, new Set(process.listeners(s))]),
  );
  return () => {
    for (const [s, kept] of before)
      for (const l of process.listeners(s)) if (!kept.has(l)) process.off(s, l);
  };
};

// The lock a daemon takes is this process's until it exits, which keeps
// `lock.db` open: Windows won't delete that file meanwhile.
const removeFolder = (dir: string) => {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {}
};

const folder = Effect.acquireRelease(
  Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-daemon-"))),
  (d) => Effect.sync(() => removeFolder(d)),
);

// Bug: the daemon wrote its discovery file before it listened, so a client
// that read the file then had its connection refused (see docs/adr/0003-frozen-handshake-one-contract-number.md).
it("writes its discovery file only once it listens", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-daemon-"));
  // Whether the file was there when the daemon began to listen; the
  // listen then fails, which ends the start before any database opens.
  const seen: Array<boolean> = [];
  const listen = vi.spyOn(net.Server.prototype, "listen").mockImplementation(function (
    this: net.Server,
  ) {
    seen.push(fs.existsSync(discoveryPath(data)));
    process.nextTick(() =>
      this.emit("error", Object.assign(new Error("in use"), { code: "EADDRINUSE" })),
    );
    return this;
  });
  const restoreSignals = snapshotSignals();
  try {
    expect(await Effect.runPromise(runDaemon(data))).toBe(DAEMON_EXIT.bootFailed);
  } finally {
    listen.mockRestore();
    restoreSignals();
    removeFolder(data);
  }
  expect(seen).toEqual([false]);
});

// A client reads the discovery file at any moment, so it must find the
// previous start's file or this one's, whole, never a half-written one; and
// a write that fails leaves no other copy of the start's token behind.
it("a discovery file is replaced whole: a failed write keeps the old one, and no copy of the token stays", async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-daemon-"));
  const start = (n: number): Discovery => ({
    format: 1,
    endpoint: `/tmp/arroxy-test/${n}.sock`,
    pid: process.pid,
    pidStartedAt: "1794400000000",
    startId: `start${n}`,
    token: `token${n}`,
  });
  const leftovers = () => fs.readdirSync(data).filter((f) => f !== "discovery.json");
  try {
    await Effect.runPromise(writeDiscovery(data, start(1)));
    expect(readDiscovery(data)).toEqual(start(1));
    expect(leftovers()).toEqual([]);

    // Writing the new start's file fails (here, its name is taken by a
    // folder): the old file stays as it was.
    const blocker = `${discoveryPath(data)}.${process.pid}`;
    fs.mkdirSync(blocker);
    const failed = await Effect.runPromiseExit(writeDiscovery(data, start(2)));
    fs.rmdirSync(blocker);
    expect(failed._tag).toBe("Failure");
    expect(readDiscovery(data)).toEqual(start(1));

    // Putting it in place fails: the copy holding the new token goes.
    const failRename = vi
      .spyOn(fileOps, "rename")
      .mockRejectedValue(Object.assign(new Error("EXDEV: cross-device link"), { code: "EXDEV" }));
    const refused = await Effect.runPromiseExit(writeDiscovery(data, start(3)));
    failRename.mockRestore();
    expect(refused._tag).toBe("Failure");
    expect(readDiscovery(data)).toEqual(start(1));
    expect(leftovers()).toEqual([]);
  } finally {
    removeFolder(data);
  }
});

type Line = { readonly event: string; readonly [k: string]: unknown };

// A daemon run in this process on the test's clock, with its lifecycle
// lines read as it writes them: `next` answers the first line with that
// event after the last one it answered.
const inProcess = (
  data: string,
  mounts?: ReadonlyArray<Mount>,
  appUpdate?: string,
  script?: string,
) =>
  Effect.gen(function* () {
    const lines: Array<Line> = [];
    let read = 0;
    const waiting = new Set<() => boolean>();
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const write = process.stdout.write.bind(process.stdout);
        const spy = vi.spyOn(process.stdout, "write").mockImplementation((chunk, ...rest) => {
          const text = String(chunk);
          if (!text.startsWith('{"event"')) return write(chunk, ...(rest as []));
          for (const l of text.split("\n")) if (l !== "") lines.push(JSON.parse(l) as Line);
          for (const w of waiting) if (w()) waiting.delete(w);
          return true;
        });
        return { spy, restoreSignals: snapshotSignals() };
      }),
      ({ spy, restoreSignals }) =>
        Effect.sync(() => {
          spy.mockRestore();
          restoreSignals();
        }),
    );
    const fiber = yield* Effect.forkScoped(
      runDaemon(data, undefined, {
        // What it finds never depends on this computer's tools.
        toolSearch: false,
        ...(mounts === undefined ? {} : { mounts: Effect.succeed(mounts) }),
        // An install's file, as Windows' installer ships it.
        ...(appUpdate === undefined
          ? {}
          : { appUpdate, install: { kind: "installer", winget: false } }),
        ...(script === undefined ? {} : { script }),
      }),
    );
    const next = (event: string) =>
      Effect.callback<Line>((resume) => {
        const look = () => {
          const i = lines.findIndex((l, j) => j >= read && l.event === event);
          if (i < 0) return false;
          read = i + 1;
          resume(Effect.succeed(lines[i]!));
          return true;
        };
        if (!look()) waiting.add(look);
      });
    return { fiber, next, lines };
  });

// A client of the daemon the data folder's discovery file names, once it
// has said hello.
const greetIn = (data: string) =>
  Effect.acquireRelease(
    Effect.promise(() => {
      const d = readDiscovery(data)!;
      return greet(d.endpoint, d.token);
    }),
    (c) => Effect.sync(() => c.socket.destroy()),
  );

// The core's database in `data`, its write lock held by another program
// until the test ends, as a program that opened it to change it holds it.
const heldDatabase = (data: string) =>
  Effect.gen(function* () {
    yield* Effect.scoped(openDatabase(data, 1, () => Effect.void));
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const db = new DatabaseSync(path.join(data, "arroxy.db"));
        db.exec("BEGIN IMMEDIATE");
        return db;
      }),
      (db) => Effect.sync(() => db.close()),
    );
  });

// Bug: node:sqlite waits for a database another program holds without
// letting go of the thread, so for 5 s the daemon answered no one, `stop`
// included.
it.effect("answers while another program holds its database, then fails saying why", () =>
  Effect.gen(function* () {
    const data = yield* folder;
    yield* heldDatabase(data);
    const daemon = yield* inProcess(data);
    yield* daemon.next("listening");
    const waiting = yield* greetIn(data);
    expect(waiting.hello).toMatchObject({ _tag: "hello", state: { code: "starting" } });
    yield* TestClock.adjust("1 minute");
    const why = {
      reason: { code: "database_in_use", params: { path: path.join(data, "arroxy.db") } },
    };
    expect(yield* daemon.next("failed")).toMatchObject(why);
    const failed = yield* greetIn(data);
    expect(failed.hello).toMatchObject({ state: { code: "failed", params: why } });
    failed.send({ _tag: "stop" });
    expect(yield* Fiber.join(daemon.fiber)).toBe(0);
  }),
);

it.effect(
  "a client watching the queue is told while another program holds the database past 5 s, and told again once it lets go",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      const daemon = yield* inProcess(data);
      yield* daemon.next("ready");
      const c = yield* greetIn(data);
      c.send({ _tag: "session" });
      expect(yield* Effect.promise(c.next)).toMatchObject({ _tag: "session" });
      c.socket.write(`${requests[2]}\n`);
      type Record = {
        readonly notices: ReadonlyArray<unknown>;
        readonly needsYou: number;
      };
      // The record of the next chunk of the watch, acked.
      const nextRecord = Effect.gen(function* () {
        for (;;) {
          const m = (yield* Effect.promise(c.next)) as {
            _tag: string;
            requestId?: number;
            values?: ReadonlyArray<{ _tag: string; record?: Record }>;
          };
          if (m._tag !== "Chunk" || m.requestId !== 2) continue;
          c.socket.write(`${requests[3]}\n`);
          const record = m.values!.findLast((v) => v._tag === "record")?.record;
          if (record === undefined) continue;
          return record;
        }
      });
      const first = yield* nextRecord;
      expect(first.notices).toEqual([]);
      // Another program takes the write lock, and the core's next write waits.
      const other = new DatabaseSync(path.join(data, "arroxy.db"));
      yield* Effect.addFinalizer(() => Effect.sync(() => other.close()));
      other.exec("BEGIN IMMEDIATE");
      c.socket.write(
        `${JSON.stringify({
          _tag: "Request",
          id: 1,
          tag: "call",
          payload: {
            method: "edit",
            payload: {
              batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" }, revision: "0" }],
            },
          },
          traceId: "00000000000000000000000000000000",
          spanId: "0000000000000000",
          sampled: true,
          headers: [],
        })}\n`,
      );
      // The request reaches the core some turns of the event loop from now, and
      // its wait counts from then: the clock moves one retry at a time, a turn
      // apart, until a record of the core says the database is held.  Sent
      // while the other program still holds the database.
      const noticed = Effect.gen(function* () {
        for (;;) {
          const record = yield* nextRecord;
          if (record.notices.length > 0) return record;
        }
      });
      const held = yield* Effect.raceFirst(
        noticed,
        Effect.forever(
          Effect.andThen(
            Effect.promise(() => new Promise<void>((turn) => setImmediate(turn))),
            TestClock.adjust("100 millis"),
          ),
        ),
      );
      expect(held.notices).toMatchObject([{ code: "database_held", cause: "data", actions: [] }]);
      expect(held.notices[0]).not.toHaveProperty("params");
      expect(held.notices).toHaveLength(1);
      expect(held.notices[0]).not.toHaveProperty("needsPerson", true);
      expect(held.needsYou).toBe(first.needsYou);
      other.exec("ROLLBACK");
      yield* TestClock.adjust("100 millis");
      expect((yield* nextRecord).notices).toEqual([]);
    }),
);

// Bug: a Windows portable's app was killed, its launcher deleted the app
// the daemon runs from, and the next start adopted the daemon, which then
// ran on without its files.
it.effect("a daemon whose own files are gone tells the next client it is stopping, and stops", () =>
  Effect.gen(function* () {
    const data = yield* folder;
    const app = yield* folder;
    const script = path.join(app, "core.js");
    fs.writeFileSync(script, "");
    const daemon = yield* inProcess(data, undefined, undefined, script);
    yield* daemon.next("ready");
    expect((yield* greetIn(data)).hello).toMatchObject({ state: { code: "ready" } });
    fs.rmSync(script);
    expect((yield* greetIn(data)).hello).toMatchObject({ state: { code: "stopping" } });
    expect(yield* Fiber.join(daemon.fiber)).toBe(0);
  }),
);

// A file it can't read is no proof it is gone: a daemon whose drive
// refuses a look keeps running.  A name longer than any filesystem takes
// fails every look, root's included, as CI's Linux runs.
describe.skipIf(process.platform === "win32")("off Windows", () => {
  it.effect("a daemon that can't look at its own files keeps answering ready", () =>
    Effect.gen(function* () {
      const data = yield* folder;
      const app = yield* folder;
      const script = path.join(app, "x".repeat(300), "core.js");
      const daemon = yield* inProcess(data, undefined, undefined, script);
      yield* daemon.next("ready");
      const c = yield* greetIn(data);
      expect(c.hello).toMatchObject({ state: { code: "ready" } });
      c.send({ _tag: "stop" });
      expect(yield* Fiber.join(daemon.fiber)).toBe(0);
    }),
  );
});

// A client that can't open a session, as while a start waits, still
// learns how this install updates: an installer's, with its app-update.yml,
// from the app.
it.effect("answers `update` with how its install updates before its start ends", () =>
  Effect.gen(function* () {
    const data = yield* folder;
    yield* heldDatabase(data);
    // Hand-written, modeled on electron-builder's, with a feed Host doesn't read.
    const file = path.join(data, "app-update.yml");
    fs.writeFileSync(file, "provider: s3\nbucket: b\n");
    const daemon = yield* inProcess(data, undefined, file);
    yield* daemon.next("listening");
    const c = yield* greetIn(data);
    expect(c.hello).toMatchObject({ state: { code: "starting" } });
    c.send({ _tag: "update" });
    expect(yield* Effect.promise(c.next)).toMatchObject({
      _tag: "update",
      code: "from_app",
      done: true,
    });
    c.send({ _tag: "stop" });
    expect(yield* Fiber.join(daemon.fiber)).toBe(0);
  }),
);

// The core downloads the app's update, so it looks at the install's
// feed even in a build that ships no tools list, as today's packages do.
it.effect("looks at its install's update feed when its build ships no tools", () =>
  Effect.gen(function* () {
    const data = yield* folder;
    const asked = yield* Deferred.make<string>();
    const feed = http.createServer((req, res) => {
      Deferred.doneUnsafe(asked, Exit.succeed(req.url ?? ""));
      res.writeHead(404).end();
    });
    yield* Effect.acquireRelease(
      Effect.promise(() => new Promise<void>((r) => feed.listen(0, "127.0.0.1", r))),
      () => Effect.sync(() => feed.close()),
    );
    // Hand-written, modeled on electron-builder's generic feed.
    const file = path.join(data, "app-update.yml");
    fs.writeFileSync(
      file,
      `provider: generic\nurl: http://127.0.0.1:${(feed.address() as net.AddressInfo).port}/feed\n`,
    );
    const daemon = yield* inProcess(data, undefined, file);
    yield* daemon.next("ready");
    expect(yield* Deferred.await(asked)).toMatch(/^\/feed\/latest(-mac|-linux)?\.yml$/);
    const c = yield* greetIn(data);
    c.send({ _tag: "stop" });
    expect(yield* Fiber.join(daemon.fiber)).toBe(0);
  }),
);

// ARCHITECTURE.md, Security: only the renderer's own page, reaching a
// loopback name, opens the loopback WebSocket, never another site's page
// nor one that rebound its own name to 127.0.0.1.
it.effect("opens its loopback WebSocket only to the renderer's origin at a loopback host", () =>
  Effect.gen(function* () {
    const data = yield* folder;
    yield* heldDatabase(data);
    const daemon = yield* inProcess(data);
    const { loopback } = yield* daemon.next("listening");
    // No origin: a client that isn't a page, such as a local program.
    const opens = (origin: string | undefined, host: string) =>
      Effect.callback<boolean>((resume) => {
        const ws = new NodeWS.WebSocket(`ws://127.0.0.1:${String(loopback)}`, {
          ...(origin === undefined ? {} : { origin }),
          headers: { host },
        });
        ws.once("open", () => {
          ws.close();
          resume(Effect.succeed(true));
        });
        ws.once("error", () => resume(Effect.succeed(false)));
      });
    const port = String(loopback);
    expect(yield* opens(RENDERER_ORIGIN, `127.0.0.1:${port}`)).toBe(true);
    expect(yield* opens(RENDERER_ORIGIN, `localhost:${port}`)).toBe(true);
    expect(yield* opens("https://example.com", `127.0.0.1:${port}`)).toBe(false);
    expect(yield* opens(undefined, `127.0.0.1:${port}`)).toBe(false);
    expect(yield* opens(RENDERER_ORIGIN, `rebound.example:${port}`)).toBe(false);
    const c = yield* greetIn(data);
    c.send({ _tag: "stop" });
    expect(yield* Fiber.join(daemon.fiber)).toBe(0);
  }),
);

it.effect("a stop during its start drains it, leaving nothing behind", () =>
  Effect.gen(function* () {
    const data = yield* folder;
    yield* heldDatabase(data);
    const daemon = yield* inProcess(data);
    const { endpoint } = yield* daemon.next("listening");
    const c = yield* greetIn(data);
    c.send({ _tag: "stop" });
    expect(yield* Effect.promise(c.next)).toEqual({ _tag: "stopping" });
    expect(yield* Fiber.join(daemon.fiber)).toBe(0);
    expect(daemon.lines.map((l) => l.event)).toEqual(["listening", "stopping", "stopped"]);
    expect(fs.existsSync(discoveryPath(data))).toBe(false);
    if (process.platform !== "win32") expect(fs.existsSync(String(endpoint))).toBe(false);
  }),
);

// Bug: the drain closed its listeners as it began, so for the rest of it a
// client found the data folder held by a daemon that didn't answer, and
// read it as hung.
it.effect(
  "answers every hello `stopping` with its start's id for the whole drain, opening no session, and lets go once the drain ends",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      // A drain held open for as long as the test likes: by a start whose
      // first database build ends only when the test says, and can't be
      // cut short, since the drain waits for the start it stops.
      const reached = yield* Deferred.make<void>();
      const answer = yield* Deferred.make<void>();
      const rename = dataFolderFiles.rename;
      const held = vi
        .spyOn(dataFolderFiles, "rename")
        .mockImplementation((from, dest) =>
          from.endsWith(".building")
            ? Effect.uninterruptible(
                Effect.andThen(
                  Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(answer)),
                  rename(from, dest),
                ),
              )
            : rename(from, dest),
        );
      yield* Effect.addFinalizer(() =>
        Effect.andThen(
          Deferred.succeed(answer, undefined),
          Effect.sync(() => held.mockRestore()),
        ),
      );
      const daemon = yield* inProcess(data);
      const { startId } = yield* daemon.next("listening");
      yield* Deferred.await(reached);
      const c = yield* greetIn(data);
      c.send({ _tag: "stop" });
      expect(yield* Effect.promise(c.next)).toEqual({ _tag: "stopping" });
      yield* daemon.next("stopping");
      const draining = yield* greetIn(data);
      expect(draining.hello).toMatchObject({ daemon: { startId }, state: { code: "stopping" } });
      draining.send({ _tag: "session" });
      expect(yield* Effect.promise(draining.next)).toMatchObject({
        _tag: "refused",
        code: "not_ready",
        params: { state: "stopping" },
      });
      yield* Deferred.succeed(answer, undefined);
      expect(yield* Fiber.join(daemon.fiber)).toBe(0);
      expect(readDiscovery(data)).toBeUndefined();
    }),
);

// Bug: a window whose core stopped cleanly said it stopped unexpectedly,
// since its session closed with no word of why.
it.effect(
  "a stop sends each open watch of the queue its record saying stopping and ends it, waiting no longer than a second for a client that never acks",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      const daemon = yield* inProcess(data);
      yield* daemon.next("ready");
      // A session with a watch of the queue (the contract's pinned
      // request), which reads up to the watch's first message.
      const watching = Effect.gen(function* () {
        const c = yield* greetIn(data);
        c.send({ _tag: "session" });
        expect(yield* Effect.promise(c.next)).toMatchObject({ _tag: "session" });
        c.socket.write(`${requests[2]}\n`);
        expect(yield* Effect.promise(c.next)).toMatchObject({ _tag: "Chunk" });
        return c;
      });
      const acking = yield* watching;
      // A second session that never acks its first message.
      yield* watching;
      acking.socket.write(`${requests[3]}\n`);
      (yield* greetIn(data)).send({ _tag: "stop" });
      // What the acking client reads from then on, acking each message.
      const states: Array<unknown> = [];
      for (;;) {
        const m = (yield* Effect.promise(acking.next)) as {
          _tag: string;
          values?: ReadonlyArray<{ record?: { daemon?: { state?: unknown } } }>;
        };
        if (m._tag !== "Chunk") {
          expect(m).toMatchObject({ _tag: "Exit", exit: { _tag: "Success" } });
          break;
        }
        for (const v of m.values ?? []) states.push(v.record?.daemon?.state);
        acking.socket.write(`${requests[3]}\n`);
      }
      expect(states.at(-1)).toBe("stopping");
      // The client that never acks holds the stop a second at most.
      yield* TestClock.adjust("1 second");
      expect(yield* Fiber.join(daemon.fiber)).toBe(0);
    }),
);

// The table is shaped as macOS lists a share; on Windows a share is a UNC
// path, which a mapped drive's resolves to (host.test.ts, mountAt).
describe.skipIf(process.platform === "win32")("with a mount table", () => {
  it.effect(
    "fails before it takes the lock with a data folder on a network share, through links too",
    () =>
      Effect.gen(function* () {
        // Reached through a link, as a home folder may be.
        const top = yield* folder;
        const share = path.join(fs.realpathSync(top), "nas");
        fs.mkdirSync(share);
        fs.symlinkSync(share, path.join(top, "home"));
        const data = path.join(top, "home", "arroxy");
        // Hand-written, shaped as macOS's mount table lists an SMB share.
        const daemon = yield* inProcess(data, [
          { point: share, type: "smbfs", source: "//nas/home" },
        ]);
        expect(yield* Fiber.join(daemon.fiber)).toBe(DAEMON_EXIT.bootFailed);
        expect(yield* daemon.next("failed")).toMatchObject({
          reason: { code: "network_filesystem", params: { path: data } },
        });
        expect(fs.existsSync(path.join(data, "lock.db"))).toBe(false);
      }),
  );

  // Bug: the start made the data folder, then resolved its links with no
  // limit, so a share that gave no answer hung it.
  it.effect(
    "fails a data folder on a share that gives no answer, waiting no longer than the no-answer limit and making nothing",
    () =>
      Effect.gen(function* () {
        const share = path.join(fs.realpathSync(yield* folder), "nas");
        const data = path.join(share, "arroxy");
        const timers = manualTimers();
        const call = pathOps.call;
        pathOps.call = () => new Promise(() => {});
        yield* Effect.gen(function* () {
          // Hand-written, shaped as macOS's mount table lists an SMB share.
          const daemon = yield* inProcess(data, [
            { point: share, type: "smbfs", source: "//nas/home" },
          ]);
          yield* timers.armed(1);
          timers.fireAll();
          expect(yield* Fiber.join(daemon.fiber)).toBe(DAEMON_EXIT.bootFailed);
          expect(yield* daemon.next("failed")).toMatchObject({
            reason: { code: "network_filesystem", params: { path: data } },
          });
          expect(fs.existsSync(data)).toBe(false);
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              pathOps.call = call;
              timers.restore();
            }),
          ),
        );
      }),
  );
});
