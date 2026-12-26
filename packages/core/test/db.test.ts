// The core's database as each start finds it (db.ts): copied before it
// migrates, migrated in one transaction.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Logger, Scheduler } from "effect";
import type { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { onTestFinished, vi } from "vitest";
import { migrations, ON_CREATE_LIMIT, openDatabase } from "../src/db.ts";
import { fileOps } from "../src/files.ts";
import { linkProfiles } from "../src/migrations/link-profiles.ts";
import { offersWords, wordsOfOffers } from "../src/migrations/offers-words.ts";

const folder = Effect.acquireRelease(
  Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-db-"))),
  (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
);

// An on-create hook's own mark, which it writes first.
const mark = (sql: SqlClient.SqlClient) => sql`UPDATE host_heartbeat SET told_version = 'hook'`;
const marked = (dir: string) => read(dir, "SELECT told_version FROM host_heartbeat");

it.effect("an on-create hook that hangs is stopped at its limit and the database is built", () =>
  Effect.gen(function* () {
    const dir = yield* folder;
    const started = yield* Deferred.make<void>();
    const opening = yield* Effect.forkChild(
      Effect.scoped(
        openDatabase(dir, 1, () => Effect.void, {
          onCreate: (sql) =>
            Effect.andThen(
              mark(sql),
              Effect.andThen(Deferred.succeed(started, undefined), Effect.never),
            ),
        }),
      ),
    );
    yield* Deferred.await(started);
    yield* TestClock.adjust(Duration.subtract(ON_CREATE_LIMIT, Duration.millis(1)));
    expect(opening.pollUnsafe()).toBeUndefined();
    yield* TestClock.adjust(Duration.millis(1));
    expect((yield* Fiber.join(opening))._tag).toBe("open");
    expect(marked(dir)).toEqual([{ told_version: null }]);
  }),
);

// A database file at an older schema: here an empty one, at version 0.
const older = (dir: string, sql = "") => {
  const db = new DatabaseSync(path.join(dir, "arroxy.db"));
  try {
    if (sql !== "") db.exec(sql);
  } finally {
    db.close();
  }
};
const read = (dir: string, query: string, file = "arroxy.db") => {
  const db = new DatabaseSync(path.join(dir, file), { readOnly: true });
  try {
    return db.prepare(query).all();
  } finally {
    db.close();
  }
};

// A migration's copy is the way back from its mistakes, and copies of
// older schemas grow the data folder: the last three are kept.
// Bug: the older ones went before the upgrade, so one that failed cost a copy.
it.effect(
  "an upgrade that fails, but for want of room, costs no database copy, and one that is done keeps its own, with no journal of an earlier one beside it, and the two newest others",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      // Fails part way: a table the first migration makes is already there.
      older(dir, "CREATE TABLE tasks_queue (x)");
      const backups = path.join(dir, "backups");
      const copy = (n: number) => `arroxy-schema-${n}.db`;
      fs.mkdirSync(backups);
      for (const name of [2, 9, 10, 11].map(copy).concat("notes.txt"))
        fs.writeFileSync(path.join(backups, name), "");
      const upgrade = logging([], Effect.scoped(openDatabase(dir, 1, () => Effect.void)));
      // As a copy cut short leaves it.
      fs.writeFileSync(path.join(backups, `${copy(0)}-journal`), "");
      expect((yield* upgrade)._tag).toBe("failed");
      const all = [0, 10, 11, 2, 9].map(copy).concat("notes.txt");
      expect(fs.readdirSync(backups).toSorted()).toEqual(all);
      // The next start can't finish its copy: the one there stays, whole.
      const { rename } = fileOps;
      const kept = fs.readFileSync(path.join(backups, copy(0)));
      fileOps.rename = () => Promise.reject(Object.assign(new Error("EIO"), { code: "EIO" }));
      const cut = yield* Effect.exit(upgrade).pipe(
        Effect.ensuring(Effect.sync(() => (fileOps.rename = rename))),
      );
      expect(cut._tag).toBe("Failure");
      expect(fs.readFileSync(path.join(backups, copy(0)))).toEqual(kept);
      older(dir, "DROP TABLE tasks_queue");
      expect((yield* upgrade)._tag).toBe("open");
      expect(fs.readdirSync(backups).toSorted()).toEqual([0, 10, 11].map(copy).concat("notes.txt"));
    }),
);

it.effect(
  "a migration that fails changes nothing, names the copy it kept and logs why it failed",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      // A table the first migration makes is already there, so it fails
      // part way.
      older(dir, "CREATE TABLE tasks_queue (x)");
      const logs: Array<string> = [];
      const opened = yield* logging(logs, Effect.scoped(openDatabase(dir, 1, () => Effect.void)));
      expect(
        logs.filter((l) => /migration_failed.*tasks_queue.*already exists/s.test(l)),
      ).toHaveLength(1);
      const backup = path.join(dir, "backups", "arroxy-schema-0.db");
      expect(opened).toEqual({
        _tag: "failed",
        failure: { code: "migration_failed", params: { schema: 0, backup } },
      });
      expect(fs.existsSync(backup)).toBe(true);
      expect(read(dir, "PRAGMA user_version")).toEqual([{ user_version: 0 }]);
      expect(read(dir, "SELECT name FROM sqlite_master WHERE type = 'table'")).toEqual([
        { name: "tasks_queue" },
      ]);
    }),
);

// Bug: a full disk read as "Updating the database failed", which no room freed
// seemed to help.  The refusal is hand-written as a full tmpfs gave it for the
// same write (SQLite in Node 24.22, 2026-12-25).
it.effect(
  "an upgrade that runs out of room changes nothing, keeps no copy and says how much more it needs; where the disk still has that much, it failed for another reason",
  () =>
    Effect.gen(function* () {
      const upgrade = (free: number) =>
        Effect.gen(function* () {
          const dir = yield* folder;
          older(dir, "CREATE TABLE kept (x); INSERT INTO kept VALUES (zeroblob(4000000))");
          const { prepare } = DatabaseSync.prototype;
          const { statfs } = fs.promises;
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              DatabaseSync.prototype.prepare = function (this: DatabaseSync, query: string) {
                if (query.includes("CREATE TABLE tasks_queue"))
                  throw Object.assign(new Error("database or disk is full"), { errcode: 13 });
                return prepare.call(this, query);
              } as typeof prepare;
              fs.promises.statfs = (async () => ({ bavail: free, bsize: 1 })) as never;
            }),
            () =>
              Effect.sync(() => {
                DatabaseSync.prototype.prepare = prepare;
                fs.promises.statfs = statfs;
              }),
          );
          const opened = yield* logging([], Effect.scoped(openDatabase(dir, 1, () => Effect.void)));
          expect(read(dir, "PRAGMA user_version")).toEqual([{ user_version: 0 }]);
          expect(read(dir, "SELECT length(x) AS n FROM kept")).toEqual([{ n: 4_000_000 }]);
          return { dir, opened, copies: fs.readdirSync(path.join(dir, "backups")) };
        });
      const full = yield* Effect.scoped(upgrade(1_000_000));
      expect(full.opened).toEqual({
        _tag: "failed",
        failure: { code: "no_room", params: { path: full.dir, missing: expect.any(Number) } },
      });
      const { missing } = (full.opened as { failure: { params: { missing: number } } }).failure
        .params;
      // Its copy and its log, each about the size of the database, less what is free.
      expect(missing).toBeGreaterThan(2 * 4_000_000 - 1_000_000);
      expect(full.copies).toEqual([]);
      const roomy = yield* Effect.scoped(upgrade(1_000_000 + missing));
      expect(roomy.opened).toMatchObject({ failure: { code: "migration_failed" } });
      expect(roomy.copies).toEqual(["arroxy-schema-0.db"]);
    }),
);

// Bug: such a drive read as full, so no start there could upgrade.  Hand-written
// as libfuse answers for a file system that tells no sizes.
it.effect("an upgrade goes ahead on a drive that reports no sizes at all", () =>
  Effect.gen(function* () {
    const dir = yield* folder;
    older(dir, "CREATE TABLE kept (x)");
    const none = { blocks: 0, bavail: 0, bsize: 512 };
    const asked = vi.spyOn(fs.promises, "statfs").mockResolvedValue(none as never);
    onTestFinished(() => asked.mockRestore());
    const opened = yield* logging([], Effect.scoped(openDatabase(dir, 1, () => Effect.void)));
    expect(opened._tag).toBe("open");
    expect(asked).toHaveBeenCalled();
  }),
);

// A database with a table of numbers, and its count as a read.
const numbers = Effect.gen(function* () {
  const dir = yield* folder;
  const opened = yield* openDatabase(dir, 1, () => Effect.void);
  if (opened._tag !== "open") throw new Error(opened._tag);
  const { sql } = opened;
  yield* sql`CREATE TABLE t (n INTEGER)`;
  yield* sql`INSERT INTO t VALUES (1)`;
  const count = Effect.map(sql<{ n: number }>`SELECT count(*) AS n FROM t`, (r) => r[0]!.n);
  return { ...opened, count, file: path.join(dir, "arroxy.db") };
});

// A database another program holds: its write lock, taken as that program
// would, until it commits.
const heldByAnother = (file: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const db = new DatabaseSync(file, { timeout: 0 });
      db.exec("BEGIN IMMEDIATE");
      return db;
    }),
    (db) => Effect.sync(() => db.close()),
  );

// The messages the core logs while `effect` runs.
const logging = <A, E, R>(logs: Array<string>, effect: Effect.Effect<A, E, R>) =>
  Effect.provide(
    effect,
    Logger.layer([Logger.make((o) => void logs.push([o.message].flat().join(" ")))]),
  );

it.effect(
  "a transaction interrupted while it waits for a held database returns at once and gives its connection back",
  () =>
    Effect.gen(function* () {
      const { sql, count, file } = yield* numbers;
      const other = yield* heldByAnother(file);
      const transaction = yield* Effect.forkChild(
        sql.withTransaction(sql`INSERT INTO t VALUES (2)`),
      );
      yield* TestClock.adjust(Duration.millis(300));
      expect(transaction.pollUnsafe()).toBeUndefined();
      yield* Fiber.interrupt(transaction);
      other.exec("COMMIT");
      yield* sql`INSERT INTO t VALUES (3)`;
      expect(yield* count).toBe(2);
    }),
);

// One turn of the event loop.
const turn = Effect.promise(() => new Promise<void>((r) => setImmediate(r)));

// A transaction is interrupted wherever its fiber is, as Pause or Quit
// interrupts a step, between any two of its turns: the writer's one
// connection must come back out of it, so the next write commits.  Its
// fiber yields every third step, the smallest budget on which an effect
// 4.1 fiber still runs on: on one or two it never does.
it.effect(
  "a transaction interrupted at any turn leaves the writer as it was: a later write outlives the database's close",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const opened = yield* openDatabase(dir, 1, () => Effect.void);
          if (opened._tag !== "open") throw new Error(opened._tag);
          const { sql } = opened;
          yield* sql`CREATE TABLE t (n INTEGER)`;
          // Interrupted an event loop turn later each time, until one ends
          // first.
          let turns = 0;
          for (; ; turns++) {
            const transaction = yield* Effect.forkChild(
              sql
                .withTransaction(
                  Effect.andThen(sql`INSERT INTO t VALUES (0)`, sql`INSERT INTO t VALUES (0)`),
                )
                .pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 3)),
            );
            for (let i = 0; i < turns; i++) yield* turn;
            const ended = transaction.pollUnsafe() !== undefined;
            yield* Fiber.interrupt(transaction);
            if (ended) break;
          }
          // The sweep cut it short at each of its steps (BEGIN, two inserts,
          // COMMIT), not only after its end.
          expect(turns).toBeGreaterThan(3);
          yield* sql`INSERT INTO t VALUES (1)`;
        }),
      );
      expect(read(dir, "SELECT count(*) AS n FROM t WHERE n = 1")).toEqual([{ n: 1 }]);
    }),
);

// Someone who updates keeps the profile each of their links got: a wrong step
// here would turn their songs from video to sound, or back, without a word.
it.each([
  ["used before, with or without a window", true],
  ["new", false],
] as const)(
  "the lines that pick a link's profile come to a database %s: offered and off to one, on from the start to the other, and YouTube Music keeps the profile YouTube's links had",
  (_, used) => {
    const at = migrations.indexOf(linkProfiles);
    const db = new DatabaseSync(":memory:");
    for (const s of migrations.slice(0, at).flat()) db.exec(s);
    if (used)
      db.exec(`INSERT INTO core_clock (one, last_stamp) VALUES (1, 42);
        INSERT INTO settings_devices (id, name, active_profile)
          VALUES ('d', 'This computer', 'builtin.1080p');
        INSERT INTO settings_sites (site, profile, revision)
          VALUES ('youtube', 'mine', 3), ('tiktok', 'other', 1)`);
    for (const s of migrations[at]!) db.exec(s);
    expect(
      db.prepare("SELECT lines_offered_at AS at, lines_declined AS no FROM host_heartbeat").all(),
    ).toEqual([{ at: used ? 42 : null, no: 0 }]);
    expect(db.prepare("SELECT site, profile, off FROM settings_sites ORDER BY site").all()).toEqual(
      used
        ? [
            { site: "music.youtube.com", profile: "mine", off: 0 },
            { site: "tiktok", profile: "other", off: 0 },
            { site: "youtube", profile: "mine", off: 0 },
          ]
        : [],
    );
    db.close();
  },
);

it("an offer damaged on its drive, or one that says no more than it must, neither stops the upgrade that reads every offer's words nor a later write", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-offers-words-"));
  onTestFinished(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "arroxy.db");
  const at = migrations.indexOf(offersWords);
  let db = new DatabaseSync(file);
  for (const s of migrations.slice(0, at).flat()) db.exec(s);
  db.exec("PRAGMA foreign_keys = OFF");
  const put = (task: string, offer: string) =>
    db.prepare("INSERT INTO tasks_offers (task, epoch, offer) VALUES (?, 1, ?)").run(task, offer);
  const said = {
    link: "https://site.test/1",
    catalog: { title: "One", artist: "A", uploader: "U" },
    file: { sort: "other" },
  };
  put("whole", JSON.stringify(said));
  put("bare", "{}");
  put("odd", '{"link":null,"catalog":"text"}');
  put("rotten", '{"link":"https://rotten.test/"}');
  db.close();
  // One byte of its text gone, as a drive may lose it: no JSON any more.
  const bytes = fs.readFileSync(file);
  bytes[bytes.indexOf('"https://rotten.test/')] = 0x78;
  fs.writeFileSync(file, bytes);

  db = new DatabaseSync(file);
  onTestFinished(() => db.close());
  db.exec("PRAGMA foreign_keys = OFF");
  for (const s of migrations[at]!) db.exec(s);
  put("later", "{}");
  db.exec("UPDATE tasks_offers SET epoch = 2 WHERE task <> 'rotten'");
  const none = { link: null, title: null, artist: null, uploader: null, file: 0 };
  expect(db.prepare(wordsOfOffers).all('["bare","later","odd","rotten","whole"]')).toEqual([
    { task: "bare", ...none },
    { task: "later", ...none },
    { task: "odd", ...none },
    { task: "rotten", ...none, file: null },
    { task: "whole", link: said.link, ...said.catalog, file: 1 },
  ]);
});
