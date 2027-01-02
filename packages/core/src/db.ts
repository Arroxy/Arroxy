// The core's database: created whole or not at all, copied before each
// migration, migrated in one transaction.  Its schema version is SQLite's
// `user_version` alone, set in the transaction that migrates to it and
// read at start before any SQL parses the schema, so an older core reads a
// newer database as newer even when its SQL is newer than that core's
// SQLite.  The copies from the last three migrations are kept, each named
// by the schema version it holds, and a release that fixes a migration's
// mistake repairs from that copy.  Why: a migration that fails changes
// nothing and leaves the daemon failed (boot.ts), one that commits a
// mistake must never cost the library, and no user restores by hand.
//
// Another program may hold the database's write lock.  `node:sqlite`'s own
// wait for it holds the thread and so every client, so no connection waits
// in SQLite (busy timeout 0): a statement that meets the lock is tried
// again on the Effect clock every 100 ms, with no limit, and only its fiber
// waits, interruptibly, a transaction's `BEGIN` included.  The thread stays
// free; but the writer is one connection, so every statement on it, plain
// reads outside a `snapshot` too, queues behind the one that waits, while
// snapshot reads answer.  Only a statement outside a transaction is tried
// again, an outermost `BEGIN IMMEDIATE` or an autocommit statement, since
// a busy answer applied nothing; after a `BEGIN IMMEDIATE` nothing in WAL
// mode answers busy, so a statement inside a transaction never waits.  A
// reader waits the same way for its view to be fixed.  The start waits
// for the lock too, up to `UNTIL_FREE`.

import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { SqliteClient } from "@effect/sql-sqlite-node";
import {
  Cause,
  Clock,
  Context,
  Data,
  Duration,
  Effect,
  Exit,
  Option,
  References,
  Schedule,
  Scope,
  Semaphore,
} from "effect";
import { Reactivity } from "effect/reactivity";
import { SqlClient, type SqlError, Statement } from "effect/sql";
import type { Connection } from "effect/sql/SqlConnection";
import { isBusy, isFull, sqliteCode } from "@arroxy/os/lock";
import { oweWhole, writeWhole } from "./erase.ts";
import { accountAnswers } from "./migrations/account-answers.ts";
import { accountTries } from "./migrations/account-tries.ts";
import { alone } from "./migrations/alone.ts";
import { appearance } from "./migrations/appearance.ts";
import { askMarks } from "./migrations/ask-marks.ts";
import { betterTold } from "./migrations/better-told.ts";
import { colours } from "./migrations/colours.ts";
import { damagedWords, dropUnguarded } from "./migrations/damaged-words.ts";
import { chooseOrder } from "./migrations/choose-order.ts";
import { englishTitles } from "./migrations/english-titles.ts";
import { unsaid } from "./migrations/unsaid.ts";
import { failing } from "./migrations/failing.ts";
import { downloadsSide } from "./migrations/downloads-side.ts";
import { sidebar } from "./migrations/sidebar.ts";
import { feedbackSent } from "./migrations/feedback-sent.ts";
import { fewOfMany } from "./migrations/few-of-many.ts";
import { first } from "./migrations/first.ts";
import { reset } from "./migrations/front-reset.ts";
import { driveErrors } from "./migrations/drive-errors.ts";
import { glass } from "./migrations/glass.ts";
import { linkItems } from "./migrations/link-items.ts";
import { linkProfiles } from "./migrations/link-profiles.ts";
import { links } from "./migrations/links.ts";
import { lookUps } from "./migrations/look-ups.ts";
import { movedWork } from "./migrations/moved-work.ts";
import { offers } from "./migrations/offers.ts";
import { offersWords } from "./migrations/offers-words.ts";
import { oldFiles } from "./migrations/old-files.ts";
import { paces } from "./migrations/paces.ts";
import { postTurns } from "./migrations/post-turns.ts";
import { pickedFolders } from "./migrations/picked-folders.ts";
import { removedShown } from "./migrations/removed-shown.ts";
import { proofCounts } from "./migrations/proof-counts.ts";
import { reportsWords } from "./migrations/reports-words.ts";
import { namesSite } from "./migrations/names-site.ts";
import { searches } from "./migrations/searches.ts";
import { second } from "./migrations/second.ts";
import { speedLimits } from "./migrations/speed-limits.ts";
import { startScans } from "./migrations/start-scans.ts";
import { startTimes } from "./migrations/start-times.ts";
import { standing } from "./migrations/standing.ts";
import { descriptions } from "./migrations/descriptions.ts";
import { subtitleAsks } from "./migrations/subtitle-asks.ts";
import { subtitleBatches } from "./migrations/subtitle-batches.ts";
import { extensionSignIns } from "./migrations/extension-sign-ins.ts";
import { terms } from "./migrations/terms.ts";
import { termsByClient } from "./migrations/terms-by-client.ts";
import { tips } from "./migrations/tips.ts";
import { folders } from "./migrations/folders.ts";
import { gates } from "./migrations/gates.ts";
import { listFiles } from "./migrations/list-files.ts";
import { quickProfiles } from "./migrations/quick-profiles.ts";
import { news } from "./migrations/news.ts";
import { reading } from "./migrations/reading.ts";
import { telegram } from "./migrations/telegram.ts";
import { webhook } from "./migrations/webhook.ts";
import { texts } from "./migrations/texts.ts";
import { transcriptWork } from "./migrations/transcript-work.ts";
import { unkeyed } from "./migrations/unkeyed.ts";
import { waitingLinks } from "./migrations/waiting-links.ts";
import { words } from "./migrations/words.ts";
import { offInRelease } from "@arroxy/contract/areas";
import { replaceDamagedTexts } from "./damaged-texts.ts";
import { randomId } from "./ids.ts";
import { STARTING_PROFILE } from "./shipped.ts";
import type { Micros } from "./time.ts";
import { dataFolderFiles as files, isFull as isDriveFull } from "./files.ts";

// Each migration's statements, in order.  A database holds the first
// `user_version` of them.  **A migration a release shipped never changes:**
// a user's database ran it as it was, so fix a mistake with a new
// migration.  A change to the schema is a new migration, appended here; only
// one no release has shipped yet may still be edited.
// test/captured/databases holds each release's database and the hash of
// each migration it ran, which fail an edit; a release saves its own before
// its tag, or its build is refused (scripts/saved-databases.ts).
const shipped: ReadonlyArray<ReadonlyArray<string>> = [
  first,
  second,
  appearance,
  colours,
  words,
  glass,
  links,
  unkeyed,
  offers,
  accountTries,
  betterTold,
  reset,
  speedLimits,
  startTimes,
  askMarks,
  accountAnswers,
  driveErrors,
  oldFiles,
  reportsWords,
  failing,
  lookUps,
  linkProfiles,
  fewOfMany,
  linkItems,
  startScans,
  waitingLinks,
  downloadsSide,
  feedbackSent,
  removedShown,
  movedWork,
  offersWords,
  pickedFolders,
  transcriptWork,
  damagedWords,
  englishTitles,
  standing,
  searches,
  namesSite,
  unsaid,
  tips,
  subtitleAsks,
  subtitleBatches,
  descriptions,
  folders,
  gates,
  proofCounts,
  listFiles,
  alone,
  terms,
  paces,
  postTurns,
  reading,
  sidebar,
  termsByClient,
  quickProfiles,
  chooseOrder,
  telegram,
  news,
  webhook,
  extensionSignIns,
];
/** What a core with every area on runs: a release's, then what no release keeps yet. */
export const allMigrations: ReadonlyArray<ReadonlyArray<string>> = [...shipped, texts];
/** What a release runs: what makes texts waits until one turns that on (contract, areas.ts). */
export const migrations = offInRelease.includes("speech") ? shipped : allMigrations;
export const SCHEMA = migrations.length;
// The last schema of a version that only freed what it deleted
// (`secure_delete`), 1.2.0's to 1.2.2's.
const FREED_ONLY = 15;
const KEEP_BACKUPS = 3;

const drivePuts = Semaphore.makeUnsafe(1);
/**
 * Runs `write` in a transaction of its own whose commit is on the drive once
 * this answers, which every other commit may not be for a while (`open`): for
 * a write that says where the only copy of a file is, before the file it
 * replaces goes.
 */
export const putOnDrive = <A, E, R>(sql: SqlClient.SqlClient, write: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    // macOS keeps a plain flush in the drive's own memory.
    Effect.andThen(
      sql`PRAGMA synchronous = FULL`.unprepared,
      sql`PRAGMA fullfsync = ON`.unprepared,
    ),
    () => sql.withTransaction(write),
    () =>
      Effect.ignore(
        Effect.andThen(
          sql`PRAGMA synchronous = NORMAL`.unprepared,
          sql`PRAGMA fullfsync = OFF`.unprepared,
        ),
      ),
  ).pipe(drivePuts.withPermits(1));

// Removes from `backups` the database copies older than those of the last
// three migrations, newest by the schema version each holds, `made` the one of
// the migration just done, whatever its version; any other file there stays.
// Only once a migration has committed, since one that fails must cost no copy;
// what it can't remove waits for the next.
const keepLastCopies = (backups: string, made: string) =>
  Effect.gen(function* () {
    const others = (yield* files.readdir(backups))
      .filter((f) => /^arroxy-schema-\d+\.db$/.test(f) && f !== made)
      .toSorted((a, b) => Number(/\d+/.exec(b)?.[0]) - Number(/\d+/.exec(a)?.[0]));
    for (const f of others.slice(KEEP_BACKUPS - 1)) yield* files.remove(path.join(backups, f));
  });

export type BootFailure =
  | { readonly code: "database_newer"; readonly params: { readonly schema: number } }
  | {
      readonly code: "migration_failed";
      readonly params: { readonly schema: number; readonly backup: string };
    }
  | {
      readonly code: "no_room";
      readonly params: { readonly path: string; readonly missing: number };
    };

const open = (filename: string) =>
  Effect.gen(function* () {
    const sql = yield* SqliteClient.make({ filename, busyTimeout: 0 });
    yield* sql.unsafe("PRAGMA foreign_keys = ON");
    // **The database runs in WAL mode with `synchronous = NORMAL`:** SQLite
    // syncs the log at checkpoints, not at each commit.  Why: `node:sqlite`
    // is synchronous, so a commit's fsync, about 8 ms on a CI runner and as
    // much on an ordinary Windows PC or hard disk, stalls the whole daemon,
    // for seconds over a long list walk.  A crash or a kill loses nothing;
    // only a power loss or an OS crash can roll back the last commits, and
    // the worst case is a file moved into its folder whose record rolled
    // back, which the next delivery names around: a duplicate file, never a
    // lost download.
    yield* sql.unsafe("PRAGMA synchronous = NORMAL");
    // What is deleted, such as an account's cookies, is overwritten in the
    // file, not only freed there; `erase.ts` does so for what that leaves.
    yield* sql.unsafe("PRAGMA secure_delete = ON");
    return sql;
  }).pipe(Effect.provide(Reactivity.layer));

// How long a start waits for another program to let go of the database,
// and how often it asks.
const RETRY = Duration.millis(100);
const UNTIL_FREE = Schedule.spaced(RETRY).pipe(Schedule.upTo({ duration: "5 seconds" }));
// How long a statement waits before the core logs that another program
// holds the database and shows it in the core's record, as Host's
// `database_held` notice, while the wait lasts.  The core keeps waiting, as
// it does at a start, where such a hold never stops the daemon answering.
// The limit: an exclusive hold (another program's `locking_mode=EXCLUSIVE`,
// WAL recovery, a Windows whole-file lock) blocks the core's reads too, so
// no client can be shown the notice then; the log still records it.
const HELD_AFTER = 5000;

// Waits out a busy database (see the top).  One episode spans every
// statement waiting at once: it is logged once as held and once as over.
interface Wait {
  // When the wait that crossed `HELD_AFTER` began, while it lasts.  Kept in
  // memory from the wall clock (`Clock`), never the stamp clock: nothing here touches the writer.
  readonly heldSince: () => Micros | undefined;
  readonly retrying: <A>(
    run: Effect.Effect<A, SqlError.SqlError>,
  ) => Effect.Effect<A, SqlError.SqlError>;
}
const makeWait = (heldChanged: Effect.Effect<void>): Wait => {
  let held = false;
  let since: Micros | undefined;
  let waiters = 0;
  // Runs `run` again every `RETRY` until it is not busy; built once a
  // statement met the lock.
  const waitOut = <A>(
    run: Effect.Effect<A, SqlError.SqlError>,
    start: number,
  ): Effect.Effect<A, SqlError.SqlError> =>
    Effect.acquireUseRelease(
      Effect.sync(() => void waiters++),
      () => loop(run, start),
      (_, exit) =>
        Effect.suspend(() => {
          if (--waiters > 0 || !held) return Effect.void;
          // Cleared on an interruption too (Pause, Quit): the last waiter
          // left, so nothing in the core is held up, though the database
          // may still be held.  Only a completed wait logs that it freed.
          held = false;
          since = undefined;
          return Effect.andThen(
            heldChanged,
            Exit.isSuccess(exit) ? Effect.logInfo("The database is free again") : Effect.void,
          );
        }),
    );
  const loop = <A>(
    run: Effect.Effect<A, SqlError.SqlError>,
    start: number,
  ): Effect.Effect<A, SqlError.SqlError> =>
    Effect.gen(function* () {
      for (;;) {
        if (!held && (yield* Clock.currentTimeMillis) - start >= HELD_AFTER) {
          held = true;
          since = start * 1000;
          yield* Effect.logWarning("The database is held by another program; waiting for it");
          yield* heldChanged;
        }
        yield* Effect.sleep(RETRY);
        const done = yield* run.pipe(
          Effect.map((a) => ({ a })),
          Effect.catchIf(isBusy, () => Effect.succeed(undefined)),
        );
        if (done !== undefined) return done.a;
      }
    });
  return {
    heldSince: () => since,
    retrying: (run) =>
      Effect.catchIf(run, isBusy, () =>
        Effect.flatMap(Clock.currentTimeMillis, (start) => waitOut(run, start)),
      ),
  };
};

// Whether a write failed for its drive rather than for what it wrote: SQLite
// answered that the database can't be written now, that the drive gave an
// error, that it is full, or that the file can't be opened.
export const refusesWrites = (cause: Cause.Cause<unknown>) =>
  [8, 10, 13, 14].includes(sqliteCode(Cause.squash(cause)) ?? 0);

// The database a module gets: the writer's client with its statements
// waiting out a busy database, and its backup.
export type Database = SqlClient.SqlClient & Pick<SqliteClient.SqliteClient, "backup">;

// The driver's connection (its type isn't exported).
type Leased = Connection & {
  readonly isTransaction: () => boolean;
  readonly backup: (
    destination: string,
  ) => Effect.Effect<SqliteClient.BackupMetadata, SqlError.SqlError>;
};

// Each statement as SQLite gets it, its bound values written `+?`, which mean
// the same to it.  Why: SQLite 3.54.0 and 3.54.1 plan a statement again on
// every run when it compares a bare `?` and also joins, sorts or limits, since
// Node.js's driver clears the last run's values first (nodejs/node issue
// 66800); reading one download's facts then takes ten times as long.  It can go
// once the app's Electron and a server's Node.js carry SQLite 3.55 or later.
// Three limits: a statement with bound values may not quote a `?` in its text;
// a bound LIKE or GLOB pattern uses no index; and an index kept for one value,
// as with `WHERE removing = 1`, is used only where the statement writes that
// value out.
const plain = Statement.makeCompilerSqlite();
const compiler: Statement.Compiler = {
  dialect: plain.dialect,
  compile: (statement, withoutTransform) => {
    const [text, values] = plain.compile(statement, withoutTransform);
    return [values.length === 0 ? text : text.replaceAll("?", "+?"), values];
  },
  get withoutTransform() {
    return this;
  },
};

// The comment makes this text the lease's own, never another statement's.
const BEGIN = "BEGIN IMMEDIATE /* begun by the lease */";

// The writer's one connection is leased from `inner` for as long as the
// database is open, and this client shares it as `inner` would, through a
// semaphore of its own: a statement borrows it, a transaction or `reserve`
// leases it (`SqlClient.makeSqliteAcquirers`, which also rolls back after a
// failed COMMIT).  A transaction's lease also begins it, here, where a wait
// for the lock can be interrupted: the transaction machinery sends its
// `BEGIN` where it can't.  A lease that ends before the machinery took over
// rolls back.
const waiting = (
  inner: SqliteClient.SqliteClient,
  wait: Wait,
  // Runs after each statement the drive had no room for.
  refused: Effect.Effect<void>,
): Effect.Effect<Database, SqlError.SqlError, Scope.Scope> =>
  Effect.gen(function* () {
    const reserved = (yield* inner.reserve) as Leased;
    const telling =
      <Args extends ReadonlyArray<unknown>>(
        run: (...args: Args) => Effect.Effect<any, SqlError.SqlError>,
      ) =>
      (...args: Args) =>
        Effect.tapError(run(...args), (e) => (isFull(e) ? refused : Effect.void));
    const raw: Leased = {
      ...reserved,
      execute: telling(reserved.execute),
      executeRaw: telling(reserved.executeRaw),
      executeValues: telling(reserved.executeValues),
      executeValuesUnprepared: telling(reserved.executeValuesUnprepared),
      executeUnprepared: telling(reserved.executeUnprepared),
    };
    // Set from just before a lease's `BEGIN` until the machinery's, which
    // that one answers, so a lease interrupted after its `BEGIN` ran rolls
    // back.  One transaction runs at a time.  The machinery's `BEGIN` must
    // be `BEGIN` itself: a `SqlClient.BeginTransaction` override would go to
    // SQLite inside the lease's transaction and fail.
    const begun = { pending: false };
    // A statement outside a transaction waits; one inside never does.
    const guard =
      <Args extends ReadonlyArray<unknown>>(
        f: (...args: Args) => Effect.Effect<any, SqlError.SqlError>,
      ) =>
      (...args: Args) =>
        raw.isTransaction() ? f(...args) : wait.retrying(f(...args));
    const conn: Leased = {
      ...raw,
      execute: guard(raw.execute),
      executeRaw: guard(raw.executeRaw),
      executeValues: guard(raw.executeValues),
      executeValuesUnprepared: guard(raw.executeValuesUnprepared),
      executeUnprepared: (sql, params, transform) => {
        if (begun.pending && sql === BEGIN) {
          begun.pending = false;
          return Effect.succeed([]);
        }
        return guard(raw.executeUnprepared)(sql, params, transform);
      },
    };
    const shared = SqlClient.makeSqliteAcquirers({
      connection: Effect.succeed(conn),
      semaphore: yield* Semaphore.make(1),
      isTransaction: (c) => c.isTransaction(),
    });
    const transactionAcquirer = Effect.uninterruptibleMask((restore) =>
      Effect.gen(function* () {
        const leased = yield* restore(shared.transactionAcquirer);
        yield* Scope.addFinalizer(
          yield* Scope.Scope,
          Effect.suspend(() => {
            if (!begun.pending) return Effect.void;
            begun.pending = false;
            return Effect.ignore(shared.onCommitFailure(leased));
          }),
        );
        begun.pending = true;
        yield* restore(wait.retrying(raw.executeUnprepared(BEGIN, [], undefined)));
        return leased;
      }),
    );
    return yield* SqlClient.make({
      driver: inner.driver,
      acquirer: shared.acquirer,
      borrower: shared.borrower,
      transactionAcquirer,
      compiler,
      spanAttributes: [["db.system.name", "sqlite"]],
      beginTransaction: BEGIN,
      releaseSavepoint: (name) => `RELEASE SAVEPOINT ${name}`,
      isTransaction: shared.isTransaction,
      // A failed COMMIT can leave its transaction open (a deferred foreign key).
      onCommitFailure: shared.onCommitFailure,
    }).pipe(
      Effect.map((client) =>
        Object.assign(client, {
          backup: (destination: string) =>
            Effect.scoped(Effect.flatMap(shared.acquirer, () => raw.backup(destination))),
          reserve: shared.acquirer,
        }),
      ),
      Effect.provide(Reactivity.layer),
    );
  });

// The schema the database holds, once no other program holds its write
// lock: SQLite's busy error once the wait runs out.  `user_version` is in
// the file's header, which SQLite reads without parsing the schema, so a
// newer schema whose SQL this SQLite can't parse still reads as newer,
// never as damaged; so does each statement before it, which is why this
// connection never sets the journal mode.  Another program may still take
// the lock after this look; the opening that follows waits for it too.
const schemaWhenFree = (file: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const sql = yield* SqliteClient.make({ filename: file, busyTimeout: 0, disableWAL: true });
      yield* sql.unsafe("BEGIN IMMEDIATE");
      yield* sql.unsafe("COMMIT");
      const rows = yield* sql.unsafe<{ user_version: number }>("PRAGMA user_version");
      return rows[0]?.user_version ?? 0;
    }),
  ).pipe(Effect.provide(Reactivity.layer), Effect.retry({ while: isBusy, schedule: UNTIL_FREE }));

// The writer's connection, opened once no other program holds the lock:
// with no busy timeout, setting the journal mode is tried once, so a busy
// answer is waited out here.  An attempt that fails closes what it opened.
const openWhenFree = (file: string) =>
  Effect.gen(function* () {
    const outer = yield* Scope.Scope;
    return yield* Effect.suspend(() => {
      const attempt = Scope.makeUnsafe();
      return open(file).pipe(
        Effect.provideService(Scope.Scope, attempt),
        Effect.onExit((exit) =>
          Exit.isSuccess(exit)
            ? Scope.addFinalizer(outer, Scope.close(attempt, Exit.void))
            : Scope.close(attempt, Exit.void),
        ),
      );
    }).pipe(Effect.retry({ while: isBusy, schedule: UNTIL_FREE }));
  });

// Runs the migrations the database lacks and sets `user_version`, all in
// one transaction, so a failure leaves it as it was.  The version is read
// inside it, never taken from an earlier look.  `last` runs in it too, before
// it commits.
const migrate = (
  sql: SqlClient.SqlClient,
  run: typeof migrations,
  last: Effect.Effect<void, unknown> = Effect.void,
) =>
  sql.withTransaction(
    Effect.gen(function* () {
      const rows = yield* sql.unsafe<{ user_version: number }>("PRAGMA user_version");
      for (const statements of run.slice(rows[0]?.user_version ?? 0))
        for (const s of statements) {
          yield* sql.unsafe(s);
          // Whoever asks meanwhile hears that the database is being updated.
          yield* Effect.promise(() => new Promise<void>((next) => setImmediate(next)));
        }
      yield* sql.unsafe(`PRAGMA user_version = ${run.length}`);
      yield* last;
    }),
  );

// What SQLite answers for a text that is no JSON, and for other faults of a
// statement; a full, held or failing drive has codes of its own.
const SQLITE_ERROR = 1;
// `migrate`, tried once more where a text a drive damaged can have stopped it
// and one is found: as if that text had never been set, and with its row named
// in the log.  The replacing is part of the second try's transaction, so where
// that fails too the database stays as it was; the copy made before keeps the
// text.
const migrateDamaged = (
  sql: SqlClient.SqlClient,
  run: typeof migrations,
  last: Effect.Effect<void, unknown>,
) =>
  migrate(sql, run, last).pipe(
    Effect.catchCause((cause) => {
      if (sqliteCode(Cause.squash(cause)) !== SQLITE_ERROR) return Effect.failCause(cause);
      return sql
        .withTransaction(
          Effect.gen(function* () {
            const at = (yield* sql.unsafe<{ user_version: number }>("PRAGMA user_version"))[0]!;
            // Where the upgrade makes them anew, they would refuse the mend.
            if (at.user_version <= run.indexOf(damagedWords))
              for (const s of dropUnguarded) yield* sql.unsafe(s);
            const replaced = yield* replaceDamagedTexts(sql);
            if (replaced.length === 0) return yield* Effect.failCause(cause);
            // SQLite finds a text's old entries by the text, so those of a
            // damaged one stay in the indexes over its words.
            yield* sql.unsafe("REINDEX tasks_adds");
            yield* sql.unsafe("REINDEX tasks_tasks");
            yield* migrate(sql, run, last);
            return replaced;
          }),
        )
        .pipe(
          Effect.flatMap((replaced) =>
            Effect.logWarning("damaged_texts_replaced", replaced.join("\n")),
          ),
        );
    }),
  );

const sizeOf = (file: string) =>
  Effect.map(
    Effect.orElseSucceed(files.stat(file), () => undefined),
    (st) => st?.size ?? 0,
  );
class DriveFull extends Data.TaggedError("DriveFull")<{ readonly missing: number }> {}
// Fails an upgrade of `file` that is about to commit where its drive has no
// room to write the log back after it (`writeBack`): what the database grows
// by, and the last of the log, which SQLite holds in memory until the commit,
// 2 MB at most by its default.  Why: once committed, the log can't go until
// it is written back, so a drive it filled would stay full and no start would
// get past it.
const LAST_OF_LOG = 4_000_000;
const roomToWriteBack = (sql: SqlClient.SqlClient, file: string) =>
  Effect.gen(function* () {
    const one = (pragma: string) =>
      Effect.map(sql.unsafe<{ [k: string]: number }>(`PRAGMA ${pragma}`), (r) => r[0]![pragma]!);
    const after = (yield* one("page_count")) * (yield* one("page_size"));
    const free = yield* files.room(path.dirname(file));
    const needs = after - (yield* sizeOf(file)) + Math.min(after, LAST_OF_LOG);
    if (typeof free === "number" && free < needs)
      return yield* new DriveFull({ missing: needs - free });
  });

// Whether SQLite found the file damaged: SQLITE_CORRUPT or SQLITE_NOTADB.
const isDamaged = (cause: Cause.Cause<unknown>) =>
  [11, 26].includes(sqliteCode(Cause.squash(cause)) ?? 0);

// What an upgrade needs beside the room its copy and its log take, for what
// the core writes as it starts.
const SPARE = 10_000_000;
// The failure `no_room`, where `cause` stopped an upgrade of `file` because
// its drive was full; undefined where it was something else, or where the
// drive has room for all of it, as when the one for temporary files is full.
// Nothing asks before the room really ran out, since most migrations need far
// less than this counts: the copy, and a log that may hold every page of the
// database once more, or a tenth more than one that just didn't fit.  What
// the attempt wrote, its copy, which holds what the database still does, and
// its log, counts as free, and goes with this answer.
const noRoom = (cause: Cause.Cause<unknown>, file: string, sql: Database, backup: string) =>
  Effect.gen(function* () {
    const e = Cause.squash(cause);
    const short = e instanceof DriveFull ? e.missing : 0;
    if (!isFull(e) && !isDriveFull(e) && short === 0) return undefined;
    const size = yield* sizeOf(file);
    const log = yield* sizeOf(`${file}-wal`);
    const folder = path.dirname(file);
    const room = yield* Effect.orElseSucceed(files.room(folder), () => undefined);
    const free = typeof room === "number" ? room : 0;
    const missing = Math.max(
      short,
      Math.ceil(size + 1.1 * Math.max(size, log) + SPARE - (free + log + (yield* sizeOf(backup)))),
    );
    if (missing <= 0) return undefined;
    for (const f of [backup, `${backup}-journal`]) yield* Effect.ignore(files.remove(f));
    yield* Effect.ignore(sql.unsafe("PRAGMA wal_checkpoint(TRUNCATE)"));
    return { code: "no_room", params: { path: folder, missing } } satisfies BootFailure;
  });

// Writes the log of a migration back into the database, on a thread of its
// own: SQLite does it in one go, as part of a commit unless asked before, and
// for one that wrote hundreds of MB that is many seconds on a hard disk, in
// which the core would answer nobody and look hung.  One that fails is left to
// the commits after it.
const writeBack = (file: string) =>
  Effect.promise(
    () =>
      new Promise<void>((done) => {
        const w = new Worker(
          `const { workerData } = require("node:worker_threads");
          const db = new (require("node:sqlite").DatabaseSync)(workerData);
          db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
          db.close();`,
          { eval: true, workerData: file },
        );
        w.once("error", () => done());
        w.once("exit", () => done());
      }),
  );

// The rows every other module may take as there.
const seed = (sql: SqlClient.SqlClient, at: number) =>
  Effect.gen(function* () {
    yield* sql`INSERT INTO core_clock (one, last_stamp) VALUES (1, ${at})`;
    yield* sql`INSERT INTO tasks_queue (one) VALUES (1)`;
    yield* sql`INSERT INTO settings_devices (id, name, active_profile) VALUES (${randomId("d")}, 'This computer', ${STARTING_PROFILE})`;
  });

/**
 * What runs once, while a new database is built, after its seed: inside
 * the building transaction, so it sees and writes the seeded rows, and
 * only on the start that creates the database.  It can't stop the core
 * starting: it runs in a savepoint of its own, and any failure, defect or
 * a run past `ON_CREATE_LIMIT` rolls back what it wrote and the build goes
 * on.  The limit interrupts only between statements and at async waits.
 */
export type OnCreate = (sql: SqlClient.SqlClient) => Effect.Effect<void, unknown>;
// A backstop: a hook keeps well inside it with a limit of its own.
export const ON_CREATE_LIMIT = Duration.seconds(20);

type Opened =
  | {
      readonly _tag: "open";
      readonly sql: Database;
      readonly snapshot: Snapshot;
      readonly heldSince: () => Micros | undefined;
    }
  | {
      readonly _tag: "failed";
      readonly failure: BootFailure;
    };

// Opens the data folder's database, creating it first when there is none:
// built in a file of its own and renamed into place, so a database that
// exists is complete.  A failed boot is the answer, never an exit.  Its
// readers open once it is migrated.
export const openDatabase = (
  dataFolder: string,
  at: number,
  onMigrating: (from: number, to: number) => Effect.Effect<void>,
  options: {
    readonly onCreate?: OnCreate;
    // A release's tables alone (`migrations`), else every area's.  A database
    // of the second is newer than a release's core takes.
    readonly asRelease?: boolean;
    // Called when another program starts or stops holding the database past
    // `HELD_AFTER`; it must not touch the database.
    readonly heldChanged?: Effect.Effect<void>;
    // Called after each write the drive had no room for, while the database is
    // updated too; it must not touch the database.
    readonly refusedFull?: Effect.Effect<void>;
    // Runs in each snapshot read between its start and the statement that
    // fixes its view, for a test to stop a read there.
    readonly beforeFix?: Effect.Effect<void>;
  } = {},
): Effect.Effect<Opened, unknown, Scope.Scope> =>
  Effect.gen(function* (): Effect.fn.Return<Opened, unknown, Scope.Scope> {
    const file = path.join(dataFolder, "arroxy.db");
    const run = options.asRelease === true ? migrations : allMigrations;
    const newest = run.length;
    if (!(yield* files.exists(file))) {
      const building = `${file}.building`;
      for (const f of [building, `${building}-wal`, `${building}-shm`]) yield* files.remove(f);
      yield* Effect.scoped(
        Effect.gen(function* () {
          const sql = yield* open(building);
          yield* sql.withTransaction(
            Effect.gen(function* () {
              yield* migrate(sql, run);
              yield* seed(sql, at);
              if (options.onCreate !== undefined)
                yield* sql.withTransaction(Effect.suspend(() => options.onCreate!(sql))).pipe(
                  Effect.timeout(ON_CREATE_LIMIT),
                  Effect.catchCause((c) => Effect.logWarning("on_create_failed", c)),
                );
            }),
          );
        }),
      );
      yield* files.rename(building, file);
    }
    const schema = yield* schemaWhenFree(file);
    if (schema > newest)
      return { _tag: "failed", failure: { code: "database_newer", params: { schema } } };
    const inner = yield* openWhenFree(file);
    const wait = makeWait(options.heldChanged ?? Effect.void);
    const sql = yield* waiting(inner, wait, options.refusedFull ?? Effect.void);
    if (schema < newest) {
      const backups = path.join(dataFolder, "backups");
      yield* files.mkdir(backups, 0o700);
      const name = `arroxy-schema-${schema}.db`;
      const backup = path.join(backups, name);
      // Whole before it takes the place of one an upgrade that failed left.
      const copying = `${backup}.part`;
      for (const f of [copying, `${copying}-journal`]) yield* files.remove(f);
      // Said before the copy, which can take as long as the rest.
      yield* onMigrating(schema, newest);
      const copied = yield* Effect.exit(
        Effect.gen(function* () {
          yield* sql.backup(copying);
          // Of a copy cut short there: SQLite would take it for the new one's
          // own, and roll that back to nothing.
          yield* files.remove(`${backup}-journal`);
          yield* files.rename(copying, backup);
        }),
      );
      if (Exit.isFailure(copied)) {
        const failure = yield* noRoom(copied.cause, file, sql, copying);
        if (failure === undefined) return yield* Effect.failCause(copied.cause);
        yield* Effect.logError("no_room", Cause.pretty(copied.cause));
        return { _tag: "failed", failure };
      }
      yield* sql.unsafe("PRAGMA wal_autocheckpoint = 0");
      // What the update is to have erased is kept before it: the start after
      // one sees no update.  A repair from the copy needs none of the cookies
      // in it: Explore hands its own over again.
      //
      // The failure's own cause is the one record of which step stopped the
      // update and why: the boot failure carries only the version and the copy.
      const failure = yield* Effect.andThen(
        oweWhole(dataFolder, schema <= FREED_ONLY),
        migrateDamaged(sql, run, roomToWriteBack(sql, file)),
      ).pipe(
        Effect.as(undefined),
        Effect.catchCause((cause) =>
          Effect.andThen(
            Effect.logError("migration_failed", `from schema ${schema}: ${Cause.pretty(cause)}`),
            // A damaged database is the boot's to name (`failureOf`): the
            // update isn't at fault, and the copy holds the same damage.
            isDamaged(cause)
              ? Effect.failCause(cause)
              : Effect.map(
                  noRoom(cause, file, sql, backup),
                  (full): BootFailure =>
                    full ?? { code: "migration_failed", params: { schema, backup } },
                ),
          ),
        ),
      );
      if (failure !== undefined) return { _tag: "failed", failure };
      yield* writeBack(file);
      yield* sql.unsafe("PRAGMA wal_autocheckpoint = 1000");
      yield* keepLastCopies(backups, name).pipe(
        Effect.catch((e) => Effect.logWarning("older database copies not removed", e)),
      );
    }
    // As part of the update, or of the start after one that was cut short.
    yield* writeWhole(dataFolder, onMigrating(schema, newest));
    const reading = SqliteClient.make({ filename: file, readonly: true, busyTimeout: 0 }).pipe(
      Effect.provide(Reactivity.layer),
    );
    const readers = yield* Effect.forEach(Array.from({ length: READERS }), () => reading);
    return {
      _tag: "open",
      sql,
      snapshot: snapshotOn(
        sql,
        readers,
        yield* reading,
        wait,
        yield* Scope.Scope,
        options.beforeFix,
      ),
      heldSince: wait.heldSince,
    };
  });

// Read-only connections, each beside the writer: in WAL mode a reader's
// transaction sees the commits made before its first query, and writes go
// on meanwhile.  More than one, so a read that waits on a drive inside its
// snapshot holds up no other read unless all of them wait.
const READERS = 4;

// One order for reads' views and in-memory changes, a number that only
// grows: a change marked after its commit is in every view of a read begun
// after its mark (`startOf`).
let order = 0;
export const mark: Effect.Effect<number> = Effect.sync(() => ++order);

// The read a snapshot runs, while it runs: where on `mark`'s order it began
// (`start`: a change marked before it is in its view, whatever else is) and
// where its view was fixed (`fixed`, taken once the statement that fixes it
// has run: of two reads, the one fixed later holds every commit the other
// does), and the writes it set off (`afterRead`).
interface Read {
  readonly start: number;
  fixed: number;
  // What `sameData` answers.
  data: object | undefined;
  readonly after: Array<Effect.Effect<void>>;
}
const Reading = Context.Reference<Read | undefined>("arroxy/db/Reading", {
  defaultValue: () => undefined,
});
// The reads under way.
const reads = new Set<Read>();

/**
 * Runs `read` as one view of the database: every query in it sees the same
 * commits, never part of a write that lands meanwhile, as a record built
 * from many queries must (ARCHITECTURE.md, Daemon, "A record is read as one
 * view").  It runs on a reader, so writes never wait for
 * it, while every module's queries run there unchanged.  A write inside it
 * fails, a write transaction at once, unless it goes through `afterRead`;
 * and a fiber forked inside it would go on using its reader, so a read
 * forks none that asks anything of the database.  Inside a write
 * transaction, or another snapshot, it runs as part of that, and so sees
 * what that transaction wrote.
 */
export type Snapshot = <A, E, R>(
  read: Effect.Effect<A, E, R>,
) => Effect.Effect<A, E | SqlError.SqlError, R>;

const snapshotOn = (
  writer: SqlClient.SqlClient,
  readers: ReadonlyArray<SqliteClient.SqliteClient>,
  watcher: SqliteClient.SqliteClient,
  wait: Wait,
  whileOpen: Scope.Scope,
  beforeFix: Effect.Effect<void> = Effect.void,
): Snapshot => {
  const idle = [...readers];
  // What the views fixed since the last commit hold.  SQLite gives a
  // connection another `data_version` once another one committed, so
  // `watcher`, which reads nothing else and is asked right after a view is
  // fixed, answers one number for every reader's views of the same data.
  // Refused, it isn't asked again, since a commit may land meanwhile.
  let last: { readonly version: number; readonly data: object } | undefined;
  const dataNow = watcher.unsafe<{ data_version: number }>("PRAGMA data_version").pipe(
    Effect.map(([v]): object | undefined => {
      const version = v!.data_version;
      if (last?.version !== version) last = { version, data: {} };
      return last.data;
    }),
    Effect.orElseSucceed(() => undefined),
  );
  const free = Semaphore.makeUnsafe(readers.length);
  return <A, E, R>(read: Effect.Effect<A, E, R>) =>
    Effect.flatMap(Effect.serviceOption(writer.transactionService), (inside) => {
      if (Option.isSome(inside)) return read;
      const after: Array<Effect.Effect<void>> = [];
      const onReader = (reader: SqliteClient.SqliteClient) =>
        reader.withTransaction(
          Effect.gen(function* () {
            // Inside the reader's transaction its level is always there.
            const level = Option.getOrThrow(yield* Effect.serviceOption(reader.transactionService));
            // Marked before the first query fixes the view.
            return yield* Effect.acquireUseRelease(
              Effect.sync(() => {
                const start = ++order;
                const r: Read = { start, fixed: start, data: undefined, after };
                reads.add(r);
                return r;
              }),
              (r) =>
                Effect.andThen(
                  // The statement that fixes the view, the one a reader may be
                  // refused while WAL recovery runs.
                  Effect.andThen(
                    beforeFix,
                    // The number and the data's name follow the statement with
                    // no thread yield between, so no other read is fixed and
                    // no write committed in between: the later fixed has the
                    // larger number, and the name is this view's own.
                    Effect.andThen(
                      wait.retrying(reader`SELECT 1 FROM sqlite_master LIMIT 1`),
                      Effect.andThen(
                        Effect.sync(() => void (r.fixed = ++order)),
                        Effect.map(dataNow, (data) => void (r.data = data)),
                      ),
                    ).pipe(Effect.provideService(References.PreventSchedulerYield, true)),
                  ),
                  read.pipe(
                    Effect.provideService(writer.transactionService, level),
                    Effect.provideService(Reading, r),
                  ),
                ),
              (r) => Effect.sync(() => void reads.delete(r)),
            );
          }),
        );
      return Effect.tap(
        free.withPermits(1)(
          Effect.acquireUseRelease(
            Effect.sync(() => idle.pop()!),
            onReader,
            (reader) => Effect.sync(() => void idle.push(reader)),
          ),
        ),
        // The read answers without them, so it never waits on the writer;
        // they run while the database is open, and a write that fails is
        // logged.
        () =>
          after.length === 0
            ? Effect.void
            : Effect.asVoid(
                Effect.forkIn(
                  Effect.forEach(
                    after,
                    (w) =>
                      Effect.ignoreCause(w, {
                        log: true,
                        message: "A write a read set off failed",
                      }),
                    { discard: true },
                  ),
                  whileOpen,
                ),
              ),
      );
    });
};

/**
 * Inside a snapshot, where on `mark`'s order its view was fixed, taken once the
 * statement that fixes it has run: of two snapshots, the later fixed holds
 * every commit the other does, so a record labelled with it is newer than one
 * labelled with a smaller number, as far as the database goes (what is read
 * from memory is read whenever the code reaches it, and the next change
 * corrects it).  Outside one, undefined.
 */
export const viewOf: Effect.Effect<number | undefined> = Effect.map(Reading, (r) => r?.fixed);

/**
 * Inside a snapshot, where on `mark`'s order it began: a change marked before
 * it is in its view, which may hold later ones too.  What may keep a value
 * worked out from a read asks this.  Outside one, undefined.
 */
export const startOf: Effect.Effect<number | undefined> = Effect.map(Reading, (r) => r?.start);

/**
 * Inside a snapshot, what stands for the data its view holds: two snapshots
 * that answer the same object read the same rows, so what one worked out from
 * the database alone, the other may use.  Outside one, undefined, and rarely
 * inside one, when it couldn't be told.
 */
export const sameData: Effect.Effect<object | undefined> = Effect.map(Reading, (r) => r?.data);

/**
 * Inside a snapshot, the oldest start of every snapshot still being read, its
 * own included: a change marked below it is in all of them.  Outside one, 0.
 */
export const oldestView: Effect.Effect<number> = Effect.map(Reading, (r) => {
  if (r === undefined) return 0;
  let oldest = r.start;
  for (const o of reads) oldest = Math.min(oldest, o.start);
  return oldest;
});

/**
 * Runs `write` now, or, inside a snapshot, once its read has answered and
 * given back its reader, as for a write a read may set off, such as Host
 * recording a volume it came across: a read never waits on the writer, and
 * a read that follows may not see the write yet.  A read that fails drops
 * it, and so does the database's close, so `write` must write what is
 * unsaved when it runs, never what was unsaved when it was asked for.
 */
export const afterRead = (write: Effect.Effect<void>): Effect.Effect<void> =>
  Effect.flatMap(Reading, (r) =>
    r === undefined ? write : Effect.sync(() => void r.after.push(write)),
  );
