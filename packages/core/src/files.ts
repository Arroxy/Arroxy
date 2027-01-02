// Host's file service (ARCHITECTURE.md, Subprocesses and files, "The core
// touches files only through Host's file service"): the calls the core
// makes on files and folders.  What a caller must tell apart comes back
// as a value: a name taken, a name too long, a drive that can't hard-link.
// A call that gives no answer for 5 s, not counting a long read that keeps
// reading, makes its volume offline: it fails `Offline`, and so does every
// later call on that volume, at once, until the stuck one answers, so
// calls on a quiet volume don't pile up on the daemon's file threads; calls
// already out when it went quiet still hold theirs (Host's guard, host.ts).
// A flush has `FLUSH_MS` instead, since it says nothing until it is done.
// Every volume is watched, a local disk too, and a call is keyed by the
// volume it reaches through links.  Anything else fails with the error
// Node gave, unless the drive it was on has left (below).  Four OS calls
// stay outside the guard, each made only once a guarded call on the same
// path answered: setting up a watch (`watchDir`), as of a sign-ins file,
// Windows' Recycle Bin (host.ts, `recycleBin`), the Flatpak's `gio trash`
// (host.ts, `desktopTrash`), and Windows' `attrib`, which hides a dot-named
// folder `mkdir` made, waited for `HIDE_MS` at most.
//
// Windows refuses to rename or delete a file, or rename over one, that
// another program has open, and antivirus and the search indexer open files
// just written or read for a moment; so there a refused rename or delete is
// tried again for about a second, waiting on the real clock, before it
// counts.  Why: a plain rename fails now and then on a user's computer and
// never in a test on POSIX, and one waited out by blocking froze every client
// and download.  Not by Node's own `maxRetries`: it waits anew at each folder
// above the file, 3 s, then 12 s, then 50, all inside the guard, which then
// takes the drive for offline.

import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { pipeline } from "node:stream/promises";
import { Data, Effect, Exit, type Scope, Semaphore } from "effect";

type Errno = NodeJS.ErrnoException;
export const codeOf = (e: unknown) => (e as Errno | undefined)?.code ?? "";

// A volume that gave no answer in time: what was asked may still happen,
// so a caller decides nothing from it but that the folder is offline for
// now.
export class Offline extends Data.TaggedError("Offline")<{ readonly path: string }> {
  // What a log of it says; the OS gives no error of its own.
  override get message(): string {
    return `No answer from the drive of ${this.path}`;
  }
}
export const isOffline = (e: unknown): e is Offline => e instanceof Offline;
/** Whether a write failed for want of room on its drive. */
export const isFull = (e: unknown): boolean => codeOf(e) === "ENOSPC";
/** Whether a call failed as one on a drive does that broke, is full or was made read-only for it. */
export const isDriveError = (e: unknown): boolean => driveFailed.has(codeOf(e));
/** Whether the OS refused a call its file, as in a folder closed to this user or on a read-only drive. */
export const refusedByOs = (e: unknown) => ["EPERM", "EACCES", "EROFS"].includes(codeOf(e));
// What a path itself can't give, whatever its drive does.
const ofThePath = new Set(["ENOENT", "ENOTDIR", "ELOOP", "ENAMETOOLONG", "EINVAL"]);
/**
 * Whether a read that failed so says nothing of what is there: the drive gave
 * no answer, or an error of its own or its network's, as a share that dropped
 * does, not a refusal.
 */
export const saysNothing = (e: unknown) =>
  isOffline(e) || !(refusedByOs(e) || ofThePath.has(codeOf(e)));
/** Whether `dir` is a drive's own root, such as `F:\` or `\\server\share`. */
export const isRoot = (dir: string) => path.resolve(dir) === path.parse(path.resolve(dir)).root;
/**
 * A flush failed at the drive, so bytes of its file may be gone though the
 * file reads whole.  A second flush would succeed, on Linux at least: the OS
 * tells of it once.  `id`: the file's identity (`FileStat.id`), unless it had
 * been deleted or its drive gives none.
 */
export class LostBytes extends Error {
  readonly code: string;
  readonly id: string | undefined;
  constructor(cause: unknown, id: string | undefined) {
    super((cause as Errno | undefined)?.message ?? String(cause), { cause });
    this.code = codeOf(cause);
    this.id = id;
  }
}
/** A copy that didn't come whole (`Files.copyWhole`), and the file whose drive failed it. */
export class CopyFailed extends Data.TaggedError("CopyFailed")<{
  readonly path: string;
  readonly cause: unknown;
}> {}
// A call that answers `whenOffline` on a volume that doesn't answer; any
// other failure is a defect.
export const orOffline = <A, B>(
  call: Effect.Effect<A, unknown>,
  whenOffline: B,
): Effect.Effect<A | B> =>
  call.pipe(
    Effect.catchIf(isOffline, () => Effect.succeed(whenOffline)),
    Effect.orDie,
  );

// The calls a test replaces to cut a move short, count hashes, play a
// drive that refuses something or end a wait by hand.  Each may answer at
// once or later.
// `alive`, called as each piece of a long read is done, tells the guard
// the drive still answers.
// Whether `x` and `y`, two spellings of a name in folder `dir`, are one
// folder on the drive `dir` is on (`fileOps.foldsCase`).
const foldsIn = async (
  fl: path.PlatformPath,
  dir: string,
  x: string,
  y: string,
): Promise<boolean | undefined> => {
  const look = (p: string) =>
    fs.promises.stat(p).then(
      (st) => ({ st }),
      (e: unknown) => (absent.has(codeOf(e)) ? { st: undefined } : { failed: true as const }),
    );
  const [one, other] = [await look(fl.join(dir, x)), await look(fl.join(dir, y))];
  if ("failed" in one || "failed" in other) return false;
  if (one.st !== undefined && other.st !== undefined)
    return one.st.ino !== 0 && one.st.ino === other.st.ino && one.st.dev === other.st.dev;
  if (one.st !== undefined || other.st !== undefined) return false;
  // Neither is made: the nearest folder above that is, which is on their
  // drive, tells by one of its names in the other case.
  let at = dir;
  let st = await look(at);
  while ("st" in st && st.st === undefined && fl.dirname(at) !== at) {
    at = fl.dirname(at);
    st = await look(at);
  }
  if ("failed" in st || st.st === undefined) return undefined;
  const names = await fs.promises.readdir(at).catch(() => undefined);
  if (names === undefined) return false;
  for (const name of names) {
    const flipped = flipCase(name);
    if (flipped === name) continue;
    const [there, flippedThere] = [await look(fl.join(at, name)), await look(fl.join(at, flipped))];
    if ("failed" in there || "failed" in flippedThere || there.st === undefined) continue;
    return (
      flippedThere.st !== undefined &&
      flippedThere.st.ino !== 0 &&
      flippedThere.st.ino === there.st.ino
    );
  }
  // Nothing in it to ask through: its own name in its parent, which says
  // only when the parent is the same drive.
  const parent = fl.dirname(at);
  const own = flipCase(fl.basename(at));
  if (parent === at || own === fl.basename(at)) return undefined;
  const up = await look(parent);
  if ("failed" in up || up.st === undefined || up.st.dev !== st.st.dev) return undefined;
  const flippedOwn = await look(fl.join(parent, own));
  if ("failed" in flippedOwn) return false;
  return flippedOwn.st !== undefined && flippedOwn.st.ino !== 0 && flippedOwn.st.ino === st.st.ino;
};
// A name with each letter in the other case, where it has one.
const flipCase = (name: string) =>
  [...name]
    .map((c) => {
      const o = c === c.toLowerCase() ? c.toUpperCase() : c.toLowerCase();
      return [...o].length === 1 ? o : c;
    })
    .join("");

// How long a flush may give no answer before its volume counts as offline
// for the calls after it.  The file is on its way out of memory meanwhile:
// 18 s for 1 GB at a slow hard disk's 40 MB/s, minutes on a USB stick, more
// than these for gigabytes on a slow one, whose finished file waits for its
// drive (`Files.finish`).  A drive that leaves fails the flush at once, and
// one that hangs is found by any other call on it.
const FLUSH_MS = 5 * 60_000;
// How long a new folder waits to be hidden on Windows (`hide`).
const HIDE_MS = 3_000;
// How many flushes run at once: half of the daemon's file threads
// (`FILE_THREADS`, packages/os/src/environment.ts), or of the 4 Node has where
// a server's runner set none.  Each holds a thread until it is done, and with
// all of them held every other call would wait past its own limit and make a
// drive that is there offline.  A flush whose caller gave up, as on Cancel,
// lets the next go while its thread is still held.
const FLUSHES = Math.max(1, Math.floor((Number(process.env["UV_THREADPOOL_SIZE"]) || 4) / 2));

/** How much of a file's start and end `Files.append` reads. */
export const HEAD = 64 << 10;
const TAIL = 4;
// How long an append may give no answer: one given up on may still be written,
// and then be asked for again.
export const APPEND_MS = 60_000;

// How much of a file `copyWhole` reads and writes at once, and how much it
// writes between two flushes.
const COPY_PIECE = 4 << 20;
const COPY_FLUSH = 128 << 20;

/** What came of a flush (`Files.sync`). */
export type Flushed = "flushed" | "unable" | "refused";

export const fileOps = {
  link: (from: string, dest: string): unknown => fs.promises.link(from, dest),
  rename: (from: string, dest: string): unknown => fs.promises.rename(from, dest),
  // The wait before a refused call's next try (`onceLetGo`).  It runs on the real
  // clock, as Host's guard times its calls (`pathOps.timer` in host.ts),
  // because another program lets go of a file in real time; on the core's
  // clock, a test that holds that clock still would never see the rename end.
  pause: (ms: number): Promise<void> => new Promise((done) => setTimeout(done, ms)),
  // A file holding `text`, made only where no file is.
  createNew: (p: string, text: string | Uint8Array = ""): unknown =>
    fs.promises.writeFile(p, text, { flag: "wx" }),
  // Answers once the read has let go of the file, never at its end alone:
  // Windows refuses a rename over a file still open.
  hash: (file: string, alive?: () => void, digest: Digest = "sha256"): string | Promise<string> =>
    new Promise<string>((resolve, reject) => {
      const h = createHash(digest);
      fs.createReadStream(file)
        .on("data", (c) => {
          h.update(c);
          alive?.();
        })
        .on("error", reject)
        .on("close", () => resolve(h.digest(digest === "sha512" ? "base64" : "hex")));
    }),
  // Flushes the file's data to its drive, as a downloader does on finishing
  // a file, so a power cut after the delivery leaves no short file where the
  // library says one is.  Answers whether it did: `unable` on a drive that
  // can't flush (some shares), `refused` when the file couldn't be opened for
  // it now, as one another program holds on Windows.
  sync: async (file: string): Promise<Flushed> => {
    let handle: fs.promises.FileHandle;
    try {
      handle = await fs.promises.open(file, "r+");
    } catch (e) {
      if (unsyncable.has(codeOf(e))) return "unable";
      if (closedToFlush.has(codeOf(e))) return "refused";
      throw e;
    }
    try {
      await handle.sync();
    } catch (e) {
      const st = await handle.stat({ bigint: true }).catch(() => undefined);
      await handle.close().catch(() => undefined);
      // Windows' "incorrect function", as in `noLinks`.
      if (unsyncable.has(codeOf(e)) || codeOf(e) === "EISDIR") return "unable";
      // Not a drive made read-only since it was opened, as Linux makes one
      // that failed.
      if (closedToFlush.has(codeOf(e)) && codeOf(e) !== "EROFS") return "refused";
      throw new LostBytes(
        e,
        st === undefined || st.nlink === 0n || st.ino === 0n ? undefined : statOf(st).id,
      );
    }
    await handle.close();
    return "flushed";
  },
  // Flushes the file `handle` is open on, on a drive that can.
  flush: (handle: fs.promises.FileHandle): Promise<"flushed" | "unable"> =>
    handle.sync().then(
      () => "flushed",
      (e: unknown) => {
        if (!unsyncable.has(codeOf(e)) && codeOf(e) !== "EISDIR") throw e;
        return "unable";
      },
    ),
  // Flushes a folder's own list of names, which no flush of a file sees to.
  // `unable` wherever that says nothing of the files: a drive or a share that
  // can't, a folder this user may only write in.  Fails only as a drive does
  // that broke, is full or was made read-only.
  syncFolder: async (dir: string): Promise<Flushed> => {
    let handle: fs.promises.FileHandle | undefined;
    try {
      handle = await fs.promises.open(dir, "r");
      await handle.sync();
      return "flushed";
    } catch (e) {
      if (driveFailed.has(codeOf(e))) throw e;
      return "unable";
    } finally {
      await handle?.close().catch(() => undefined);
    }
  },
  // Whether two folder paths that differ only in case are one folder, found
  // by asking the drive each folder they differ in is on: both spellings
  // there say so by being the same file; with neither made yet, a name
  // already in the nearest folder above that exists is asked for in the
  // other case, and, in an empty one, that folder's own name in its parent
  // when the parent is on its drive.  They are one folder only when every
  // folder they differ in is: a link may cross drives, one that ignores case
  // and one that doesn't.  A drive letter's case never matters on Windows.
  // `undefined` when no folder says; false when one says they are two, or
  // can't be looked at.
  // `fl`: the path flavor the paths are in, Windows' where the platform is.
  foldsCase: async (
    a: string,
    b: string,
    fl: path.PlatformPath = path,
  ): Promise<boolean | undefined> => {
    const ca = fl.resolve(a).split(fl.sep);
    const cb = fl.resolve(b).split(fl.sep);
    if (ca.length !== cb.length) return false;
    const windows = fl.sep === "\\";
    // The parts whose case never matters on Windows: a drive letter, or a
    // network path's server and share.
    const names = windows && ca[0] === "" && ca[1] === "" ? 4 : 1;
    let verdict: boolean | undefined = ca.some((c, i) => c !== cb[i]);
    for (let i = 0; i < ca.length; i++) {
      if (ca[i] === cb[i]) continue;
      if (i < names) {
        if (windows) continue;
        return false;
      }
      const dir = i === 1 ? ca[0] + fl.sep : ca.slice(0, i).join(fl.sep);
      const here = await foldsIn(fl, dir, ca[i]!, cb[i]!);
      if (here === false) return false;
      if (here === undefined) verdict = undefined;
    }
    return verdict;
  },
  copy: (from: string, dest: string, alive?: () => void): unknown =>
    pipeline(
      fs.createReadStream(from).on("data", () => alive?.()),
      fs.createWriteStream(dest),
    ),
  // Whether the drive refuses `name` in `dir` as too long: a look at a
  // name that isn't there.
  refuses: (dir: string, name: string): boolean | Promise<boolean> =>
    fs.promises.lstat(path.join(dir, name)).then(
      () => false,
      (e: unknown) => codeOf(e) === "ENAMETOOLONG",
    ),
};

// What a drive answers a hard link it can't make (FAT, exFAT, many network
// shares).  Windows says "incorrect function" for FAT and exFAT, which Node
// reads as EISDIR.
const noLinks = new Set(["EXDEV", "EPERM", "ENOTSUP", "EOPNOTSUPP", "ENOSYS", "EMLINK", "EISDIR"]);
// What a drive answers a flush it can't do, and a file one it won't take.
const unsyncable = new Set(["EINVAL", "ENOTSUP", "EOPNOTSUPP", "ENOSYS"]);
const closedToFlush = new Set(["EPERM", "EACCES", "EBUSY", "EROFS"]);
// What a drive that broke, is full or was made read-only for it answers.
const driveFailed = new Set(["EIO", "ENXIO", "ENODEV", "ENOSPC", "EROFS"]);
// What Windows answers a call on a file another program holds.
// A folder whose last file is still going isn't empty yet.
const held = new Set(["EPERM", "EACCES", "EBUSY", "ENOTEMPTY"]);
/** `call`, tried again for about a second while Windows answers that another program, such as a virus scanner, holds its file. */
export const onceLetGo = <A>(
  platform: NodeJS.Platform,
  call: Effect.Effect<A, unknown>,
): Effect.Effect<A, unknown> =>
  Effect.gen(function* () {
    for (let wait = 10; ; wait *= 2) {
      const r = yield* Effect.result(call);
      if (r._tag === "Success") return r.success;
      if (platform !== "win32" || !held.has(codeOf(r.failure)) || wait > 640)
        return yield* Effect.fail(r.failure);
      yield* Effect.promise(() => fileOps.pause(wait));
    }
  });
// What a look at a path answers when nothing is there.
const absent = new Set(["ENOENT", "ENOTDIR"]);

/** A file open to read (`openRead`). */
export interface OpenFile {
  readonly stat: FileStat;
  readonly read: (at: number, length: number) => Effect.Effect<Uint8Array, unknown>;
}
// Makes the file at `p`, which goes again when that fails.
const noneLeft = async (p: string, make: () => unknown): Promise<void> => {
  try {
    await make();
  } catch (e) {
    await fs.promises.rm(p, { force: true }).catch(() => undefined);
    throw e;
  }
};

// Reads back from the end, a block at a time, to the last byte that isn't 0.
const dataEndOf = async (p: string, alive: () => void): Promise<number> => {
  const h = await fs.promises.open(p, "r");
  try {
    const block = Buffer.alloc(1 << 20);
    let end = (await h.stat()).size;
    while (end > 0) {
      const from = Math.max(0, end - block.length);
      const { bytesRead } = await h.read(block, 0, end - from, from);
      for (let i = bytesRead - 1; i >= 0; i--) if (block[i] !== 0) return from + i + 1;
      end = from;
      alive();
    }
    return 0;
  } finally {
    await h.close();
  }
};

// A file as the core reads it: `mtime` in whole milliseconds; `link`, a
// symbolic link, only from `lstat`; `mode`, `uid`, `ino` and `dev` as the OS
// gives them.
export interface FileStat {
  readonly size: number;
  readonly mtime: number;
  readonly dir: boolean;
  readonly file: boolean;
  readonly link: boolean;
  readonly mode: number;
  readonly uid: number;
  readonly ino: number;
  readonly dev: number;
  // The file's identity, `dev:ino` exactly as the OS gives them, which
  // `ino` and `dev` may round: it stays with the file through a rename or a
  // move on its volume, never to another volume, and the OS may give it to
  // another file once this one is deleted.
  readonly id: string;
  // The system's own time of the file's last change, as exactly as the drive
  // keeps it, if it does: only to be compared.
  readonly changed: string;
  // When the file was made, in whole milliseconds, where the drive keeps
  // that; absent where it doesn't.
  readonly birth?: number;
}
// A time in whole milliseconds as Node's number stat gives it, its seconds
// and nanoseconds added in floating point, which a fraction just under the
// next millisecond rounds up: what older cores recorded, so a file they
// recorded still reads unchanged.
const msOf = (ns: bigint) =>
  Math.trunc(Number(ns / 1_000_000_000n) * 1e3 + Number(ns % 1_000_000_000n) / 1e6);
const statOf = (s: fs.BigIntStats): FileStat => ({
  size: Number(s.size),
  mtime: msOf(s.mtimeNs),
  dir: s.isDirectory(),
  file: s.isFile(),
  link: s.isSymbolicLink(),
  mode: Number(s.mode),
  uid: Number(s.uid),
  ino: Number(s.ino),
  dev: Number(s.dev),
  id: `${s.dev}:${s.ino}`,
  changed: String(s.ctimeNs),
  ...(s.birthtimeNs > 0n ? { birth: msOf(s.birthtimeNs) } : {}),
});

// One name in a folder, and what it is.
export interface Entry {
  readonly name: string;
  readonly dir: boolean;
  readonly file: boolean;
  readonly link: boolean;
}

// A file written a piece at a time, from its start or after what it holds.
/** A file hash: SHA-256, given in hex, or SHA-512, given in base64. */
export type Digest = "sha256" | "sha512";

export interface Writer {
  readonly write: (chunk: Uint8Array) => Effect.Effect<void, unknown>;
  readonly close: Effect.Effect<void>;
}

/** A file another program writes too, held open (`Files.open`). */
export interface Opened {
  readonly size: Effect.Effect<number, unknown>;
  // Up to `length` bytes from `at`: fewer where the file ends.
  readonly read: (at: number, length: number) => Effect.Effect<Uint8Array, unknown>;
  readonly write: (at: number, bytes: Uint8Array) => Effect.Effect<void, unknown>;
  readonly truncate: (size: number) => Effect.Effect<void, unknown>;
  // Flushes the file to its drive.  Once one failed, each later one fails too,
  // though its caller gave up on that one: an OS tells of lost bytes once.
  readonly flush: Effect.Effect<"flushed" | "unable", unknown>;
  // Whether the name it was opened by still leads to it.  Fails where the
  // handle no longer answers, as once its drive was pulled out.
  readonly isNamed: Effect.Effect<boolean, unknown>;
  // Closed too when its scope ends.
  readonly close: Effect.Effect<void>;
}

// A path as Windows' extended-length spelling gives it, `\\?\C:\dir` or
// `\\?\UNC\host\share\dir`, which Node's recursive `mkdir` names the first
// folder it made by, in the plain spelling every other path here has.
export const plainPath = (p: string): string =>
  p.startsWith("\\\\?\\UNC\\") ? `\\\\${p.slice(8)}` : p.startsWith("\\\\?\\") ? p.slice(4) : p;

// The nearest folder of `abs`, itself included, that exists, `resolved`,
// that folder with its links resolved, and `real`, `abs` under it;
// `existing` undefined when nothing up to the root is there.  A link whose
// target is gone, as one into a drive that left with its mount point, is
// followed by what it names, so the path reads as under that drive; links
// that can't be read are kept.  Unguarded: for Host's guard and its own
// timed look (`onShare`), never a caller's own path.
export const resolvePath = async (
  abs: string,
  links = 0,
): Promise<{
  readonly existing: string | undefined;
  readonly resolved: string;
  readonly real: string;
}> => {
  let existing = abs;
  while (!(await reachable(existing))) {
    // As many links as the OS follows in one path (Linux's MAXSYMLINKS).
    const target =
      links < 40 ? await fs.promises.readlink(existing).catch(() => undefined) : undefined;
    if (target !== undefined)
      return resolvePath(
        path.join(path.resolve(path.dirname(existing), target), abs.slice(existing.length)),
        links + 1,
      );
    const up = path.dirname(existing);
    if (up === existing) return { existing: undefined, resolved: abs, real: abs };
    existing = up;
  }
  const resolved = await fs.promises.realpath(existing).catch(() => existing);
  return { existing, resolved, real: path.join(resolved, abs.slice(existing.length)) };
};
const reachable = (p: string) =>
  fs.promises.access(p).then(
    () => true,
    () => false,
  );

// Calls `changed` with the name of each entry that changes in `dir`
// (`null` when the OS doesn't say), and with `null` once the watch fails,
// as on Windows when `dir` itself goes, after which it reports nothing;
// `failed`, when given, hears of that failure alone.  It throws when `dir`
// doesn't exist.  Setting it up opens `dir` and may wait on its drive,
// outside the guard: call it only once a guarded call there has answered.
export const watchDir = (
  dir: string,
  changed: (name: string | null) => void,
  failed?: () => void,
): { close(): void } =>
  fs
    .watch(dir, { persistent: false }, (_e, name) => changed(name))
    .on("error", () => {
      failed?.();
      changed(null);
    });
export type WatchDir = typeof watchDir;

// Calls `changed` with the path from `dir` of each entry that changes in
// it or any folder under it (`null` when the OS doesn't say, as Windows
// does when it dropped events), and `failed` once the watch fails, after
// which it reports nothing.  Host uses it on macOS alone (host.ts,
// `watchFolders`).  It throws when `dir` doesn't exist, and opens it as
// `watchDir` does.
export const watchTree = (
  dir: string,
  changed: (name: string | null) => void,
  failed: () => void,
): { close(): void } =>
  fs
    .watch(dir, { persistent: false, recursive: true }, (_e, name) => changed(name))
    .on("error", failed);
export type WatchTree = typeof watchTree;

// Runs a call on `p`, as Host guards it; the call may say it is still
// answering, as a long read does, through `alive`.  `within`: how long it
// may give no answer, in place of the guard's own limit; `flush`, that it is one.
export type Guard = <A>(
  p: string,
  call: (alive: () => void) => Promise<A>,
  o?: { readonly within: number; readonly flush?: true },
) => Effect.Effect<A, unknown>;
const unguarded: Guard = (_p, f) => Effect.tryPromise({ try: () => f(() => {}), catch: (e) => e });

// Whether the drive a path is on has left, for the calls below to ask at
// their two exits.  Host's reads a fresh mount table (host.ts, `goneAfter`).
export type Gone = (p: string) => Effect.Effect<boolean>;

// Waits while the drive a path is on gives no answer to a call already
// given up on: true once each such call ended, however it did, which the OS
// sees to for a drive that left; false at once when none is out.
export type Answered = (p: string) => Effect.Effect<boolean>;

// Whether a flush after a rename puts the whole of it on the drive a path is
// on, for `syncNames` and `syncRenamed`, which flush no name where it
// doesn't.  Host's reads the mount table (host.ts, `renamesWhole`).
export type RenamesWhole = (p: string) => Effect.Effect<boolean>;

// The folders that took a new folder, whose name no flush has put on its
// drive yet (`syncNames`).  Shared by every service here: Host makes folders
// through a raw one on a volume that can't leave.  Each with a mark of its
// latest folder, so a flush forgets none made while it ran.
const tookFolders = new Map<string, symbol>();

export const makeFiles = (
  guard: Guard = unguarded,
  platform: NodeJS.Platform = process.platform,
  gone?: Gone,
  answered: Answered = () => Effect.succeed(false),
  renamesWhole: RenamesWhole = () => Effect.succeed(true),
) => {
  const on = <A>(
    p: string,
    f: (alive: () => void) => A | Promise<A>,
    o?: { readonly within: number; readonly flush?: true },
  ) => guard(p, async (alive) => f(alive), o);
  // A call whose errors with these codes come back as values.
  const answering = <A, B>(
    p: string,
    f: () => unknown,
    done: A,
    as: ReadonlyArray<readonly [(code: string) => boolean, B]>,
  ): Effect.Effect<A | B, unknown> =>
    on(p, async () => {
      try {
        await f();
        return done;
      } catch (e) {
        const hit = as.find(([is]) => is(codeOf(e)));
        if (hit !== undefined) return hit[1];
        throw e;
      }
    });
  const taken = (c: string) => c === "EEXIST";
  const tooLong = (c: string) => c === "ENAMETOOLONG";

  // Undefined when nothing is there.
  const orAbsent = <A>(e: unknown): A | undefined => {
    if (absent.has(codeOf(e))) return undefined;
    throw e;
  };
  // A call whose answer says nothing was there, or that failed other than
  // `Offline`, asks `gone` about each path it touched: a drive that left
  // answers every such call as a missing file or a disk error, never
  // `Offline`, and one that is there leaves the answer as it was.  A
  // file absent while its drive is away is offline, never gone, said once
  // here for every caller.
  const checked = <A>(
    paths: ReadonlyArray<string>,
    nothing: (a: A) => boolean,
    call: Effect.Effect<A, unknown>,
  ): Effect.Effect<A, unknown> =>
    gone === undefined
      ? call
      : Effect.gen(function* () {
          const r = yield* Effect.result(call);
          const again = r._tag === "Failure" ? Effect.fail(r.failure) : Effect.succeed(r.success);
          if (r._tag === "Failure" ? isOffline(r.failure) : !nothing(r.success))
            return yield* again;
          for (const p of paths)
            if (yield* gone(p)) return yield* Effect.fail(new Offline({ path: p }));
          return yield* again;
        });
  const flushes = Semaphore.makeUnsafe(FLUSHES);
  // The files whose drive lost some of them, by identity, and where each was
  // then (`sync`).
  const lost = new Map<string, { readonly error: LostBytes; readonly file: string }>();
  const idOf = async (p: string) =>
    fs.promises.lstat(p, { bigint: true }).then(
      (s) => statOf(s).id,
      () => "",
    );
  // Runs a call that removes the file at `p`, or leaves in it only bytes that
  // are written after it or are known to be on the drive.
  const renewing = async <A>(p: string, call: () => Promise<A>): Promise<A> => {
    const id = lost.size === 0 ? "" : await idOf(p);
    const done = await call();
    lost.delete(id);
    return done;
  };
  // For a call whose answer never says nothing was there: only a failure asks.
  const noEmptyAnswer = () => false;
  const stat = (p: string): Effect.Effect<FileStat | undefined, unknown> =>
    checked(
      [p],
      (s) => s === undefined,
      on(p, () => fs.promises.stat(p, { bigint: true }).then(statOf, orAbsent<FileStat>)),
    );

  const exists = (p: string): Effect.Effect<boolean, unknown> =>
    Effect.map(stat(p), (s) => s !== undefined);
  // A rename Windows refuses is tried again (the module's comment).
  const rename = (from: string, dest: string): Effect.Effect<void, unknown> =>
    checked(
      [from, dest],
      noEmptyAnswer,
      onceLetGo(platform, Effect.asVoid(on(dest, () => fileOps.rename(from, dest)))),
    );
  // Flushes a file or folder under the name a rename just gave it, on Linux
  // alone: FAT keeps where a file's bytes are, and how many, beside its name,
  // and Linux writes that under a new name up to half a minute later.  Until
  // then a stick pulled out holds the name with nothing behind it.  Not where
  // the flush would write the new name alone (`renamesWhole`): a stick pulled
  // out then holds the file's bytes under both names, and deleting either
  // frees them for the next file written.  Fails as `syncFolder` does.
  const syncRenamed = (p: string): Effect.Effect<void, unknown> =>
    platform !== "linux"
      ? Effect.void
      : Effect.flatMap(renamesWhole(p), (whole) =>
          whole ? Effect.asVoid(flushName(p)) : Effect.void,
        );
  // `syncFolder`, waiting its turn; a drive that left can answer as one that can't.
  const flushName = (p: string) =>
    flushes.withPermits(1)(
      checked(
        [p],
        (flushed) => flushed === "unable",
        on(p, () => fileOps.syncFolder(p), { within: FLUSH_MS, flush: true }),
      ),
    );
  // Whether to ask a drive again that gave no answer: once it answers, or
  // at once, one time in a row, where it did before it could be waited for.
  const askAgain = (p: string) => {
    let answering = false;
    return (e: unknown): Effect.Effect<boolean> =>
      !isOffline(e)
        ? Effect.succeed(false)
        : Effect.map(answered(p), (waited) => {
            const again = waited || !answering;
            answering = !waited;
            return again;
          });
  };
  const finish = (
    from: string,
    dest: string,
    silent: Effect.Effect<void> = Effect.void,
  ): Effect.Effect<void, unknown> =>
    Effect.gen(function* () {
      const telling = Effect.tapError((e: unknown) => (isOffline(e) ? silent : Effect.void));
      // Flushed once: a second flush after one that failed succeeds, the
      // bytes it lost forgotten, so the first one's own answer is waited for.
      let flush: Promise<Flushed> | undefined;
      const ask = askAgain(from);
      yield* checked(
        [from],
        noEmptyAnswer,
        flushes
          .withPermits(1)(
            on(from, () => (flush = Promise.resolve(fileOps.sync(from))), {
              within: FLUSH_MS,
              flush: true,
            }),
          )
          .pipe(
            telling,
            Effect.catchIf(
              (e) => isOffline(e) && flush !== undefined,
              // Its answer is told once the drive counts as answering again, so
              // a failure is read as the file's, not as a drive offline.
              () =>
                Effect.tryPromise({ try: () => flush!, catch: (e) => e }).pipe(
                  Effect.result,
                  Effect.tap(() => answered(from)),
                  Effect.flatMap(Effect.fromResult),
                ),
            ),
            Effect.retry({ while: (e) => (flush === undefined ? ask(e) : Effect.succeed(false)) }),
          ),
      );
      let asked = false;
      yield* Effect.gen(function* () {
        // The rename that got no answer may have happened since.
        const done = asked && !(yield* exists(from)) && (yield* exists(dest));
        asked = true;
        if (!done) yield* rename(from, dest);
        yield* syncRenamed(dest);
      }).pipe(telling, Effect.retry({ while: askAgain(from) }));
    });

  // Waits its turn (`FLUSHES`) before its own time starts.  Fails
  // `LostBytes` for a file its drive lost some of, at each flush until the
  // file is removed, cut or written anew here: though its caller gave up on
  // the flush that said so, and under any name it got since.  Only this
  // process knows of it.
  const sync = (file: string): Effect.Effect<Flushed, unknown> =>
    flushes.withPermits(1)(
      checked(
        [file],
        noEmptyAnswer,
        on(
          file,
          async () => {
            const flushed = await fileOps.sync(file).catch((e: unknown) => {
              if (e instanceof LostBytes && e.id !== undefined) lost.set(e.id, { error: e, file });
              throw e;
            });
            // Looked at once this flush is over, since one still out beside
            // it may have been told of the loss.
            const loss = lost.size === 0 ? undefined : lost.get(await idOf(file));
            if (loss !== undefined) throw loss.error;
            return flushed;
          },
          { within: FLUSH_MS, flush: true },
        ),
      ),
    );
  // `sync`, asked again for about a second while another program holds the
  // file on Windows, as a virus scanner does one just made (`onceLetGo`).
  const stillHeld = { code: "EBUSY" };
  const syncOnceLetGo = (file: string): Effect.Effect<Flushed, unknown> =>
    onceLetGo(
      platform,
      Effect.flatMap(sync(file), (flushed) =>
        flushed === "refused" ? Effect.fail<unknown>(stillHeld) : Effect.succeed(flushed),
      ),
    ).pipe(
      Effect.catchIf(
        (e) => e === stillHeld,
        () => Effect.succeed("refused" as const),
      ),
    );

  // A folder named with a dot, as a download's work folder, is hidden on
  // Windows too, whose Explorer shows such names: other systems hide them.
  // One it can't mark stays shown: on a share that keeps no attributes, at
  // a path longer than `attrib` takes (260 characters), or on a drive that
  // gives no answer in `HIDE_MS`, since every download's work folder waits
  // its turn behind this one.
  const hide = (dir: string) =>
    Effect.promise(
      () =>
        new Promise<void>((done) => {
          // `timeout` kills it, which a call stuck in the drive may outlast.
          const late = setTimeout(done, HIDE_MS);
          execFile(
            path.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", "attrib.exe"),
            ["+H", dir],
            { windowsHide: true, timeout: HIDE_MS },
            () => {
              clearTimeout(late);
              done();
            },
          );
        }),
    );
  const mkdirFirst = (
    dir: string,
    mode?: number,
  ): Effect.Effect<{ readonly first: string | undefined } | "too_long", unknown> =>
    Effect.tap(
      on(dir, async () => {
        try {
          const first = await fs.promises.mkdir(
            dir,
            mode === undefined ? { recursive: true } : { recursive: true, mode },
          );
          if (first !== undefined && platform !== "win32")
            for (let made = path.resolve(dir); made.startsWith(first); made = path.dirname(made))
              tookFolders.set(path.dirname(made), Symbol());
          return { first: first === undefined || platform !== "win32" ? first : plainPath(first) };
        } catch (e) {
          if (tooLong(codeOf(e))) return "too_long" as const;
          // Windows refuses to make a drive's own root, where it answers of
          // any other folder that it is there.
          if (platform === "win32" && refusedByOs(e) && isRoot(dir))
            if ((await fs.promises.stat(dir).catch(() => undefined))?.isDirectory() === true)
              return { first: undefined };
          throw e;
        }
      }),
      (r) =>
        r !== "too_long" &&
        r.first !== undefined &&
        platform === "win32" &&
        path.basename(dir).startsWith(".")
          ? hide(dir)
          : Effect.void,
    );

  // Puts a whole copy of the file at `from`, on its drive, at `dest`, where
  // nothing is and which may be on another one.  Each piece is a call of its
  // own on the drive it is read from or written to, so either going quiet or
  // leaving is told as that one's; and the pieces are flushed as they go, so a
  // slow drive isn't left with minutes of them at the end.  `wrote` hears how
  // many bytes are there.  It stops between pieces, and leaves nothing of a
  // copy that isn't whole.
  const copyWhole = (
    from: string,
    dest: string,
    wrote: (bytes: number) => Effect.Effect<void> = () => Effect.void,
  ): Effect.Effect<void, CopyFailed> => {
    const at = <A>(p: string, call: Effect.Effect<A, unknown>) =>
      Effect.mapError(
        checked([p], noEmptyAnswer, call),
        (cause) => new CopyFailed({ path: p, cause }),
      );
    // Let go of whatever the drive answers: Windows refuses to delete or move
    // a file still open, and one that is quiet is not waited for.
    const opened = (p: string, flags: string) =>
      Effect.acquireRelease(
        at(
          p,
          on(p, () => fs.promises.open(p, flags)),
        ),
        (h) =>
          Effect.suspend(() => {
            const closed = h.close().catch(() => undefined);
            return Effect.ignore(on(p, () => closed));
          }),
      );
    return Effect.scoped(
      Effect.gen(function* () {
        const source = yield* opened(from, "r");
        const { size } = yield* at(
          from,
          on(from, () => source.stat()),
        );
        // Registered before the file is opened, so it runs once it is closed.
        let made = false;
        yield* Effect.addFinalizer((exit) =>
          made && Exit.isFailure(exit)
            ? Effect.ignore(on(dest, () => fs.promises.rm(dest, { force: true })))
            : Effect.void,
        );
        // Never a file that is there: through another mount it may be `from`.
        const out = yield* opened(dest, "wx");
        made = true;
        const flush = at(
          dest,
          flushes.withPermits(1)(
            on(dest, () => fileOps.flush(out), { within: FLUSH_MS, flush: true }),
          ),
        );
        const piece = Buffer.allocUnsafe(COPY_PIECE);
        let copied = 0;
        let flushed = 0;
        while (true) {
          const { bytesRead } = yield* at(
            from,
            on(from, () => source.read(piece, 0, piece.length, copied)),
          );
          if (bytesRead === 0) break;
          for (let done = 0; done < bytesRead;) {
            const { bytesWritten } = yield* at(
              dest,
              on(dest, () => out.write(piece, done, bytesRead - done, copied + done), {
                within: FLUSH_MS,
              }),
            );
            done += bytesWritten;
          }
          copied += bytesRead;
          if (copied - flushed >= COPY_FLUSH) {
            yield* flush;
            flushed = copied;
          }
          yield* wrote(copied);
        }
        yield* flush;
        const there = yield* at(
          dest,
          on(dest, () => out.stat()),
        );
        if (there.size !== size || copied !== size)
          return yield* new CopyFailed({
            path: dest,
            cause: new Error(`copied ${there.size} of ${size} bytes`),
          });
      }),
    );
  };

  return {
    // A file or folder, or undefined when nothing is there.
    stat,
    // The same, without following a link at `p`.
    lstat: (p: string): Effect.Effect<FileStat | undefined, unknown> =>
      checked(
        [p],
        (s) => s === undefined,
        on(p, () => fs.promises.lstat(p, { bigint: true }).then(statOf, orAbsent<FileStat>)),
      ),
    exists,
    // Whether the OS lets this user reach `p`, or write it: false for any
    // refusal, nothing there included.
    access: (p: string, writable = false): Effect.Effect<boolean, unknown> =>
      checked(
        [p],
        (ok) => !ok,
        on(p, () =>
          fs.promises.access(p, writable ? fs.constants.W_OK : fs.constants.F_OK).then(
            () => true,
            () => false,
          ),
        ),
      ),
    // The bytes free to this user in a folder it may write; `untold` where its
    // drive reports no sizes at all, as some FUSE mounts, which isn't a full
    // one; undefined when `dir` isn't such a folder.  Unchecked: Host's own
    // look at a folder.
    room: (dir: string): Effect.Effect<number | "untold" | undefined, unknown> =>
      on(dir, async () => {
        try {
          if (!(await fs.promises.stat(dir)).isDirectory()) return undefined;
          await fs.promises.access(dir, fs.constants.W_OK);
          const s = await fs.promises.statfs(dir);
          return s.blocks === 0 ? "untold" : s.bavail * s.bsize;
        } catch {
          return undefined;
        }
      }),
    // The bytes the drive a folder is on holds in all, free or not; undefined
    // where it doesn't say.  Unchecked.
    driveSize: (dir: string): Effect.Effect<number | undefined, unknown> =>
      on(dir, () =>
        fs.promises.statfs(dir).then(
          (s) => s.blocks * s.bsize || undefined,
          () => undefined,
        ),
      ),
    // `resolvePath`, guarded on the path as given.  Unchecked.
    resolve: (abs: string) => on(abs, () => resolvePath(abs)),
    // `p` with its links resolved, as the OS spells it.
    realpath: (p: string): Effect.Effect<string, unknown> =>
      checked(
        [p],
        noEmptyAnswer,
        on(p, () => fs.promises.realpath(p)),
      ),
    readlink: (p: string): Effect.Effect<string, unknown> =>
      checked(
        [p],
        noEmptyAnswer,
        on(p, () => fs.promises.readlink(p)),
      ),
    // The names in a folder; none when it isn't there.
    readdir: (dir: string): Effect.Effect<ReadonlyArray<string>, unknown> =>
      checked(
        [dir],
        (names) => names.length === 0,
        on(dir, () =>
          fs.promises.readdir(dir).catch((e: unknown) => {
            if (absent.has(codeOf(e))) return [];
            throw e;
          }),
        ),
      ),
    // The names in a folder, with what each is; none when nothing is
    // there.  A file in its place fails, as something in the way.
    // `within`: how long, in ms, it may give no answer before its volume
    // counts as offline, where the usual 5 s would be too short.
    entries: (dir: string, within?: number): Effect.Effect<ReadonlyArray<Entry>, unknown> =>
      checked(
        [dir],
        (es) => es.length === 0,
        on(
          dir,
          () =>
            fs.promises.readdir(dir, { withFileTypes: true }).then(
              (es) =>
                es.map((e) => ({
                  name: e.name,
                  dir: e.isDirectory(),
                  file: e.isFile(),
                  link: e.isSymbolicLink(),
                })),
              (e: unknown) => {
                if (codeOf(e) === "ENOENT") return [];
                throw e;
              },
            ),
          within === undefined ? undefined : { within },
        ),
      ),
    // A file's bytes, or its first `bytes` of them; undefined when nothing
    // is there, or a FIFO or a device, which it never reads: a read of one
    // may never end.  What it opened is what it judges, so one put at the
    // path after a look at it is never read either.  A folder fails EISDIR,
    // and a socket, which no open reaches, fails too.  `within`: how long it
    // may give no answer, as `openRead`'s.
    read: (
      p: string,
      bytes?: number,
      within?: number,
    ): Effect.Effect<Buffer | undefined, unknown> =>
      checked(
        [p],
        (b) => b === undefined,
        on(
          p,
          async () => {
            try {
              // Not blocking, an open of a FIFO answers at once; and a
              // terminal never becomes the daemon's own.  Windows has neither
              // flag, nor a FIFO a path opens.
              const h = await fs.promises.open(
                p,
                fs.constants.O_RDONLY |
                  (fs.constants.O_NONBLOCK ?? 0) |
                  (fs.constants.O_NOCTTY ?? 0),
              );
              try {
                const st = await h.stat();
                if (!st.isFile() && !st.isDirectory()) return undefined;
                if (bytes === undefined) return await h.readFile();
                const b = Buffer.alloc(bytes);
                const { bytesRead } = await h.read(b, 0, bytes, 0);
                return b.subarray(0, bytesRead);
              } finally {
                await h.close();
              }
            } catch (e) {
              return orAbsent<Buffer>(e);
            }
          },
          within === undefined ? undefined : { within },
        ),
      ),
    // The regular file at `p`, open to be read piece by piece until the scope
    // ends; undefined where nothing is there, or anything but a file.  `stat`
    // is of what was opened, so a caller that knows which file it wants can
    // tell another put at the path.  A read past the end gives no bytes.
    // `within`: how long a read, or the close, may give no answer, as one of a
    // file a cloud drive still has to get.
    openRead: (
      p: string,
      within: number,
    ): Effect.Effect<OpenFile | undefined, unknown, Scope.Scope> =>
      Effect.gen(function* () {
        // An open that answers only once it was given up on belongs to nobody, so it is closed here.
        let over = false;
        const h = yield* Effect.acquireRelease(
          checked(
            [p],
            (x) => x === undefined,
            on(p, async () => {
              const x = await fs.promises
                .open(
                  p,
                  fs.constants.O_RDONLY |
                    (fs.constants.O_NONBLOCK ?? 0) |
                    (fs.constants.O_NOCTTY ?? 0),
                )
                .catch(orAbsent<fs.promises.FileHandle>);
              if (over) await x?.close();
              return x;
            }).pipe(Effect.onError(() => Effect.sync(() => void (over = true)))),
          ),
          (x) => {
            const closed = x?.close().catch(() => undefined);
            return Effect.ignore(on(p, () => closed, { within }));
          },
        );
        if (h === undefined) return undefined;
        const st = yield* on(p, () => h.stat({ bigint: true }).then(statOf));
        if (!st.file) return undefined;
        return {
          stat: st,
          read: (at: number, length: number) =>
            on(
              p,
              async () => {
                const b = Buffer.allocUnsafe(length);
                const { bytesRead } = await h.read(b, 0, length, at);
                return b.subarray(0, bytesRead);
              },
              { within },
            ),
        };
      }),
    // A folder and the folders above it; `mode`, those it makes.  On
    // Windows a folder it makes whose name starts with a dot is hidden, as
    // other systems hide it.  Host's own `mkdir` replaces it, checking what
    // it made.
    mkdir: (dir: string, mode?: number): Effect.Effect<"made" | "too_long", unknown> =>
      Effect.map(mkdirFirst(dir, mode), (r) => (r === "too_long" ? r : ("made" as const))),
    // `mkdir`, answering the first folder it made, the highest of those it
    // made, undefined when every folder was there.  Only Host's checked
    // `mkdir` reads it, to take back what a drive that went mid-make left
    // at its old mount point.
    mkdirFirst,
    // A new folder named `prefix` and six characters more.
    mkdtemp: (prefix: string): Effect.Effect<string, unknown> =>
      checked(
        [prefix],
        noEmptyAnswer,
        on(prefix, () => fs.promises.mkdtemp(prefix)),
      ),
    chmod: (p: string, mode: number): Effect.Effect<void, unknown> =>
      checked(
        [p],
        noEmptyAnswer,
        on(p, () => fs.promises.chmod(p, mode)),
      ),
    // A hard link at `dest`, never replacing a file there.
    link: (
      from: string,
      dest: string,
    ): Effect.Effect<"linked" | "taken" | "too_long" | "no_links", unknown> =>
      checked(
        [from, dest],
        noEmptyAnswer,
        answering(dest, () => fileOps.link(from, dest), "linked" as const, [
          [taken, "taken" as const],
          [tooLong, "too_long" as const],
          [(c) => noLinks.has(c), "no_links" as const],
        ]),
      ),
    // A new file holding `text`, never replacing one there.
    createNew: (
      p: string,
      text: string | Uint8Array = "",
    ): Effect.Effect<"made" | "taken" | "too_long", unknown> =>
      checked(
        [p],
        noEmptyAnswer,
        answering(p, () => fileOps.createNew(p, text), "made" as const, [
          [taken, "taken" as const],
          [tooLong, "too_long" as const],
        ]),
      ),
    rename,
    // Gone, with whatever it holds; nothing when it wasn't there, unless
    // the drive it was on has left.  `once`: one Windows refuses isn't tried
    // again, for a caller with many to delete that comes back to them.
    remove: (p: string, once = false): Effect.Effect<void, unknown> => {
      const call = on(p, async () => {
        try {
          await renewing(p, () => fs.promises.rm(p, { recursive: true }));
          for (const [id, l] of lost) if (l.file.startsWith(p + path.sep)) lost.delete(id);
          return true;
        } catch (e) {
          if (absent.has(codeOf(e))) return false;
          throw e;
        }
      });
      return Effect.asVoid(
        checked([p], (found) => !found, once ? call : onceLetGo(platform, call)),
      );
    },
    // A file removed only while it is still empty, as best it can: one the
    // OS won't remove, such as one another program holds open on Windows,
    // stays.  Fails only `Offline`.
    removeIfEmpty: (p: string): Effect.Effect<void, Offline> =>
      checked(
        [p],
        noEmptyAnswer,
        on(p, async () => {
          if ((await fs.promises.stat(p)).size === 0) await fs.promises.rm(p, { force: true });
        }),
      ).pipe(Effect.catch((e) => (isOffline(e) ? Effect.fail(e) : Effect.void))),
    // A folder removed only while it holds nothing, as best it can: one
    // that holds anything, or that the OS won't remove, stays.  Unchecked:
    // Host's `mkdir` takes back what it made with it.
    removeFolderIfEmpty: (p: string): Effect.Effect<void> =>
      Effect.ignore(on(p, () => fs.promises.rmdir(p))),
    // A file holding `text`, replacing one there; `mode`, a new file's.  None
    // is left when it fails, since a later write must not go into one a write
    // failed in (`truncate`).
    write: (p: string, text: string, mode?: number): Effect.Effect<void, unknown> =>
      checked(
        [p],
        noEmptyAnswer,
        on(p, () =>
          noneLeft(p, () =>
            renewing(p, () => fs.promises.writeFile(p, text, mode === undefined ? {} : { mode })),
          ),
        ),
      ),
    // Adds to the end of the regular file at `p`, and has it on its drive
    // before it answers.  `what` reads the file's first and last bytes and says
    // what to add; where it says nothing, or nothing is there, nothing is done
    // and the answer is false.  What the file holds is never written over, cut
    // or moved, also while another program writes to it: the system itself puts
    // each byte after the last.  So a write that fails or is cut short, as by a
    // power cut, leaves at most a part of what was added, at the end.
    append: (
      p: string,
      what: (head: Buffer, tail: Buffer) => string | undefined,
    ): Effect.Effect<boolean, unknown> =>
      checked(
        [p],
        (added) => !added,
        on(
          p,
          async () => {
            const { O_RDWR, O_APPEND, O_NONBLOCK = 0 } = fs.constants;
            const h = await fs.promises
              .open(p, O_RDWR | O_APPEND | O_NONBLOCK)
              .catch(orAbsent<fs.promises.FileHandle>);
            if (h === undefined) return false;
            try {
              const st = await h.stat();
              if (!st.isFile()) return false;
              const part = async (at: number, length: number) => {
                const b = Buffer.alloc(length);
                return b.subarray(0, (await h.read(b, 0, length, at)).bytesRead);
              };
              const text = what(
                await part(0, Math.min(st.size, HEAD)),
                await part(Math.max(0, st.size - TAIL), Math.min(st.size, TAIL)),
              );
              if (text === undefined) return false;
              const bytes = Buffer.from(text);
              for (let done = 0; done < bytes.length;)
                done += (await h.write(bytes, done, bytes.length - done)).bytesWritten;
              await fileOps.flush(h);
              return true;
            } finally {
              await h.close();
            }
          },
          { within: APPEND_MS },
        ),
      ),
    // A file cut to its first `size` bytes, so that a program may add to it.
    // One that is no longer is made a byte longer first, for macOS (27.0): a
    // FAT or exFAT drive that ran out of room during a write keeps a stretch of
    // that file which loses whatever is written to it next, shows it only once
    // it is mounted again, and lets go of it only when the file gets shorter.
    truncate: (p: string, size: number): Effect.Effect<void, unknown> =>
      checked(
        [p],
        noEmptyAnswer,
        on(p, () =>
          renewing(p, async () => {
            if ((await fs.promises.stat(p)).size <= size) await fs.promises.truncate(p, size + 1);
            await fs.promises.truncate(p, size);
          }),
        ),
      ),
    // How long a file is without the zeros it ends in.
    dataEnd: (p: string): Effect.Effect<number, unknown> =>
      checked(
        [p],
        noEmptyAnswer,
        on(p, (alive) => dataEndOf(p, alive)),
      ),
    // Keeps the system from forgetting a folder until what it answers is run.
    // An answer that comes once the call was given up on or stopped is let go
    // of at once.
    hold: (dir: string): Effect.Effect<Effect.Effect<void>, unknown> =>
      Effect.suspend(() => {
        let handle: fs.promises.FileHandle | undefined;
        let over = false;
        const close = () => {
          over = true;
          void handle?.close().catch(() => undefined);
        };
        return checked(
          [dir],
          noEmptyAnswer,
          on(dir, async () => {
            handle = await fs.promises.open(dir, "r");
            if (over) close();
          }),
        ).pipe(
          Effect.as(Effect.sync(close)),
          Effect.onError(() => Effect.sync(close)),
        );
      }),
    // The file at `p`, held open until the scope ends; undefined when nothing
    // is there.  A program may write, rename or delete it meanwhile.
    open: (p: string): Effect.Effect<Opened | undefined, unknown, Scope.Scope> =>
      Effect.gen(function* () {
        let h: fs.promises.FileHandle | undefined;
        let over = false;
        // Not waited for: a quiet drive may never answer.  One that opens once
        // the call was given up on is let go of at once.
        const letGo = () => void h?.close().catch(() => undefined);
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            over = true;
            letGo();
          }),
        );
        yield* checked(
          [p],
          () => h === undefined,
          on(p, async () => {
            h = await fs.promises.open(p, "r+").catch(orAbsent<fs.promises.FileHandle>);
            if (over) letGo();
          }),
        );
        return h;
      }).pipe(
        Effect.map((h): Opened | undefined => {
          if (h === undefined) return undefined;
          const ask = <A>(call: () => Promise<A>) => checked([p], noEmptyAnswer, on(p, call));
          // What changes the file goes one after another, in the order asked for:
          // a write its caller gave up on never lands after a later cut.
          let last: Promise<unknown> = Promise.resolve();
          const inTurn = <A>(call: () => Promise<A>) => {
            const done = last.then(call);
            last = done.catch(() => undefined);
            return done;
          };
          let flushed: Promise<"flushed" | "unable"> = Promise.resolve("flushed");
          const flushNow = () => {
            const before = flushed;
            return (flushed = inTurn(() => before.then(() => fileOps.flush(h))));
          };
          return {
            size: ask(async () => (await h.stat()).size),
            read: (at, length) =>
              ask(async () => {
                const b = Buffer.alloc(length);
                return b.subarray(0, (await h.read(b, 0, length, at)).bytesRead);
              }),
            // As long as a flush may take: a drive that can't keep holes fills
            // them with zeros first.
            write: (at, bytes) =>
              checked(
                [p],
                noEmptyAnswer,
                on(p, () => inTurn(async () => void (await h.write(bytes, 0, bytes.length, at))), {
                  within: FLUSH_MS,
                  flush: true,
                }),
              ),
            truncate: (size) => ask(() => inTurn(() => h.truncate(size))),
            flush: flushes.withPermits(1)(
              checked(
                [p],
                noEmptyAnswer,
                on(p, flushNow, {
                  within: FLUSH_MS,
                  flush: true,
                }),
              ),
            ),
            isNamed: checked(
              [p],
              (is) => !is,
              on(p, async () => {
                const own = statOf(await h.stat({ bigint: true })).id;
                return own === (await idOf(p));
              }),
            ),
            close: Effect.ignore(on(p, () => h.close())),
          };
        }),
      ),
    // A file written a piece at a time: from its start, or after what it
    // holds when `append`.  Each piece is a call of its own.
    writer: (p: string, append: boolean): Effect.Effect<Writer, unknown> =>
      Effect.map(
        checked(
          [p],
          noEmptyAnswer,
          on(p, () => fs.promises.open(p, append ? "a" : "w")),
        ),
        (h): Writer => ({
          write: (chunk) =>
            Effect.asVoid(
              checked(
                [p],
                noEmptyAnswer,
                on(p, () => h.write(chunk)),
              ),
            ),
          close: Effect.promise(() => h.close().catch(() => undefined)),
        }),
      ),
    // A copy of a file, guarded on the drive it is read from; none is left
    // when it fails, as `write`'s.
    copy: (from: string, dest: string): Effect.Effect<void, unknown> =>
      checked(
        [from, dest],
        noEmptyAnswer,
        on(from, (alive) => noneLeft(dest, () => fileOps.copy(from, dest, alive))),
      ),
    copyWhole,
    // A file's SHA-256 in hex, or its SHA-512 in base64, as an update feed
    // lists it.
    hash: (file: string, digest: Digest = "sha256"): Effect.Effect<string, unknown> =>
      checked(
        [file],
        noEmptyAnswer,
        on(file, (alive) => fileOps.hash(file, alive, digest)),
      ),
    foldsCase: (a: string, b: string): Effect.Effect<boolean | undefined, unknown> =>
      // Always asks `gone`: a drive that left leaves its mount point to the
      // folder above, which answers for another drive.
      checked(
        [a, b],
        () => true,
        on(a, () => fileOps.foldsCase(a, b)),
      ),
    sync,
    syncOnceLetGo,
    // Puts the names these files have on their drives, so that a power cut, or
    // a drive pulled out right after, leaves them there: a rename alone may
    // stay in memory for half a minute.  Each folder is flushed once, however
    // many of the files it holds, as one flush takes about as long as a small
    // file's own; the names of folders this process made on the way to them
    // are flushed with them.  Does nothing where a folder can't be flushed, as
    // on Windows, nor where the new names would be there alone (`syncRenamed`).
    // Fails where the drive does, and `Offline` where it left or gives no
    // answer: the names may be lost, even where a later flush succeeds.
    syncNames: (files: ReadonlyArray<string>): Effect.Effect<void, unknown> => {
      if (platform === "win32") return Effect.void;
      return Effect.gen(function* () {
        const whole: Array<string> = [];
        for (const file of files) if (yield* renamesWhole(file)) whole.push(file);
        const dirs = new Set(whole.map((file) => path.dirname(file)));
        for (const dir of tookFolders.keys())
          if ([...dirs].some((d) => d.startsWith(path.join(dir, path.sep)))) dirs.add(dir);
        yield* Effect.forEach(whole, syncRenamed, { discard: true });
        for (const dir of dirs) {
          const latest = tookFolders.get(dir);
          yield* flushName(dir);
          if (tookFolders.get(dir) === latest) tookFolders.delete(dir);
        }
      });
    },
    // `syncNames` for one rename whose folder's list of names can wait.
    syncRenamed,
    // Whether its drive is known to have lost some of a file (`sync`).
    isLost: (file: string): Effect.Effect<boolean, unknown> =>
      Effect.suspend(() =>
        lost.size === 0 ? Effect.succeed(false) : on(file, async () => lost.has(await idOf(file))),
      ),
    answered,
    askAgain,
    // Gives a finished file its name, on its drive first, so a power cut
    // never leaves that name on one that isn't whole.  A drive that gives no
    // answer meanwhile is waited for, however long: one slow to write what it
    // was given, as a USB stick is with gigabytes, gives none until it has.
    // No time says which drive is dead: the OS ends what it asked of one that
    // left or broke, and this then fails, `Offline` where the drive left.
    // `silent` runs each time a call gets none.
    finish,
    refuses: (dir: string, name: string): Effect.Effect<boolean, unknown> =>
      on(dir, () => fileOps.refuses(dir, name)),
  };
};
// The type hides `mkdirFirst`, which stays Host's own: the check of `mkdir`
// against a drive that goes mid-make belongs to Host's instance
// (host.ts), and `dataFolderFiles` is raw.
export type Files = Omit<ReturnType<typeof makeFiles>, "mkdirFirst">;

// The service with no guard, for the core's own data folder, which is
// never on a network share (ARCHITECTURE.md, Daemon), the app's install
// and the OS's own files.  Never for a user's folder, a work folder or a
// file a user picked, which only Host's guarded service reaches.
export const dataFolderFiles: Files = makeFiles();
