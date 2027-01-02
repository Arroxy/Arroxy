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
import { discoveryPath, readDiscovery } from "@arroxy/os/discovery";
import type { SystemProxy } from "@arroxy/os/systemProxy";
import { runDaemon } from "../src/daemon.ts";
import { type Mount, pathOps } from "../src/host.ts";
import { manualTimers } from "./timers.ts";
import { theDisk } from "./disk.ts";
import { greet } from "./greet.ts";
import * as fixture from "../../fixture-site/src/site.ts";
import { ids, requests } from "../../contract/test/rpc-lines.ts";
import { openDatabase } from "../src/db.ts";
import { openFresh } from "./fresh.ts";
import { hashOf, torrentOf, two } from "./torrents.fake.ts";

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

type Line = { readonly event: string; readonly [k: string]: unknown };

// A daemon run in this process on the test's clock, with its lifecycle
// lines read as it writes them: `next` answers the first line with that
// event after the last one it answered.
const inProcess = (
  data: string,
  mounts?: ReadonlyArray<Mount>,
  appUpdate?: string,
  script?: string,
  systemProxy: SystemProxy = { _tag: "none" },
  more: Partial<NonNullable<Parameters<typeof runDaemon>[2]>> = {},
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
        // What it finds never depends on this computer's tools, nor where
        // its requests go on this computer's proxy.
        toolSearch: false,
        systemProxy: () => Promise.resolve(systemProxy),
        proxyApps: Effect.succeed([]),
        ...(mounts === undefined ? {} : { mounts: Effect.succeed(mounts) }),
        // An install's file, as Windows' installer ships it.
        ...(appUpdate === undefined
          ? {}
          : { appUpdate, install: { kind: "installer", winget: false } }),
        ...(script === undefined ? {} : { script }),
        ...more,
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
const greetIn = (data: string, client?: string) =>
  Effect.acquireRelease(
    Effect.promise(() => {
      const d = readDiscovery(data)!;
      return greet(d.endpoint, d.token, client);
    }),
    (c) => Effect.sync(() => c.socket.destroy()),
  );

// The core's database in `data`, its write lock held by another program
// until the test ends, as a program that opened it to change it holds it.
const heldDatabase = (data: string) =>
  Effect.gen(function* () {
    yield* Effect.scoped(openFresh(data));
    return yield* Effect.acquireRelease(
      Effect.sync(() => {
        const db = new DatabaseSync(path.join(data, "arroxy.db"));
        db.exec("BEGIN IMMEDIATE");
        return db;
      }),
      (db) => Effect.sync(() => db.close()),
    );
  });

it.effect(
  "a trash cut off when Arroxy quit is finished at the next start: a playlist with every file gone is out of the Library, and one that lost a video counts what is left",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      // As this daemon, a release's, makes it: one with a later release's tables is a newer Arroxy's.
      yield* Effect.scoped(openDatabase(data, 1, () => Effect.void, { asRelease: true }));
      const database = Effect.acquireRelease(
        Effect.sync(() => new DatabaseSync(path.join(data, "arroxy.db"))),
        (db) => Effect.sync(() => db.close()),
      );
      yield* Effect.scoped(
        Effect.map(database, (db) =>
          db.exec(`
            INSERT INTO library_items (site, id, link, came, came_at, shown, newest, things, chip, due)
              VALUES ('s', 'PL', '', 'added', 1, 'entry', 1, 1, 'videos', 1),
                ('s', 'PM', '', 'added', 1, 'entry', 2, 2, 'videos', 1);
            INSERT INTO library_items (site, id, link) VALUES ('s', 'V', '');
            INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
              VALUES ('s', 'PL', 'playlist', 0, 0, 1), ('s', 'PM', 'playlist', 0, 0, 1);
            INSERT INTO library_holds (list_site, list_id, site, id, since)
              VALUES ('s', 'PL', 's', 'V', 1);
            INSERT INTO library_items (site, id, link, shown, newest, chip)
              VALUES ('s', 'W', '', 'inside', 2, 'videos');
            INSERT INTO library_items (site, id, link) VALUES ('s', 'X', '');
            INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type,
                made, volume, stem, deleted)
              VALUES ('w', 's', 'W', 'video', 0, 'General', 2, 'v', 'w', NULL),
                ('x', 's', 'X', 'video', 0, 'General', 1, 'v', 'x', 3);
            INSERT INTO library_holds (list_site, list_id, site, id, since)
              VALUES ('s', 'PM', 's', 'W', 1), ('s', 'PM', 's', 'X', 1);
            INSERT INTO library_trashing (site, id, unknown_too)
              VALUES ('s', 'PL', 0), ('s', 'X', 0)`),
        ),
      );
      const daemon = yield* inProcess(data);
      yield* daemon.next("ready");
      const db = yield* database;
      expect(
        db.prepare("SELECT id, came, shown, things, due FROM library_items ORDER BY id").all(),
      ).toEqual([
        { id: "PL", came: null, shown: null, things: 0, due: 0 },
        { id: "PM", came: "added", shown: "entry", things: 1, due: 0 },
        { id: "V", came: null, shown: null, things: 0, due: 0 },
        { id: "W", came: null, shown: "inside", things: 0, due: 0 },
        { id: "X", came: null, shown: null, things: 0, due: 0 },
      ]);
      expect(db.prepare("SELECT 1 FROM library_holds WHERE list_id = 'PL'").all()).toEqual([]);
    }),
);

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

// Bug: the daemon answered a session before the writes its opening makes,
// so a window's first read of its device could miss its own locale and its
// first edit be refused as changed since it was read.
it.effect(
  "a session is answered once its opening's writes are made, so its first read of its device has them and an edit at that revision is made",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      const daemon = yield* inProcess(data);
      yield* daemon.next("ready");
      // A client watching the queue, whose record says when a write waits.
      const w = yield* greetIn(data);
      w.send({ _tag: "session" });
      expect(yield* Effect.promise(w.next)).toMatchObject({ _tag: "session" });
      w.socket.write(`${requests[2]}\n`);
      const notices = Effect.gen(function* () {
        for (;;) {
          const m = (yield* Effect.promise(w.next)) as {
            _tag: string;
            requestId?: number;
            values?: ReadonlyArray<{ _tag: string; record?: { notices: ReadonlyArray<unknown> } }>;
          };
          if (m._tag !== "Chunk" || m.requestId !== 2) continue;
          w.socket.write(`${requests[3]}\n`);
          const record = m.values!.findLast((v) => v._tag === "record")?.record;
          if (record !== undefined && record.notices.length > 0) return record.notices;
        }
      });
      // Another program holds the database, so the opening's writes wait.
      const other = new DatabaseSync(path.join(data, "arroxy.db"));
      yield* Effect.addFinalizer(() => Effect.sync(() => other.close()));
      other.exec("BEGIN IMMEDIATE");
      const c = yield* greetIn(data);
      let answered = false;
      c.send({ _tag: "session", language: "fr-FR" });
      const session = yield* Effect.forkChild(
        Effect.map(Effect.promise(c.next), (f) => ((answered = true), f)),
      );
      // The clock moves one retry at a time, a turn apart, until the
      // watcher hears that a write waits: the opening's.
      yield* Effect.raceFirst(
        notices,
        Effect.forever(
          Effect.andThen(
            Effect.promise(() => new Promise<void>((turn) => setImmediate(turn))),
            TestClock.adjust("100 millis"),
          ),
        ),
      );
      expect(answered, "answered while its opening's writes wait").toBe(false);
      other.exec("ROLLBACK");
      yield* TestClock.adjust("100 millis");
      const { device } = (yield* Fiber.join(session)) as unknown as { readonly device: string };
      const call = (id: number, method: string, payload: object) =>
        Effect.gen(function* () {
          c.socket.write(
            `{"_tag":"Request","id":${id},"tag":"call","payload":${JSON.stringify({ method, payload })},${ids},"headers":[]}\n`,
          );
          return (yield* Effect.promise(c.next)) as unknown as {
            readonly exit: { readonly value: { readonly [k: string]: unknown } };
          };
        });
      const ref = { _tag: "device", id: device };
      const read = (yield* call(0, "get", { ref })).exit.value;
      expect(read["spec"]).toMatchObject({ locale: "fr-FR" });
      const edit = (yield* call(1, "edit", {
        batch: [{ ref, patch: { theme: "dark" }, revision: read["revision"] }],
      })).exit.value;
      expect(edit["results"]).toMatchObject([{ outcome: "changed" }]);
    }),
);

it.effect(
  "a magnet link and the address of a torrent file, added beside other links, become torrents, in the folder and paused as the add says; a look-up and a plan say what a magnet link is; nothing is asked of a site before the person has read what Arroxy is for",
  () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const site = yield* Effect.acquireRelease(
        Effect.promise(async () => {
          const s = http.createServer((req, res) => {
            asked.push(req.url!);
            if (req.url === "/gone.torrent") res.statusCode = 404;
            res.end(req.url === "/other.torrent" ? torrentOf("one", two) : "<html></html>");
          });
          await new Promise<void>((up) => s.listen(0, "127.0.0.1", up));
          return s;
        }),
        (s) => Effect.sync(() => void s.close()),
      );
      const at = `http://127.0.0.1:${(site.address() as net.AddressInfo).port}`;
      const data = yield* folder;
      const daemon = yield* inProcess(data, undefined, undefined, undefined, undefined, {
        allAreas: true,
      });
      yield* daemon.next("ready");
      // The window, whose person reads that page: nobody else waits for it.
      const c = yield* greetIn(data, "renderer");
      c.send({ _tag: "session" });
      yield* Effect.promise(c.next);
      type Rec = { readonly [k: string]: any };
      let id = 0;
      const call = (method: string, payload: object): Effect.Effect<Rec> =>
        Effect.gen(function* () {
          const own = ++id;
          c.socket.write(
            `{"_tag":"Request","id":${own},"tag":"call","payload":${JSON.stringify({ method, payload })},${ids},"headers":[]}\n`,
          );
          for (;;) {
            const m = (yield* Effect.promise(c.next)) as Rec;
            if (m["_tag"] === "Exit" && m["requestId"] === own) {
              expect(m["exit"], `${method} ${JSON.stringify(m["exit"].cause)}`).toHaveProperty(
                "value",
              );
              return m["exit"].value as Rec;
            }
          }
        });
      const links = (...urls: ReadonlyArray<string>) => ({
        inputs: urls.map((url) => ({ _tag: "link", url })),
        want: "paused",
      });
      const edit = (ref: object, patch: object) =>
        Effect.map(call("edit", { batch: [{ ref, patch }] }), (r) => r["results"][0] as Rec);
      const magnet = `magnet:?xt=urn:btih:${"ab".repeat(20)}&dn=Shown`;
      const into = path.join(data, "into");

      const reason = (code: string, i: number) => ({
        code: "ignored_input",
        path: ["inputs", i],
        params: { reason: { code } },
      });
      const before = yield* call("add", {
        ...links(magnet, `${at}/one.torrent`),
        choices: { folder: into },
      });
      expect(before).toMatchObject({
        outcome: "partial",
        tasks: [],
        torrents: [{ input: 0, ref: { _tag: "torrent" } }],
        skipped: [reason("torrent_terms", 1)],
      });
      expect(yield* edit({ _tag: "torrent" }, { link: `${at}/one.torrent` })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "no_torrent", params: { why: "terms" } }],
      });
      expect(asked).toEqual([]);
      const { ref } = before["torrents"][0];
      expect(yield* call("get", { ref })).toMatchObject({
        message: "Shown",
        folder: into,
        state: "paused",
      });

      yield* edit({ _tag: "setting", key: "terms" }, { value: "understood" });
      const gopher = "gopher://example.com/talk";
      const after = yield* call(
        "add",
        links(`${at}/other.torrent`, `${at}/page.torrent`, magnet, gopher, `${at}/gone.torrent`),
      );
      expect(after).toMatchObject({
        outcome: "partial",
        tasks: [{ input: 1 }],
        torrents: [{ input: 0 }, { input: 2, ref, joined: true }],
        skipped: [reason("unsupported_scheme", 3), reason("torrent_not_fetched", 4)],
      });
      expect(asked).toEqual(["/other.torrent", "/page.torrent", "/gone.torrent"]);
      const one = after["torrents"][0].ref;
      expect(yield* call("get", { ref: one })).toMatchObject({
        message: "one",
        hashes: { v1: hashOf("one", two) },
      });
      // Torrents alone are no add of their own.
      const alone = yield* call("add", links(magnet));
      expect(alone).toMatchObject({ outcome: "created", tasks: [], torrents: [{ ref }] });
      expect(alone).not.toHaveProperty("add");

      // None can wait for a time, so nothing is asked of a site.
      const later = { schedule: { _tag: "once", at: "2030-01-01T00:00:00Z" } };
      expect(
        yield* call("add", { ...links(magnet, `${at}/late.torrent`), ...later }),
      ).toMatchObject({
        outcome: "refused",
        skipped: [reason("torrent_later", 0), reason("torrent_later", 1)],
      });
      expect(asked).toHaveLength(3);

      const torrent = { code: "torrent" };
      expect(yield* call("add", { ...links(magnet), facts: { lookUp: true } })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "ignored_input", params: { reason: torrent } }],
      });
      const { inputs } = links(magnet);
      expect(yield* call("plan", { of: { _tag: "links", inputs } })).toMatchObject({
        planned: [{ input: { taken: false, ignored: torrent } }],
      });
      expect(yield* call("plan", { of: { _tag: "links", inputs }, light: true })).toMatchObject({
        inputs: [{ taken: false, ignored: torrent }],
      });

      // An edit takes such an address too, and says where nothing came of one.
      const fresh = { _tag: "torrent" };
      expect(yield* edit(fresh, { link: `${at}/other.torrent`, leaveOut: [0] })).toMatchObject({
        outcome: "unchanged",
        created: one,
      });
      expect(yield* edit(fresh, { link: `${at}/page` })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "no_torrent", params: { why: "not_fetched" } }],
      });
    }),
);

it.effect(
  "while another program holds the database past a handshake's time, a session whose opening waits for it is answered all the same",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      const daemon = yield* inProcess(data);
      yield* daemon.next("ready");
      const other = new DatabaseSync(path.join(data, "arroxy.db"));
      yield* Effect.addFinalizer(() => Effect.sync(() => other.close()));
      other.exec("BEGIN IMMEDIATE");
      const c = yield* greetIn(data);
      c.send({ _tag: "session", language: "fr-FR" });
      // The clock moves a turn at a time until the session is answered.
      const answer = yield* Effect.raceFirst(
        Effect.promise(c.next),
        Effect.forever(
          Effect.andThen(
            Effect.promise(() => new Promise<void>((turn) => setImmediate(turn))),
            TestClock.adjust("1 second"),
          ),
        ),
      );
      expect(answer).toMatchObject({ _tag: "session" });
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
      // A new core's record asks its first-start questions; the held
      // database's notice comes beside them and goes again.
      const first = yield* nextRecord;
      const others = first.notices;
      expect(others).not.toContainEqual(expect.objectContaining({ code: "database_held" }));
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
          if (record.notices.length > others.length) return record;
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
      expect(held.notices).toMatchObject([
        { code: "database_held", cause: "data", actions: [] },
        ...others,
      ]);
      expect(held.notices[0]).not.toHaveProperty("params");
      expect(held.notices).toHaveLength(others.length + 1);
      expect(held.notices[0]).not.toHaveProperty("needsPerson", true);
      expect(held.needsYou).toBe(first.needsYou);
      other.exec("ROLLBACK");
      yield* TestClock.adjust("100 millis");
      expect((yield* nextRecord).notices).toEqual(others);
    }),
);

it.effect(
  "once the disk with Arroxy's data is full, a press says so, and so does the core's record until there is clearly more room, however soon a person makes it: a small write that lands before then doesn't end it",
  () =>
    Effect.gen(function* () {
      const disk = yield* theDisk;
      let free = 0;
      const data = yield* folder;
      const daemon = yield* inProcess(data, undefined, undefined, undefined, undefined, {
        diskRoom: Effect.sync(() => free),
      });
      yield* daemon.next("ready");
      const c = yield* greetIn(data);
      c.send({ _tag: "session" });
      yield* Effect.promise(c.next);
      type Rec = { readonly [k: string]: any };
      let id = 10;
      const call = (method: string, payload: object) =>
        Effect.promise(async () => {
          id += 1;
          const own = id;
          c.socket.write(
            `{"_tag":"Request","id":${own},"tag":"call","payload":${JSON.stringify({ method, payload })},${ids},"headers":[]}\n`,
          );
          for (;;) {
            const m = (await c.next()) as Rec;
            if (m["_tag"] === "Exit" && m["requestId"] === own) return m["exit"] as Rec;
          }
        });
      const press = (want: string) =>
        call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want } }] });
      const told = Effect.map(call("get", { ref: { _tag: "queue" } }), (r) => ({
        needsYou: r["value"].needsYou as number,
        notice: r["value"].notices.find((n: Rec) => n["code"] === "disk_full") as Rec | undefined,
      }));
      const before = yield* told;
      expect(before.notice).toBeUndefined();

      disk.fullAt(1);
      expect(yield* press("paused")).toMatchObject({
        _tag: "Failure",
        cause: [{ _tag: "Fail", error: { _tag: "disk_full" } }],
      });
      yield* TestClock.adjust("5 seconds");
      const full = yield* told;
      expect(full).toMatchObject({
        needsYou: before.needsYou + 1,
        notice: { needsPerson: true, params: { path: data, downloads: false }, actions: [] },
      });

      disk.room();
      free = 5_000_000;
      expect(yield* press("paused")).toMatchObject({ _tag: "Success" });
      yield* TestClock.adjust("10 minutes");
      expect((yield* told).notice).toEqual(full.notice);

      // Room made right after a press was refused counts as made, and so it
      // does after two in a row.
      disk.fullAt(1);
      expect(yield* press("go")).toMatchObject({ _tag: "Failure" });
      yield* TestClock.adjust("500 millis");
      expect(yield* press("go")).toMatchObject({ _tag: "Failure" });
      disk.room();
      free = 50_000_000;
      yield* TestClock.adjust("1 minute");
      expect(yield* told).toEqual(before);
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

// An install's update feed on loopback, which answers 404: the install's
// file that names it, and the first path asked of it.
const feedIn = (data: string) =>
  Effect.gen(function* () {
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
    return { file, asked: Deferred.await(asked) };
  });

// The core downloads the app's update, so it looks at the install's
// feed even in a build that ships no tools list, as today's packages do.
it.effect("looks at its install's update feed when its build ships no tools", () =>
  Effect.gen(function* () {
    const data = yield* folder;
    const feed = yield* feedIn(data);
    const daemon = yield* inProcess(data, undefined, feed.file);
    yield* daemon.next("ready");
    expect(yield* feed.asked).toMatch(/^\/feed\/latest(-mac|-linux|-linux-arm64)?\.yml$/);
    const c = yield* greetIn(data);
    c.send({ _tag: "stop" });
    expect(yield* Fiber.join(daemon.fiber)).toBe(0);
  }),
);

it.effect(
  "looks at an update feed this computer sends around its proxy, such as one on loopback, while that proxy takes no connection",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      const feed = yield* feedIn(data);
      const daemon = yield* inProcess(data, undefined, feed.file, undefined, {
        _tag: "proxy",
        // The discard port, which nothing listens on.
        url: "http://127.0.0.1:9",
        bypass: [],
      });
      yield* daemon.next("ready");
      expect(yield* feed.asked).toMatch(/^\/feed\/latest(-mac|-linux|-linux-arm64)?\.yml$/);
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

// Any program on the computer can reach the WebSocket's port, so what it
// holds open there never keeps the CLI, the MCP adapter or the shell out.
it.effect(
  "a client gets in over the private socket while silent connections fill the loopback WebSocket's places",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      yield* heldDatabase(data);
      const daemon = yield* inProcess(data);
      const { loopback } = yield* daemon.next("listening");
      // Whether a silent connection was closed at once, or holds a place.
      const silent = Effect.callback<"held" | "closed">((resume) => {
        const ws = new NodeWS.WebSocket(`ws://127.0.0.1:${String(loopback)}`, {
          origin: RENDERER_ORIGIN,
        });
        ws.once("error", () => {});
        ws.once("close", () => resume(Effect.succeed("closed")));
        // A connection past the last place closes before it answers a ping.
        ws.once("open", () => ws.ping());
        ws.once("pong", () => resume(Effect.succeed("held")));
      });
      let held = 0;
      while ((yield* silent) === "held") held++;
      expect(held).toBeGreaterThan(0);
      const c = yield* greetIn(data);
      expect(c.hello).toMatchObject({ _tag: "hello" });
      c.send({ _tag: "stop" });
      expect(yield* Fiber.join(daemon.fiber)).toBe(0);
    }),
);

// Bug: the window greets the daemon on a connection of its own at each try
// while it starts, and leaves; each kept a place for the handshake's whole
// time, so the next tries were shut out.
it.effect(
  "a client that said hello over the loopback WebSocket and left gives its place back at once",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      yield* heldDatabase(data);
      const daemon = yield* inProcess(data);
      const { loopback } = yield* daemon.next("listening");
      const { token } = readDiscovery(data)!;
      const hello = Effect.promise(async () => {
        const ws = new NodeWS.WebSocket(`ws://127.0.0.1:${String(loopback)}`, {
          origin: RENDERER_ORIGIN,
        });
        const left = new Promise<void>((r) => ws.once("close", () => r()));
        const stream = NodeWS.createWebSocketStream(ws);
        stream.on("error", () => {});
        const c = await greet(stream, token);
        ws.close();
        await left;
        return c.hello?._tag;
      });
      const greeted: Array<string | undefined> = [];
      for (let i = 0; i < 40; i++) greeted.push(yield* hello);
      expect(greeted).toEqual(Array.from({ length: 40 }, () => "hello"));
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
    expect(daemon.lines.map((l) => l.event)).toEqual([
      "lock_taken",
      "listening",
      "stopping",
      "stopped",
    ]);
    expect(fs.existsSync(discoveryPath(data))).toBe(false);
    if (process.platform !== "win32") expect(fs.existsSync(String(endpoint))).toBe(false);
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

// Bug: the kept pictures' folder, in the data folder, was read through Host's
// guard, so a slow disk ended the start as an unplugged drive would.
it.effect("a start ends ready though each answer of a drive comes too late for Host's guard", () =>
  Effect.gen(function* () {
    const data = path.join(fs.realpathSync(yield* folder), "arroxy");
    fs.mkdirSync(data, { mode: 0o700 });
    // Cut short with deliveries under way, so the start looks into folders of the person's too.
    fs.copyFileSync(
      path.join(import.meta.dirname, "captured/in-flight/1.4.0-killed.db"),
      path.join(data, "arroxy.db"),
    );
    const timers = manualTimers();
    const call = pathOps.call;
    let late = 0;
    pathOps.call = async (f) => {
      const answer = await call(f).then(
        (v) => () => v,
        (e: unknown) => () => {
          throw e;
        },
      );
      late++;
      timers.fireAll();
      return answer();
    };
    yield* Effect.gen(function* () {
      const daemon = yield* inProcess(data);
      const end = yield* Effect.raceFirst(daemon.next("failed"), daemon.next("ready"));
      expect(end).toMatchObject({ event: "ready" });
      // Nor was a download kept from going on by it.
      expect(daemon.lines.map((l) => l.event)).not.toContain("resume_failed");
      expect(late).toBeGreaterThan(0);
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

// A proxy on this computer in front of the fixture site's, until it is closed:
// what each connection asked it for, and whether it passes that on or cuts it.
const proxyTo = (site: fixture.Site, passes: boolean) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const asked: Array<string> = [];
      const state = { passes };
      const open = new Set<net.Socket>();
      const server = net.createServer((s) => {
        open.add(s);
        s.on("error", () => undefined);
        s.once("data", (first: Buffer) => {
          asked.push(first.toString("latin1").split("\r\n")[0]!);
          if (!state.passes) return void s.destroy();
          const on = net.connect(Number(new URL(site.proxy).port), "127.0.0.1");
          open.add(on);
          on.on("error", () => s.destroy());
          on.write(first);
          s.pipe(on).pipe(s);
        });
      });
      await new Promise<void>((up) => server.listen(0, "127.0.0.1", up));
      const { port } = server.address() as net.AddressInfo;
      return {
        asked,
        state,
        address: `127.0.0.1:${port}`,
        close: () => {
          for (const s of open) s.destroy();
          server.close();
        },
      };
    }),
    (p) => Effect.sync(p.close),
  );

it.effect(
  "a download whose site gives no answer is offered a proxy found here: the press asks that site alone through it first and changes nothing without an answer, with one it moves every site there, Undo puts the route back, and once that proxy is gone the way back is offered; an AI agent's press, either way, asks no site and changes nothing without the person's yes",
  () =>
    Effect.gen(function* () {
      const data = yield* folder;
      const site = yield* Effect.acquireRelease(
        Effect.promise(() => fixture.start([fixture.subtitled("one"), fixture.subtitled("two")])),
        (s) => Effect.promise(s.close),
      );
      const found = yield* proxyTo(site, false);
      // The person's own, through which the site never answers.
      const theirs = yield* proxyTo(site, false);
      const before = { _tag: "proxy", url: `http://me:secret@${theirs.address}` };
      const daemon = yield* inProcess(data, undefined, undefined, undefined, undefined, {
        fixtureSite: true,
        proxyApps: Effect.succeed([`http://${found.address}`]),
      });
      yield* daemon.next("ready");
      const c = yield* greetIn(data);
      c.send({ _tag: "session" });
      yield* Effect.promise(c.next);
      type Rec = { readonly [k: string]: any };
      let id = 0;
      const send = (tag: string, payload: object) => {
        id += 1;
        c.socket.write(
          `{"_tag":"Request","id":${id},"tag":"${tag}","payload":${JSON.stringify(payload)},${ids},"headers":[]}\n`,
        );
        return id;
      };
      const seen: Array<Rec> = [];
      // The clock moves a turn at a time while something is awaited.
      const during = <A>(what: Effect.Effect<A>) =>
        Effect.raceFirst(
          what,
          Effect.forever(
            Effect.andThen(
              Effect.promise(() => new Promise<void>((turn) => setImmediate(turn))),
              TestClock.adjust("100 millis"),
            ),
          ),
        );
      const frame = Effect.map(Effect.promise(c.next), (f) => {
        const m = f as Rec;
        if (m["_tag"] === "Chunk") {
          c.socket.write(`{"_tag":"Ack","requestId":${m["requestId"]}}\n`);
          for (const v of m["values"]) if (v.record) seen.push(v.record);
        }
        return m;
      });
      const call = (method: string, payload: object) =>
        during(
          Effect.gen(function* () {
            const own = send("call", { method, payload });
            for (;;) {
              const m = yield* frame;
              if (m["_tag"] === "Exit" && m["requestId"] === own) return m["exit"].value as Rec;
            }
          }),
        );
      // Adds a link and watches its download.
      const follow = (url: string) =>
        Effect.map(
          call("add", {
            key: url,
            inputs: [{ _tag: "link", url }],
            choices: { folder: path.join(data, "out") },
          }),
          (added) => send("watch", { payload: { of: added["tasks"][0].ref } }),
        );
      yield* call("edit", {
        batch: [{ ref: { _tag: "setting", key: "route" }, patch: { value: before } }],
      });
      yield* follow(fixture.link("one"));
      const until = (what: (r: Rec) => boolean) =>
        during(
          Effect.gen(function* () {
            for (;;) {
              const last = seen.at(-1);
              if (last !== undefined && what(last)) return last;
              yield* frame;
            }
          }),
        );
      const fixes = (r: Rec): ReadonlyArray<Rec> => r["state"]?.wait?.hold?.actions ?? [];
      const fix = (r: Rec, code: string) => fixes(r).find((a) => a["code"] === code);
      const route = Effect.map(
        call("get", { ref: { _tag: "setting", key: "route" } }),
        (r) => r["spec"]?.value ?? r["value"],
      );
      const press = (a: Rec | undefined) => call("edit", { batch: a!["call"].batch });
      const agent = yield* greetIn(data, "mcp");
      agent.send({ _tag: "session" });
      yield* Effect.promise(agent.next);
      // An agent's press, with no yes: what it is refused with.
      const agentPress = (a: Rec | undefined) =>
        during(
          Effect.promise(async () => {
            const payload = { method: "edit", payload: { batch: a!["call"].batch } };
            agent.socket.write(
              `{"_tag":"Request","id":1,"tag":"call","payload":${JSON.stringify(payload)},${ids},"headers":[]}\n`,
            );
            for (;;) {
              const m = (await agent.next()) as Rec;
              if (m["_tag"] === "Exit") return m["exit"].value["results"][0] as Rec;
            }
          }),
        );
      const offered = yield* until((r) => fix(r, "use_proxy") !== undefined);
      expect(offered["state"].wait.hold).toMatchObject({
        code: "no_answer",
        firstFix: "use_proxy",
      });
      expect(fix(offered, "use_proxy")!["params"]).toEqual({ address: found.address, by: "app" });
      expect(yield* agentPress(fix(offered, "use_proxy"))).toMatchObject({
        outcome: "refused",
        skipped: [
          { code: "route_unconfirmed", params: { to: { url: `http://${found.address}` } } },
        ],
      });
      expect(found.asked, "asked through the proxy before the person's press").toEqual([]);

      const no = yield* press(fix(offered, "use_proxy"));
      expect(no["results"]).toMatchObject([
        {
          outcome: "refused",
          skipped: [
            { code: "no_answer_through", params: { site: "fixture", address: found.address } },
          ],
        },
      ]);
      expect(yield* route).toEqual(before);
      expect(found.asked).toHaveLength(1);
      expect(found.asked[0]).toContain(new URL(fixture.link("one")).host);

      found.state.passes = true;
      const yes = yield* press(fix(offered, "use_proxy"));
      expect(yes["results"]).toMatchObject([
        {
          outcome: "changed",
          notices: [{ code: "route_through", params: { address: found.address, by: "app" } }],
        },
      ]);
      expect(yield* route).toEqual({ _tag: "proxy", url: `http://${found.address}` });
      // The download that waited goes on: its site tells what it is.
      yield* until((r) => r["item"] !== undefined);
      const undo = yes["results"][0].notices[0].actions[0];
      const agents = yield* agentPress(undo);
      expect(agents).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "route_unconfirmed",
            params: {
              to: { _tag: "proxy", url: `http://${theirs.address}` },
              command: "arroxy setting set route --set goBack=true",
            },
          },
        ],
      });
      yield* press(undo);
      expect(yield* route).toEqual(before);

      // Taken again, and then its app is closed.
      yield* press(fix(offered, "use_proxy"));
      expect(yield* route).not.toEqual(before);
      found.close();
      yield* follow(fixture.link("two"));
      const down = yield* until((r) => fix(r, "go_back_route") !== undefined);
      expect(down["state"].wait.hold).toMatchObject({
        code: "route_down",
        firstFix: "go_back_route",
        params: { address: found.address },
      });
      expect(fix(down, "go_back_route")!["params"]).toEqual({
        address: found.address,
        to: "proxy",
        earlier: theirs.address,
      });
      expect(
        JSON.stringify([...seen, yes, agents]),
        "the person's own proxy's password",
      ).not.toContain("secret");
      yield* press(fix(down, "go_back_route"));
      expect(yield* route).toEqual(before);
    }),
);
