// Takes the cookies of accounts signed out of off the disk.  The writer
// overwrites what it deletes (`secure_delete`, db.ts), which leaves three
// places that may still hold them: the write-ahead log, the copies kept from
// before each migration, and what versions up to 1.2.2 only freed, in free
// pages and in the unused parts of others.  The first two are done after each
// sign-out; the last once after the update from such a version, since only
// writing a whole file again (`VACUUM`) reaches it.
//
// What is owed is kept in a file of the data folder, from before the cookies
// are deleted until it is done, file by file, so a crash, a full drive or a
// copy that can't be read now puts it off to the next start or the next hour,
// never for good, and nothing done is done again.  A copy is replaced only by
// a whole new one.
//
// SQLite does it on a thread of its own, as it waits for the drive.  Nothing
// else can write while the database itself is written whole, for seconds with
// hundreds of MB, so that is done as the core starts (`writeWhole`), and the
// rest beside it (`makeErase`).  A core that stops leaves a long write to be
// done again: SQLite drops one cut short.

import * as path from "node:path";
import { Worker } from "node:worker_threads";
import { Effect, Latch, type Scope, Semaphore } from "effect";
import { dataFolderFiles as files } from "./files.ts";

const DATABASE = "arroxy.db";

/** What the thread does to one file. */
interface Work {
  readonly file: string;
  // `log`: takes the database's log in.  `whole`: writes the database again,
  // too.  `copy`: replaces a copy that holds cookies by one without them, and
  // where `whole`, any copy.
  readonly does: "log" | "whole" | "copy";
  readonly whole: boolean;
}
// The cookies the database holds are the rows of `signins_pushed` (signins.ts)
// and `signins_extension` (extensionSignIns.ts).
const script = `
const { workerData: { file, does, whole }, parentPort } = require("node:worker_threads");
const { DatabaseSync } = require("node:sqlite");
const fs = require("node:fs");
const using = (at, f) => {
  const db = new DatabaseSync(at, { timeout: 5000 });
  try { return f(db); } finally { db.close(); }
};
const room = (needs) => {
  const { bavail, bsize } = fs.statfsSync(file);
  if (bavail * bsize < needs * fs.statSync(file).size) throw new Error("the drive has no room");
};
const holding = (db) =>
  ["signins_pushed", "signins_extension"].filter(
    (table) =>
      db.prepare("SELECT 1 FROM sqlite_master WHERE name = ?").get(table) !== undefined &&
      db.prepare("SELECT 1 FROM " + table).get() !== undefined,
  );
const copy = () => {
  fs.chmodSync(file, 0o600);
  const made = file + ".new";
  fs.rmSync(made, { force: true });
  const needed = using(file, (db) => {
    if (!whole && holding(db).length === 0) return false;
    room(1.1);
    db.prepare("VACUUM INTO ?").run(made);
    return true;
  });
  if (!needed) return;
  using(made, (db) => {
    db.exec("PRAGMA secure_delete = ON");
    for (const table of holding(db)) db.exec("DELETE FROM " + table);
  });
  fs.chmodSync(made, 0o600);
  const fd = fs.openSync(made, "r+");
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(made, file);
};
const database = () =>
  using(file, (db) => {
    try {
      if (does === "whole") {
        // The new one, and the log it is written through.
        room(2.2);
        db.exec("PRAGMA secure_delete = ON; VACUUM");
      }
    } finally {
      // Whatever came of that, or a log it filled the drive with would stay.
      // Busy while a read is under way: asked again and again, since a wait
      // inside SQLite would hold up the writer.
      db.exec("PRAGMA busy_timeout = 0");
      const log = db.prepare("PRAGMA wal_checkpoint(TRUNCATE)");
      for (const until = Date.now() + 5000; log.get().busy !== 0; ) {
        if (Date.now() > until) throw new Error("the log was in use");
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
      }
    }
  });
let failed;
try {
  does === "copy" ? copy() : database();
} catch (e) {
  // SQLITE_CORRUPT or SQLITE_NOTADB: a damaged copy is no way back.
  if (does === "copy" && (e.errcode === 11 || e.errcode === 26)) fs.rmSync(file, { force: true });
  else failed = e.message;
}
parentPort.postMessage(failed);
`;
// How long a core that stops waits for all of this.  Then it leaves the one
// under way, whose thread its exit ends (exit.ts), and begins no other, which
// might meet that one at its file.
const LEFT_MS = 5_000;
/** Does `work`, and answers whether it was done, before `late` at the latest; it logs why not. */
const run = (work: Work, late: AbortSignal = new AbortController().signal) =>
  Effect.promise(async () => {
    const ended = Promise.withResolvers<string | undefined>();
    const leave = () => ended.resolve("the core stopped first");
    if (late.aborted) leave();
    else {
      late.addEventListener("abort", leave);
      const w = new Worker(script, { eval: true, workerData: work });
      w.once("message", ended.resolve);
      w.once("error", (e) => ended.resolve(String(e)));
      w.once("exit", () => ended.resolve("it ended early"));
    }
    try {
      return await ended.promise;
    } finally {
      late.removeEventListener("abort", leave);
    }
  }).pipe(
    Effect.tap((failed) =>
      failed === undefined
        ? Effect.void
        : Effect.logWarning("Cookies deleted before may still be on the disk", work.file, failed),
    ),
    Effect.map((failed) => failed === undefined),
  );

const inBackups = (dataFolder: string, those: RegExp) =>
  Effect.map(
    Effect.orElseSucceed(files.readdir(path.join(dataFolder, "backups")), () => []),
    (names) => names.filter((f) => those.test(f)),
  );
const copiesIn = (dataFolder: string) => inBackups(dataFolder, /^arroxy-schema-\d+\.db$/);
// The names of the files still to be written whole, as JSON, while anything
// is owed.
const owedIn = (dataFolder: string) => path.join(dataFolder, "erase-owed");
const everyFile = (dataFolder: string) =>
  Effect.map(copiesIn(dataFolder), (copies) => new Set([DATABASE, ...copies]));
// Undefined while nothing is owed.  One that can't be read owes everything.
const owed = (dataFolder: string) =>
  files.read(owedIn(dataFolder)).pipe(
    Effect.flatMap((b) =>
      Effect.try(() => (b === undefined ? undefined : new Set<string>(JSON.parse(b.toString())))),
    ),
    Effect.catch(() => everyFile(dataFolder)),
  );
// In one step, so that no crash or full drive loses what it said before.
const keep = (dataFolder: string, whole: ReadonlySet<string>) =>
  Effect.gen(function* () {
    const made = `${owedIn(dataFolder)}.new`;
    yield* files.write(made, JSON.stringify([...whole]));
    yield* files.sync(made);
    yield* files.rename(made, owedIn(dataFolder));
  });
/**
 * Keeps, before an update of the database of `dataFolder`, that it and its
 * copies are to be written whole: `freed`, where the version it comes from
 * only freed what it deleted, or where that is still to be done since an
 * earlier update, whose database the copy made for this one is of.
 */
export const oweWhole = (dataFolder: string, freed: boolean) =>
  Effect.gen(function* () {
    if (freed || (yield* owed(dataFolder))?.has(DATABASE) === true)
      yield* keep(dataFolder, yield* everyFile(dataFolder));
  });

/**
 * Writes the database of `dataFolder` whole where that is owed, once `before`
 * has said so.  One that fails is left to the next start.
 */
export const writeWhole = (dataFolder: string, before: Effect.Effect<void>) =>
  Effect.gen(function* () {
    const whole = yield* owed(dataFolder);
    if (whole?.has(DATABASE) !== true) return;
    yield* before;
    if (!(yield* run({ file: path.join(dataFolder, DATABASE), does: "whole", whole: true })))
      return;
    whole.delete(DATABASE);
    yield* Effect.ignore(keep(dataFolder, whole));
  });

/** Runs a deletion of cookies from the database, which then leave the disk too. */
export type Erasing = <A, E>(deletion: Effect.Effect<A, E>) => Effect.Effect<A, E>;
/**
 * Has the cookies deleted from the database leave the disk, beside the core:
 * what is owed already at once, and more after each deletion run by what it
 * answers, which waits for none of it.  What failed is tried again each hour,
 * and a core that stops does what was asked of it first, but writes nothing
 * whole then.
 */
export const makeErase = (dataFolder: string): Effect.Effect<Erasing, never, Scope.Scope> =>
  Effect.gen(function* () {
    // What the file says, or would if the drive took it.
    let whole = yield* owed(dataFolder);
    const saving = Semaphore.makeUnsafe(1);
    const save = Effect.suspend(() =>
      whole === undefined ? files.remove(owedIn(dataFolder)) : keep(dataFolder, whole),
    ).pipe(
      Effect.catch((e) => Effect.logWarning("What is to leave the disk isn't kept", String(e))),
    );
    // The deletions under way, those done, and how many of these a pass saw
    // to but for what is written whole.  A pass beside one is never the last.
    let deleting = 0;
    let asks = 0;
    let done = 0;
    const wanted = yield* Latch.make(whole !== undefined);
    let stopping = false;
    const late = new AbortController();
    // Whether nothing is owed any more.
    const erase = Effect.gen(function* () {
      const seen = asks;
      const file = path.join(dataFolder, DATABASE);
      // Kept as done with it, whatever ends the core meanwhile.
      const doing = (name: string, work: Work) =>
        Effect.uninterruptible(
          Effect.tap(run(work, late.signal), (did) =>
            did && work.whole && whole?.delete(name) ? saving.withPermit(save) : Effect.void,
          ),
        );
      const ofWhole = (name: string) => whole?.has(name) === true;
      // What a pass cut short left of a new copy, whose old one an update may
      // have removed since.
      if (!stopping)
        for (const name of yield* inBackups(dataFolder, /^arroxy-schema-\d+\.db\.new/))
          yield* Effect.ignore(files.remove(path.join(dataFolder, "backups", name)));
      let clean = yield* doing(DATABASE, { file, does: "log", whole: false });
      for (const name of yield* copiesIn(dataFolder)) {
        if (stopping && ofWhole(name)) continue;
        const copy = path.join(dataFolder, "backups", name);
        if (!(yield* doing(name, { file: copy, does: "copy", whole: ofWhole(name) })))
          clean = false;
      }
      done = seen;
      return yield* saving.withPermit(
        Effect.suspend(() => {
          // The database itself still owed is the next start's to write.
          if (stopping || !clean || ofWhole(DATABASE) || deleting > 0 || asks !== seen)
            return Effect.succeed(false);
          whole = undefined;
          return Effect.as(save, true);
        }),
      );
    });
    yield* Effect.addFinalizer(() => (asks > done ? erase : Effect.void));
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.gen(function* () {
          yield* wanted.await;
          yield* wanted.close;
          if (yield* erase) return;
          yield* Effect.timeoutOption(wanted.await, "1 hour");
          yield* wanted.open;
        }),
      ),
    );
    // Runs before the two above as the core stops.
    yield* Effect.addFinalizer(() =>
      Effect.sync(() => {
        stopping = true;
        setTimeout(() => late.abort(), LEFT_MS).unref();
      }),
    );
    return (deletion) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          deleting++;
          yield* saving.withPermit(
            Effect.suspend(() => {
              if (whole !== undefined) return Effect.void;
              whole = new Set();
              return save;
            }),
          );
          return yield* Effect.ensuring(
            deletion,
            Effect.andThen(
              Effect.sync(() => {
                deleting--;
                asks++;
              }),
              wanted.open,
            ),
          );
        }),
      );
  });
