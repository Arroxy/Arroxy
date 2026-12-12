// The core's database as each start finds it (db.ts): copied before it
// migrates, migrated in one transaction.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Logger } from "effect";
import type { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import {
  afterRead,
  keepLastCopies,
  ON_CREATE_LIMIT,
  openDatabase,
  SCHEMA,
  viewOf,
} from "../src/db.ts";

const folder = Effect.acquireRelease(
  Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-db-"))),
  (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
);

// Bug: with SQL its SQLite couldn't parse, the first query failed on the
// schema before the version was read, and the start said the database was
// damaged.
it.effect("a database a newer Arroxy wrote is newer, even with SQL this SQLite can't parse", () =>
  Effect.gen(function* () {
    const dir = yield* folder;
    yield* Effect.scoped(openDatabase(dir, 1, () => Effect.void));
    // Made newer as a newer core would: its version, and a table whose SQL
    // this SQLite can't parse.  Hand-written: the table
    // option is made up, as STRICT was new to SQLite 3.37.
    const db = new DatabaseSync(path.join(dir, "arroxy.db"));
    try {
      expect(db.prepare("PRAGMA user_version").get()).toEqual({ user_version: SCHEMA });
      db.enableDefensive(false);
      db.exec(`PRAGMA user_version = ${SCHEMA + 1}`);
      db.exec("PRAGMA writable_schema = ON");
      db.exec(`INSERT INTO sqlite_master (type, name, tbl_name, rootpage, sql)
        VALUES ('table', 'later', 'later', 0, 'CREATE TABLE later (x) WITHOUT HISTORY')`);
    } finally {
      db.close();
    }
    expect(yield* openDatabase(dir, 2, () => Effect.void)).toEqual({
      _tag: "failed",
      failure: { code: "database_newer", params: { schema: SCHEMA + 1 } },
    });
  }),
);

// An on-create hook's own mark, which it writes first.
const mark = (sql: SqlClient.SqlClient) => sql`UPDATE host_heartbeat SET told_version = 'hook'`;
const marked = (dir: string) => read(dir, "SELECT told_version FROM host_heartbeat");

it.effect(
  "a new database's on-create hook runs once, after the seed, and its writes are kept",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const seen: Array<unknown> = [];
      const hook = (sql: SqlClient.SqlClient) =>
        Effect.gen(function* () {
          seen.push(yield* sql`SELECT count(*) AS n FROM settings_devices`);
          yield* mark(sql);
        });
      yield* Effect.scoped(openDatabase(dir, 1, () => Effect.void, { onCreate: hook }));
      yield* Effect.scoped(openDatabase(dir, 2, () => Effect.void, { onCreate: hook }));
      expect(seen).toEqual([[{ n: 1 }]]);
      expect(marked(dir)).toEqual([{ told_version: "hook" }]);
    }),
);

it.effect("an on-create hook that fails or dies leaves the database built without its writes", () =>
  Effect.gen(function* () {
    for (const end of [Effect.fail("broken"), Effect.die(new Error("defect"))]) {
      const dir = yield* folder;
      const opened = yield* Effect.scoped(
        openDatabase(dir, 1, () => Effect.void, {
          onCreate: (sql) => Effect.andThen(mark(sql), end),
        }),
      );
      expect(opened._tag).toBe("open");
      expect(marked(dir)).toEqual([{ told_version: null }]);
      expect(read(dir, "SELECT one FROM tasks_queue")).toEqual([{ one: 1 }]);
    }
  }),
);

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

it.effect("an older database is copied, then migrated to the current schema", () =>
  Effect.gen(function* () {
    const dir = yield* folder;
    older(dir);
    const migrating: Array<readonly [number, number]> = [];
    const opened = yield* Effect.scoped(
      openDatabase(dir, 1, (from, to) => Effect.sync(() => void migrating.push([from, to]))),
    );
    expect(opened._tag).toBe("open");
    expect(migrating).toEqual([[0, SCHEMA]]);
    // The copy holds the database as it was before the migration.
    expect(read(dir, "PRAGMA user_version", path.join("backups", "arroxy-schema-0.db"))).toEqual([
      { user_version: 0 },
    ]);
    expect(read(dir, "PRAGMA user_version")).toEqual([{ user_version: SCHEMA }]);
    expect(read(dir, "SELECT name FROM sqlite_master WHERE name = 'tasks_queue'")).toHaveLength(1);
  }),
);

// A migration's copy is the way back from its mistakes, and copies of
// older schemas grow the data folder: the last three are kept.
it.effect("keeps the database copies from the last three migrations, newest by schema", () =>
  Effect.gen(function* () {
    const dir = yield* folder;
    const backups = path.join(dir, "backups");
    fs.mkdirSync(backups);
    for (const name of [
      "arroxy-schema-2.db",
      "arroxy-schema-9.db",
      "arroxy-schema-10.db",
      "arroxy-schema-11.db",
      "notes.txt",
    ])
      fs.writeFileSync(path.join(backups, name), "");
    yield* keepLastCopies(backups);
    expect(fs.readdirSync(backups).toSorted()).toEqual([
      "arroxy-schema-10.db",
      "arroxy-schema-11.db",
      "arroxy-schema-9.db",
      "notes.txt",
    ]);
  }),
);

// Bug: the check on `tasks_files.path` refused any name whose second
// character is a colon, which POSIX allows, so a fetched `a:b.jpg` failed
// its task on insert.
it.effect("a task's file within its work folder may hold a colon, never start outside it", () =>
  Effect.gen(function* () {
    const dir = yield* folder;
    yield* Effect.scoped(openDatabase(dir, 1, () => Effect.void));
    const db = new DatabaseSync(path.join(dir, "arroxy.db"));
    const tried = (file: string) => {
      try {
        db.prepare(
          `INSERT INTO tasks_files (task, epoch, step, path, parts, complete) VALUES ('t', 1, 'fetch', ?, '[]', 1)`,
        ).run(file);
        return "kept";
      } catch {
        return "refused";
      }
    };
    try {
      db.exec("PRAGMA foreign_keys = OFF");
      expect(
        ["a:b.jpg", "sub/a:b.jpg", "/abs.jpg", "C:\\x.jpg", "C:/x.jpg", "../x.jpg", ""].map(tried),
      ).toEqual(["kept", "kept", "refused", "refused", "refused", "refused", "refused"]);
    } finally {
      db.close();
    }
  }),
);

// A cooldown narrowed to nothing holds every downloader, and SQLite's
// UNIQUE lets NULLs repeat, so only the index's own rule keeps one such
// cooldown per scope beside each downloader's own.
it.effect("keeps one cooldown per scope for every downloader and one for each downloader", () =>
  Effect.gen(function* () {
    const dir = yield* folder;
    yield* Effect.scoped(openDatabase(dir, 1, () => Effect.void));
    const db = new DatabaseSync(path.join(dir, "arroxy.db"));
    try {
      const keep = (downloader: string | null, until: number) =>
        db
          .prepare(
            `INSERT OR REPLACE INTO sites_cooldowns (site, route, downloader, since, until, stamp)
            VALUES ('tumblr', 'direct', ?, 1, ?, 1)`,
          )
          .run(downloader, until);
      keep(null, 10);
      keep("gallery-dl", 20);
      keep(null, 30);
      keep("gallery-dl", 40);
      keep("yt-dlp", 50);
      expect(
        db
          .prepare("SELECT downloader, until FROM sites_cooldowns ORDER BY until")
          .all()
          .map((r) => ({ ...r })),
      ).toEqual([
        { downloader: null, until: 30 },
        { downloader: "gallery-dl", until: 40 },
        { downloader: "yt-dlp", until: 50 },
      ]);
    } finally {
      db.close();
    }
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

it.effect(
  "a snapshot sees no write that commits while it reads, and the write never waits for it",
  () =>
    Effect.gen(function* () {
      const { sql, snapshot, count } = yield* numbers;
      const between = yield* Deferred.make<void>();
      const go = yield* Deferred.make<void>();
      const reader = yield* Effect.forkChild(
        snapshot(
          Effect.gen(function* () {
            const first = yield* count;
            yield* Deferred.succeed(between, undefined);
            yield* Deferred.await(go);
            return [first, yield* count];
          }),
        ),
      );
      yield* Deferred.await(between);
      yield* sql`INSERT INTO t VALUES (2)`;
      yield* Deferred.succeed(go, undefined);
      expect(yield* Fiber.join(reader)).toEqual([1, 1]);
      expect(yield* count).toBe(2);
    }),
);

it.effect("a snapshot inside a write transaction sees what that transaction wrote", () =>
  Effect.gen(function* () {
    const { sql, snapshot, count } = yield* numbers;
    const seen = yield* sql.withTransaction(
      Effect.andThen(sql`INSERT INTO t VALUES (2)`, snapshot(count)),
    );
    expect(seen).toBe(2);
  }),
);

// Bug: the read answered only once its writes had run, so a read that set
// one off while another program held the database waited for it.
it.effect("a write a snapshot's read sets off lands after the read answered, never before", () =>
  Effect.gen(function* () {
    const { sql, snapshot, count } = yield* numbers;
    // The writer free only once the read has answered.
    const free = yield* Deferred.make<void>();
    const landed = yield* Deferred.make<void>();
    const write = Effect.andThen(
      Deferred.await(free),
      Effect.andThen(
        Effect.orDie(sql`INSERT INTO t VALUES (2)`),
        Deferred.succeed(landed, undefined),
      ),
    );
    const seen = yield* snapshot(Effect.andThen(afterRead(write), count));
    expect(seen).toBe(1);
    yield* Deferred.succeed(free, undefined);
    yield* Deferred.await(landed);
    expect(yield* count).toBe(2);
  }),
);

it.effect("a snapshot waiting on a drive leaves other reads free", () =>
  Effect.gen(function* () {
    const { snapshot, count } = yield* numbers;
    const entered = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    const waiting = yield* Effect.forkChild(
      snapshot(Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(go))),
    );
    yield* Deferred.await(entered);
    expect(yield* snapshot(count)).toBe(1);
    yield* Deferred.succeed(go, undefined);
    yield* Fiber.join(waiting);
  }),
);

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
  "a database another program holds leaves the thread free: the write and a plain read wait on the writer, a snapshot read answers",
  () =>
    Effect.gen(function* () {
      const { sql, snapshot, count, file } = yield* numbers;
      const logs: Array<string> = [];
      yield* logging(
        logs,
        Effect.gen(function* () {
          const other = yield* heldByAnother(file);
          const plain = yield* Effect.forkChild(sql`INSERT INTO t VALUES (2)`);
          const queued = yield* Effect.forkChild(count);
          yield* TestClock.adjust(Duration.seconds(6));
          expect(plain.pollUnsafe()).toBeUndefined();
          expect(queued.pollUnsafe()).toBeUndefined();
          expect(logs.filter((l) => /held by another program/.test(l))).toHaveLength(1);
          // The daemon's thread is free: a read answers meanwhile.
          expect(yield* snapshot(count)).toBe(1);
          yield* TestClock.adjust(Duration.seconds(1));
          expect(logs.filter((l) => /held by another program/.test(l))).toHaveLength(1);
          other.exec("COMMIT");
          yield* TestClock.adjust(Duration.millis(100));
          yield* Fiber.join(plain);
          expect(yield* Fiber.join(queued)).toBe(2);
          expect(logs.filter((l) => /free again/.test(l))).toHaveLength(1);
        }),
      );
    }),
);

it.effect("a write interrupted while it waits for a held database gives its connection back", () =>
  Effect.gen(function* () {
    const { sql, count, file } = yield* numbers;
    const other = yield* heldByAnother(file);
    const waiting = yield* Effect.forkChild(sql`INSERT INTO t VALUES (2)`);
    yield* TestClock.adjust(Duration.millis(300));
    expect(waiting.pollUnsafe()).toBeUndefined();
    yield* Fiber.interrupt(waiting);
    other.exec("COMMIT");
    yield* sql`INSERT INTO t VALUES (3)`;
    expect(yield* count).toBe(2);
  }),
);

it.effect(
  "a transaction that meets a held database begins once it lets go, its body running once",
  () =>
    Effect.gen(function* () {
      const { sql, count, file } = yield* numbers;
      const other = yield* heldByAnother(file);
      let runs = 0;
      const transaction = yield* Effect.forkChild(
        sql.withTransaction(
          Effect.suspend(() => {
            runs++;
            return sql`INSERT INTO t VALUES (2)`;
          }),
        ),
      );
      yield* TestClock.adjust(Duration.seconds(6));
      expect(transaction.pollUnsafe()).toBeUndefined();
      expect(runs).toBe(0);
      other.exec("COMMIT");
      yield* TestClock.adjust(Duration.millis(100));
      yield* Fiber.join(transaction);
      expect(runs).toBe(1);
      expect(yield* count).toBe(2);
    }),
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

it.effect(
  "a database another program holds past 5 s reads as held from when the wait began, and free once it lets go, telling each change once",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      let changes = 0;
      const opened = yield* openDatabase(dir, 1, () => Effect.void, {
        heldChanged: Effect.sync(() => void changes++),
      });
      if (opened._tag !== "open") throw new Error(opened._tag);
      const other = yield* heldByAnother(path.join(dir, "arroxy.db"));
      const write = yield* Effect.forkChild(opened.sql`CREATE TABLE t (n INTEGER)`);
      yield* TestClock.adjust(Duration.millis(4900));
      expect(opened.heldSince()).toBeUndefined();
      expect(changes).toBe(0);
      yield* TestClock.adjust(Duration.millis(200));
      // The wait began at 0 on the test clock, in microseconds.
      expect(opened.heldSince()).toBe(0);
      expect(changes).toBe(1);
      yield* TestClock.adjust(Duration.seconds(1));
      expect(changes).toBe(1);
      other.exec("COMMIT");
      yield* TestClock.adjust(Duration.millis(100));
      yield* Fiber.join(write);
      expect(opened.heldSince()).toBeUndefined();
      expect(changes).toBe(2);
    }),
);

it.effect("a transaction whose commit fails leaves the connection usable", () =>
  Effect.gen(function* () {
    const { sql, snapshot, count } = yield* numbers;
    yield* sql`CREATE TABLE parent (id INTEGER PRIMARY KEY)`;
    yield* sql`CREATE TABLE child (p INTEGER REFERENCES parent (id) DEFERRABLE INITIALLY DEFERRED)`;
    const failed = yield* Effect.exit(sql.withTransaction(sql`INSERT INTO child VALUES (7)`));
    expect(failed._tag).toBe("Failure");
    // A transaction can begin only if the failed one ended.
    yield* sql.withTransaction(sql`INSERT INTO t VALUES (2)`);
    expect(yield* snapshot(count)).toBe(2);
  }),
);

it.effect("a write through a reserved connection is kept", () =>
  Effect.gen(function* () {
    const { sql, snapshot, count } = yield* numbers;
    yield* Effect.scoped(
      Effect.flatMap(sql.reserve, (conn) =>
        conn.executeUnprepared("INSERT INTO t VALUES (2)", [], undefined),
      ),
    );
    expect(yield* snapshot(count)).toBe(2);
  }),
);

// Two reads, the first stopped before its view is fixed while the second is read
// whole, then a commit: the first, fixed after it, holds the commit the second
// doesn't.
const readsAroundACommit = Effect.gen(function* () {
  const dir = yield* folder;
  const gate = yield* Deferred.make<void>();
  const reached = yield* Deferred.make<void>();
  let stopped = false;
  const opened = yield* openDatabase(dir, 1, () => Effect.void, {
    beforeFix: Effect.suspend(() => {
      if (stopped) return Effect.void;
      stopped = true;
      return Effect.andThen(Deferred.succeed(reached, undefined), Deferred.await(gate));
    }),
  });
  if (opened._tag !== "open") throw new Error(opened._tag);
  const { sql, snapshot } = opened;
  yield* sql`CREATE TABLE t (n INTEGER)`;
  yield* sql`INSERT INTO t VALUES (0)`;
  const read = snapshot(
    Effect.gen(function* () {
      const rows = yield* sql`SELECT n FROM t`;
      return { n: (rows[0] as { n: number }).n, label: yield* viewOf };
    }),
  );
  const first = yield* Effect.forkChild(read);
  yield* Deferred.await(reached);
  const second = yield* read;
  yield* sql`UPDATE t SET n = 1`;
  yield* Deferred.succeed(gate, undefined);
  return { first: yield* Fiber.join(first), second };
});

it.effect(
  "of two snapshots, the one fixed later is labelled with the larger view, though the other began first: a read that holds a commit the other misses is never labelled older",
  () =>
    Effect.gen(function* () {
      const { first, second } = yield* readsAroundACommit;
      expect([first.n, second.n]).toEqual([1, 0]);
      expect(first.label!).toBeGreaterThan(second.label!);
    }),
);
