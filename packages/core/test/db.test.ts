// The core's database as each start finds it (db.ts): copied before it
// migrates, migrated in one transaction.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Duration, Effect, Fiber, Logger, Scheduler } from "effect";
import type { SqlClient } from "effect/sql";
import { TestClock } from "effect/testing";
import { onTestFinished, vi } from "vitest";
import { tips } from "../src/migrations/tips.ts";
import { allMigrations, migrations, ON_CREATE_LIMIT, openDatabase } from "../src/db.ts";
import { fileOps } from "../src/files.ts";
import { linkProfiles } from "../src/migrations/link-profiles.ts";
import { offersWords, wordsOfOffers } from "../src/migrations/offers-words.ts";
import { pickedFolders } from "../src/migrations/picked-folders.ts";
import { postTurns } from "../src/migrations/post-turns.ts";
import { damage } from "./damage.ts";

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

// Bug: one such text stopped the upgrade at every start.  From the databases
// saved from two releases, the older with its offers still on the downloads' rows.
describe.each(["1.0.0", "1.2.2"])("the database saved from %s", (version) => {
  it.effect(
    "upgrades past texts of a download and its add that a drive damaged, taking each as never set and pausing what may then go another way, names their rows in the log, keeps the damaged texts in its copy and changes no other download; where it fails for another cause too, nothing is changed",
    () =>
      Effect.gen(function* () {
        const dir = yield* folder;
        fs.copyFileSync(
          path.join(import.meta.dirname, `captured/databases/${version}.db`),
          path.join(dir, "arroxy.db"),
        );
        const { user_version } = read(dir, "PRAGMA user_version")[0] as { user_version: number };
        const tasks =
          "SELECT id, add_key, input, choices, failure_code, want FROM tasks_tasks ORDER BY id";
        const adds =
          "SELECT key, inputs, choices, facts, repeats, want FROM tasks_adds ORDER BY key";
        const rows = (query: string) => read(dir, query) as Array<Record<string, string | null>>;
        const [tasksWere, addsWere] = [rows(tasks), rows(adds)];
        const failed = tasksWere.find((t) => t["failure_code"] !== null)!;
        const linkLost = tasksWere.find((t) => t["id"] !== failed["id"])!;
        const offer =
          version === "1.0.0" ? "offer = 'x', fetch_data = 'x'," : "unused_offer = 'x',";
        older(
          dir,
          `PRAGMA ignore_check_constraints = ON;
        UPDATE tasks_tasks SET input = '{"_tag' WHERE id = '${linkLost["id"]}';
        UPDATE tasks_tasks SET ${offer} input = 'x', choices = 'x', choices_at = 1, saved = 'x',
          rework = 'x', started_values = 'x', failure_params = 'x', covered = 'x'
          WHERE id = '${failed["id"]}';
        UPDATE tasks_adds SET inputs = 'x', choices = 'x', choices_at = 1, saved = 'x', facts = 'x',
          repeats = 'x' WHERE key = '${failed["add_key"]}';
        CREATE TABLE picked_folders (x)`,
        );
        const damaged = [rows(tasks), rows(adds)];
        const logs: Array<string> = [];
        const upgrade = logging(logs, Effect.scoped(openDatabase(dir, 1, () => Effect.void)));
        // A table the last migration makes is already there.
        expect((yield* upgrade)._tag).toBe("failed");
        expect(logs.join("\n")).toMatch(/migration_failed.*picked_folders/s);
        expect([rows(tasks), rows(adds)]).toEqual(damaged);
        expect(read(dir, "PRAGMA user_version")).toEqual([{ user_version }]);
        older(dir, "DROP TABLE picked_folders");
        const opened = yield* upgrade;
        expect(opened._tag).toBe("open");
        expect(rows(tasks)).toEqual(
          tasksWere.map((t) =>
            t === failed
              ? {
                  ...t,
                  input: '{"_tag":"link","url":""}',
                  choices: "{}",
                  failure_code: "engine_error",
                  want: "paused",
                }
              : t,
          ),
        );
        expect(rows(adds)).toEqual(
          addsWere.map((a) =>
            a["key"] === failed["add_key"]
              ? { ...a, inputs: "[]", choices: "{}", facts: "{}", repeats: "[]", want: "paused" }
              : a,
          ),
        );
        const copy = (query: string) =>
          read(dir, query, `backups/arroxy-schema-${user_version}.db`);
        expect([copy(tasks), copy(adds)]).toEqual(damaged);
        const told = logs.filter((l) => l.startsWith("damaged_texts_replaced"));
        expect(told).toHaveLength(1);
        for (const named of [failed["id"], failed["add_key"], `${linkLost["id"]}: input`])
          expect(told[0]).toContain(named);
      }),
  );
});

// Bug: 1.3's own indexes read an add's facts, so where a drive damaged them
// after 1.3 had made its database, no later upgrade could replace them, and one
// that reads them would have stopped at every start.
it.effect(
  "the database saved from 1.3.0, an add's facts damaged since, takes an upgrade that reads every add, the facts replaced and the add paused",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const saved = path.join(import.meta.dirname, "captured/databases/1.3.0.db");
      fs.copyFileSync(saved, path.join(dir, "arroxy.db"));
      const facts = '{"lookUp":1,"damaged":"here"}';
      const [{ key }] = read(dir, "SELECT min(key) AS key FROM tasks_adds") as [{ key: string }];
      older(dir, `UPDATE tasks_adds SET facts = '${facts}' WHERE key = '${key}'`);
      damage(dir, facts);
      // A later release's, which SQLite checks every add for.
      const later = migrations as Array<ReadonlyArray<string>>;
      later.push(["ALTER TABLE tasks_adds ADD COLUMN later TEXT CHECK (later IS NULL)"]);
      yield* Effect.addFinalizer(() => Effect.sync(() => void later.pop()));
      const opened = yield* Effect.scoped(openDatabase(dir, 1, () => Effect.void));
      expect(opened._tag).toBe("open");
      expect(read(dir, `SELECT facts, want FROM tasks_adds WHERE key = '${key}'`)).toEqual([
        { facts: "{}", want: "paused" },
      ]);
    }),
);

it.effect(
  "the database saved from 1.3.1, a finished download's reason for having no transcript damaged since, takes the upgrade and keeps the reason, without its details",
  () =>
    Effect.gen(function* () {
      const dir = yield* folder;
      const saved = path.join(import.meta.dirname, "captured/databases/1.3.1.db");
      fs.copyFileSync(saved, path.join(dir, "arroxy.db"));
      older(
        dir,
        `PRAGMA ignore_check_constraints = ON;
        INSERT INTO library_transcript_checks (result, reason, at, failure)
        SELECT min(id), 'failed', 1, '{"co' FROM library_results`,
      );
      const opened = yield* Effect.scoped(openDatabase(dir, 1, () => Effect.void));
      expect(opened._tag).toBe("open");
      expect(read(dir, "SELECT reason, failure FROM library_transcript_checks")).toEqual([
        { reason: "failed", failure: null },
      ]);
    }),
);

// An upgrade that adds a column to the items or to the lists' entries has every
// catalog read again.  The list is hand-written: no saved database holds one.
describe.each(["1.0.0", "1.2.2", "1.3.0"])("the database saved from %s", (version) => {
  it.effect(
    "upgrades past a damaged catalog of an item, which keeps its title, and of a list's entry, and changes no other of either",
    () =>
      Effect.gen(function* () {
        const dir = yield* folder;
        fs.copyFileSync(
          path.join(import.meta.dirname, `captured/databases/${version}.db`),
          path.join(dir, "arroxy.db"),
        );
        const items = "SELECT id, link, json(catalog) AS catalog FROM library_items ORDER BY id";
        const entries =
          "SELECT id, title, json(catalog) AS catalog FROM library_entries ORDER BY id";
        older(
          dir,
          `INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
          VALUES ('fixture', 'q004', 'playlist', 0, 0, 1);
        INSERT INTO library_entries (id, list_site, list_id, leads_site, leads_id, is_list,
          recorded, title, catalog, first_listed) VALUES
          ('e1', 'fixture', 'q004', 'fixture', 'q001', 0, 1, 'One', '{"artist":"A"}', 1),
          ('e2', 'fixture', 'q004', 'fixture', 'q002', 0, 2, 'Two', '{"artist":"B"}', 1)`,
        );
        const [itemsWere, entriesWere] = [read(dir, items), read(dir, entries)];
        older(
          dir,
          `PRAGMA ignore_check_constraints = ON;
        UPDATE library_items SET catalog = '{"tit' WHERE id = 'q002';
        UPDATE library_entries SET catalog = '{"art' WHERE id = 'e1'`,
        );
        const logs: Array<string> = [];
        const opened = yield* logging(logs, Effect.scoped(openDatabase(dir, 1, () => Effect.void)));
        expect(opened._tag).toBe("open");
        expect(read(dir, items)).toEqual(itemsWere);
        expect(read(dir, entries)).toEqual(
          entriesWere.map((e, i) => (i === 0 ? { ...(e as object), catalog: "{}" } : e)),
        );
        expect(logs.filter((l) => l.startsWith("damaged_texts_replaced")).join()).toMatch(
          /library_items fixture q002: catalog\s+library_entries e1: catalog/,
        );
      }),
  );
});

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

// A folder on two volumes let a removal send another result's file of the same
// name to the trash: each looked for the file's other owners on its own volume.
it("an upgrade gives each folder picked in the Flatpak a volume of its own and takes every place in it along, and leaves a file picked alone and other drives as they were", () => {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
  const run = (statements: ReadonlyArray<string>) => statements.forEach((s) => db.exec(s));
  run(migrations.slice(0, migrations.indexOf(pickedFolders)).flat());
  run([
    `INSERT INTO host_volumes (key, mount, seen_at) VALUES ('v_1', '/', 5), ('v_4', '/run/flatpak/doc', 7)`,
    `INSERT INTO library_results (id, item_site, item_id, kind, part_copy, library_type, made, volume, stem, root, root_volume)
     VALUES ('r_1', 's', '1', 'video', 0, 'video', 1, 'v_4', 'a1/My Stick/Shows/One', 'a1/My Stick', 'v_4'),
       ('r_2', 's', '2', 'video', 0, 'video', 1, 'v_4', 'b2/song', NULL, NULL),
       ('r_3', 's', '3', 'video', 0, 'video', 1, 'v_1', 'a1/My Stick/One', NULL, NULL)`,
    `INSERT INTO library_files (result, output, path, volume, size, hash, mtime)
     VALUES ('r_1', 'media', 'a1/My Stick/Shows/One.mp4', 'v_4', 1, 'h', 1), ('r_1', 'thumbnail', 'c3/Else/One.jpg', 'v_4', 1, 'h', 1),
       ('r_2', 'media', 'b2/song.mp3', 'v_4', 1, 'h', 1), ('r_3', 'media', 'a1/My Stick/One.mp4', 'v_1', 1, 'h', 1)`,
    `INSERT INTO library_making_files (task, source, volume, dest, hash, size, placeholder, was)
     VALUES ('t', 'a1/My Stick/.arroxy-t/x', 'v_4', 'a1/My Stick/Two.mp4', 'h', 1, 0, NULL)`,
    `INSERT INTO library_files (result, output, path, volume, size, hash, mtime)
     VALUES ('r_1', 'subtitles', '../../../flatpak/doc/a1/My Stick/One.srt', 'v_4', 1, 'h', 1)`,
    `INSERT INTO library_delivering (task, epoch, request)
     VALUES ('t', 1, '{"to":"result","work":{"volume":"v_4","within":"a1/My Stick/.arroxy-t"},"files":[]}'), ('u', 1, 'no JSON')`,
    `INSERT INTO library_nearby (from_volume, from_within, to_volume, to_within, except_within)
     VALUES ('v_4', 'a1/My Stick', 'v_4', 'c3/Else/Shows', 'a1/My Stick/One.mp4')`,
    `INSERT INTO tasks_work_folders (volume, path, made_by, moving) VALUES ('v_4', 'a1/My Stick/.arroxy-t', 'x', NULL),
       ('v_4', 'a1/My Stick/.arroxy-u', 'x', '{"folder":"/f","to":"a1/My Stick/Shows/.arroxy-u"}'),
       ('v_4', 'a1/My Stick/.arroxy-w', 'x', '{"folder":"/f","to":"c3/Else/.arroxy-w"}'),
       ('v_4', 'a1/My Stick/.arroxy-x', 'x', '{"folder":"/f"}')`,
  ]);
  run(pickedFolders);
  const all = (q: string) =>
    db
      .prepare(q)
      .all()
      .map((r) => Object.values(r));
  const on = new Map(all("SELECT key, mount FROM host_volumes") as Array<[string, string]>);
  expect(on.size).toBe(4);
  const place = ([key, at]: ReadonlyArray<unknown>) =>
    at === null ? null : [on.get(key as string), at];
  const stick = "/run/flatpak/doc/a1/My Stick";
  expect(all("SELECT volume, path FROM library_files ORDER BY rowid").map(place)).toEqual([
    [stick, "Shows/One.mp4"],
    ["/run/flatpak/doc/c3/Else", "One.jpg"],
    ["/run/flatpak/doc", "b2/song.mp3"],
    ["/", "a1/My Stick/One.mp4"],
    ["/run/flatpak/doc", "../../../flatpak/doc/a1/My Stick/One.srt"],
  ]);
  const work = "request ->> '$.work.volume', request ->> '$.work.within'";
  expect(all(`SELECT ${work} FROM library_delivering WHERE task = 't'`).map(place)).toEqual([
    [stick, ".arroxy-t"],
  ]);
  expect(
    all(
      "SELECT from_volume, except_within, to_volume, to_within, from_within FROM library_nearby",
    ).flatMap((r) => [place(r), place(r.slice(2)), r[4]]),
  ).toEqual([[stick, "One.mp4"], ["/run/flatpak/doc/c3/Else", "Shows"], ""]);
  expect(all("SELECT volume, stem FROM library_results ORDER BY id").map(place)).toEqual([
    [stick, "Shows/One"],
    ["/run/flatpak/doc", "b2/song"],
    ["/", "a1/My Stick/One"],
  ]);
  expect(all("SELECT root_volume, root FROM library_results ORDER BY id").map(place)).toEqual([
    [stick, ""],
    null,
    null,
  ]);
  expect(all("SELECT volume, dest FROM library_making_files").map(place)).toEqual([
    [stick, "Two.mp4"],
  ]);
  expect(all("SELECT source, was FROM library_making_files")).toEqual([[".arroxy-t/x", null]]);
  const works = all("SELECT volume, path, moving FROM tasks_work_folders ORDER BY path");
  expect(works.map(place)).toEqual(
    [".arroxy-t", ".arroxy-u", ".arroxy-w", ".arroxy-x"].map((at) => [stick, at]),
  );
  // Of those a rename was under way for: within the folder it may be done,
  // from one folder to another it never is.
  expect(works.map((w) => JSON.parse((w[2] as string | null) ?? "null"))).toEqual([
    null,
    { folder: "/f", to: "Shows/.arroxy-u" },
    { folder: "/f" },
    { folder: "/f" },
  ]);
  expect(
    all("SELECT volume, point FROM host_mount_points").map(([k, p]) => on.get(k as string) === p),
  ).toEqual([true, true]);
});

// Someone who updates isn't told of what they do every day, and what an
// update brought is New only to who came from before it.
it.each([
  ["used before", true, "1.2.2", ["agent", "several_links", "shortcut", "start_time"]],
  ["new", false, null, []],
] as const)(
  "the tips come to a database %s with what it holds of the features used, a damaged text telling nothing, and the version it came from",
  (_, before, version, used) => {
    const at = migrations.indexOf(tips);
    const db = new DatabaseSync(":memory:");
    for (const s of migrations.slice(0, at).flat()) db.exec(s);
    if (before)
      db.exec(`INSERT INTO settings_devices (id, name, active_profile)
          VALUES ('d', 'This computer', 'builtin.1080p');
        UPDATE host_heartbeat SET told_version = '1.2.2';
        INSERT INTO tasks_adds (key, inputs, profile, facts, client, added, start_at) VALUES
          ('a', '[{"_tag":"link","url":"https://a.example/1"},{"_tag":"link","url":"https://a.example/2"}]',
            'builtin.1080p', '{"from":"hotkey"}', 'shell', 1, NULL),
          ('b', '[{"_tag":"link","url":"https://a.example/3"}]', 'builtin.1080p', '{}', 'mcp', 2, 9);
        -- One whose texts a drive damaged, which SQLite refuses to read as JSON.
        PRAGMA ignore_check_constraints = 1;
        INSERT INTO tasks_adds (key, inputs, profile, facts, client, added)
          VALUES ('0', '[{"_t', 'builtin.1080p', '{"fr', 'renderer', 3);
        PRAGMA ignore_check_constraints = 0`);
    for (const s of migrations[at]!) db.exec(s);
    expect(db.prepare("SELECT version, first_day FROM tips_since").all()).toEqual([
      { version, first_day: null },
    ]);
    expect(
      db
        .prepare("SELECT tip FROM tips WHERE used = 1 ORDER BY tip")
        .all()
        .map((r) => r["tip"]),
    ).toEqual(used);
    db.close();
  },
);

describe.each(["1.0.0", "1.3.1"])("the database saved from %s", (version) => {
  it.effect(
    "keeps what a site closed closed until the same time, for the same ones, subtitles and pictures refused apart until the later, each account's last hour and a downloader's own allowance",
    () =>
      Effect.gen(function* () {
        const dir = yield* folder;
        fs.copyFileSync(
          path.join(import.meta.dirname, `captured/databases/${version}.db`),
          path.join(dir, "arroxy.db"),
        );
        const S = 1_000_000;
        // A download asked whether this is a bot, and one refused without a why.
        const waiting = (site: string, bot: object) =>
          `'${JSON.stringify({
            why: "connection",
            tried: [{ engine: "yt-dlp", identity: "anonymous", answer: "turned_away", ...bot }],
            wait: {
              held: true,
              tools: {},
              route: "direct",
              rounds: 0,
              stamp: 11,
              pace: {
                last: S,
                at: 1801 * S,
                waits: 2,
                key: `again:turned_away:${site}:direct:yt-dlp`,
              },
            },
          })}'`;
        const [botWait, plainWait] = [waiting("tiktok", { bot: true }), waiting("x", {})];
        older(
          dir,
          `DELETE FROM sites_cooldowns; DELETE FROM sites_account_starts;
            INSERT INTO sites_cooldowns
              (site, route, identity, request, downloader, since, until, stamp, blocked) VALUES
              ('vimeo', 'direct', NULL, NULL, NULL, ${S}, ${900 * S}, 5, 1),
              ('youtube', 'http://p:1', 'anonymous', NULL, NULL, ${S}, ${901 * S}, 6, 0),
              ('youtube', 'direct', 'signed_in', NULL, NULL, 0, ${7200 * S}, 7, 0),
              ('youtube', 'direct', NULL, 'subtitles', NULL, ${2 * S}, ${800 * S}, 8, 0),
              ('youtube', 'direct', NULL, 'thumbnail', NULL, ${3 * S}, ${950 * S}, 9, 0),
              ('youtube', 'direct', NULL, NULL, 'cobalt', ${S}, ${600 * S}, 10, 0);
            INSERT INTO sites_account_starts (site, at) VALUES
              ('youtube', 11), ('youtube', 12), ('pixiv', 13);
            DELETE FROM sites_identities;
            INSERT INTO sites_identities (task, epoch, item, identity, at, why) VALUES
              ('bot', 1, 'i', 'signed_in', 1, ${botWait}),
              ('plain', 1, 'i', 'signed_in', 1, ${plainWait});
            PRAGMA ignore_check_constraints = 1;
            INSERT INTO sites_identities (task, epoch, item, identity, at, why)
              VALUES ('damaged', 1, 'i', 'signed_in', 1, '{"wh');
            PRAGMA ignore_check_constraints = 0`,
        );
        const opened = yield* logging([], Effect.scoped(openDatabase(dir, 1, () => Effect.void)));
        expect(opened._tag).toBe("open");
        expect(
          read(
            dir,
            `SELECT g.site, g.route, coalesce(a.site, g.account) AS account, g.extras, g.why,
                g.since / ${S} AS since, g.until / ${S} AS until, g.wait / ${S} AS wait, g.stamp, g.resets
              FROM sites_gates g LEFT JOIN sites_accounts a ON a.id = g.account
              ORDER BY g.stamp`,
          ),
        ).toEqual(
          [
            ["vimeo", "direct", null, 0, "blocked", 1, 900, 899, 5, 0],
            ["youtube", "http://p:1", "anonymous", 0, "slow_down", 1, 901, 900, 6, 0],
            ["youtube", "direct", "youtube", 0, "slow_down", 0, 7200, 7200, 7, 1],
            ["youtube", "direct", null, 1, "slow_down", 3, 950, 947, 9, 0],
            ["tiktok", "direct", "anonymous", 0, "bot_check", 1, 1801, 7200, 11, 0],
          ].map(([site, route, account, extras, why, since, until, wait, stamp, resets]) => ({
            site,
            route,
            account,
            extras,
            why,
            since,
            until,
            wait,
            stamp,
            resets,
          })),
        );
        expect(
          read(
            dir,
            `SELECT s.site, a.site AS account, s.at FROM sites_starts s
              JOIN sites_accounts a ON a.id = s.account ORDER BY s.at`,
          ),
        ).toEqual([
          { site: "youtube", account: "youtube", at: 11 },
          { site: "youtube", account: "youtube", at: 12 },
          { site: "pixiv", account: "pixiv", at: 13 },
        ]);
        // The limits start clean: what Go easy on sites was set to is gone.
        expect(read(dir, "SELECT value FROM settings_values WHERE key = 'gentle'")).toEqual([]);
        expect(read(dir, "SELECT downloader, until FROM sites_cooldowns")).toEqual([
          { downloader: "cobalt", until: 600 * S },
        ]);
      }),
  );
});

// Bug: up to 1.3.3 the files of a list's post took their places by where they are
// in the post alone.  Hand-written, as no saved database holds a list.
it("an upgrade gives the files of a list's posts that hold several the places a new list gives them, after their post's, a Reversed list's too, and moves nothing else", () => {
  const db = new DatabaseSync(":memory:", { enableForeignKeyConstraints: false });
  const run = (statements: ReadonlyArray<string>) => statements.forEach((s) => db.exec(s));
  run(migrations.slice(0, migrations.indexOf(postTurns)).flat());
  const middle = (link: number) => link * 2 ** 32 + 2 ** 31;
  for (const [id, kind] of [
    ["profile", "gallery"],
    ["post", "post"],
    ["playlist", "playlist"],
  ])
    db.exec(`INSERT INTO library_lists (site, id, kind, changes, newest_first, first_listed)
      VALUES ('s', '${id}', '${kind}', 0, 0, 1)`);
  // `via`: the entry that led to its list, '' for the add's own.
  const decided = (
    add: string,
    e: string,
    list: string,
    via: string,
    at: number,
    turn?: number,
  ) => {
    db.exec(`INSERT INTO tasks_decisions (add_key, entry, list_site, list_id, leads_site, leads_id,
        is_list, link, walk_task, via, walk_epoch, at, decision, task, position, kind)
      VALUES ('${add}', '${e}', 's', '${list}', 's', '${e}', ${turn === undefined ? 1 : 0}, 'l', 'w',
        '${via}', 1, 1, 'kept', ${turn === undefined ? "NULL" : `'${add} ${e}'`}, ${at}, 'video')`);
    if (turn !== undefined)
      db.exec(`INSERT INTO tasks_tasks (id, add_key, input, pin, added, turn_order)
        VALUES ('${add} ${e}', '${add}', '{}', 1, 1, ${turn})`);
  };
  for (const [add, link, way] of [
    ["first", 0, 1],
    ["reversed", 7, -1],
  ] as const) {
    decided(add, "v1", "profile", "", 1, middle(link) + way * 2048);
    decided(add, "post", "profile", "", 40);
    decided(add, "a", "post", "post", 1, middle(link) + way * 2048);
    decided(add, "b", "post", "post", 2, middle(link) + way * 2 * 2048);
    decided(add, "v41", "profile", "", 41, middle(link) + way * 41 * 2048);
    decided(add, "playlist", "profile", "", 42);
    decided(add, "c", "playlist", "playlist", 1, middle(link) + way * 2048);
  }
  // A post pasted by itself is its add's own list.
  decided("alone", "a", "post", "", 1, middle(0) + 2048);
  // One of a file its add decided before, whose place was made another way.
  decided("older", "post", "profile", "", 40);
  decided("older", "a", "post", "post", 1, 1);
  run(postTurns);
  const places = (add: string, link: number) =>
    Object.fromEntries(
      (
        db
          .prepare("SELECT id, turn_order AS at FROM tasks_tasks WHERE add_key = ?")
          .all(add) as Array<{ id: string; at: number }>
      ).map((t) => [t.id.slice(add.length + 1), t.at - middle(link)]),
    );
  const after = (at: number, file: number) => at * 2048 + 1024 + file;
  expect(places("first", 0)).toEqual({
    v1: 2048,
    a: after(40, 1),
    b: after(40, 2),
    v41: 41 * 2048,
    c: 2048,
  });
  expect(places("reversed", 7)).toEqual({
    v1: -2048,
    a: after(-40, 1),
    b: after(-40, 2),
    v41: -41 * 2048,
    c: -2048,
  });
  expect(places("alone", 0)).toEqual({ a: 2048 });
  expect(places("older", 0)).toEqual({ a: 1 - middle(0) });
});

// While a release leaves out what makes texts (db.ts, `migrations`).
it.runIf(migrations.length < allMigrations.length)(
  "a database a release wrote goes on in a core that makes texts, with where a file was left and the person's own files as they were, and has what a new one has",
  () => {
    const folder = () => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-db-"));
    const [dir, fresh] = [folder(), folder()];
    const opened = (at: string, asRelease: boolean) =>
      Effect.scoped(openDatabase(at, 1, () => Effect.void, { asRelease }));
    const inside = <A>(at: string, read: (db: DatabaseSync) => A): A => {
      const db = new DatabaseSync(path.join(at, "arroxy.db"));
      try {
        return read(db);
      } finally {
        db.close();
      }
    };
    const schema = (db: DatabaseSync) =>
      db
        .prepare(
          "SELECT type, name, sql FROM sqlite_schema WHERE name NOT LIKE 'sqlite_%' ORDER BY name",
        )
        .all();
    const held = (db: DatabaseSync) => [
      db.prepare("SELECT id, path, volume, opened FROM library_found").all(),
      db.prepare("SELECT found, at, played, read FROM play_places").all(),
      db.prepare("SELECT found, source, text, of FROM library_transcripts").all(),
    ];
    return Effect.gen(function* () {
      expect((yield* opened(dir, true))._tag).toBe("open");
      const before = inside(dir, (db) => {
        db.exec(`INSERT INTO library_found (id, folder, volume, path, kind, size, mtime, since, opened, seen_in)
          VALUES ('f_1', NULL, 'v', 'films/a.mp4', 'video', 5, 6, 7, 8, 1);
          INSERT INTO play_places (found, at, played, read) VALUES ('f_1', 61000, 8, 9);
          INSERT INTO library_transcripts (found, source, language, in_spoken_language, made_by, made, current, text, times)
          VALUES ('f_1', 'file', 'en', 1, '{}', 9, 1, 'Hello', x'00')`);
        return held(db);
      });
      expect((yield* opened(dir, false))._tag).toBe("open");
      expect((yield* opened(fresh, false))._tag).toBe("open");
      expect(inside(dir, held)).toEqual(before);
      expect(inside(dir, schema)).toEqual(inside(fresh, schema));
      // And back in the release it is a newer one's, which is said and changes nothing.
      expect(yield* opened(dir, true)).toMatchObject({ failure: { code: "database_newer" } });
    }).pipe(Effect.runPromise);
  },
);
