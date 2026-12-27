// A process of this checkout started in the background, its output
// appended to a log, and waited for until a lifecycle line it writes there
// says how its start went: the dev daemon's (daemon.ts) and the fixture
// site's (site.ts).  And the wait itself (`logGains`), for a log another
// program's process writes, as a packaged app's daemon does.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";

/** The checkout this package is in. */
export const checkout = path.join(import.meta.dirname, "..", "..", "..");

// Node's compile cache for the processes started here, shared by every start
// from this checkout: each is a new process that compiles the same few
// hundred TypeScript modules, a fifth of a start on a slow runner.  Node keys
// an entry by the module's path and contents, so an edited file is compiled
// again.  In the checkout, not the temp folder, which another user of the
// machine may have made first.
const compileCache = path.join(checkout, "node_modules", ".cache", "compile");

/**
 * What a start of this runtime's own binary (`process.execPath`) needs in
 * its environment: where that is Electron, the start opens an app without
 * it, whose icon on a Mac jumps in the Dock.  Plain Node ignores it, so
 * every start here gives it, and no caller has to know its runtime.
 */
export const asNode = { ELECTRON_RUN_AS_NODE: "1" } as const;

/** One lifecycle line a process writes, such as `{"event":"ready"}`. */
export interface Line {
  readonly event: string;
  readonly [field: string]: unknown;
}

// The lifecycle lines in `log` after its first `from` bytes: all of them
// once it is shorter than that, and none while it can't be read.  Only
// those bytes are read, so a look costs what the log gained, however long
// the log is.
const linesOf = (log: string, from: number): ReadonlyArray<Line> => {
  let text: Buffer;
  try {
    const fd = fs.openSync(log, "r");
    try {
      const size = fs.fstatSync(fd).size;
      const start = size < from ? 0 : from;
      text = Buffer.alloc(size - start);
      text = text.subarray(0, fs.readSync(fd, text, 0, text.length, start));
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return [];
  }
  return text
    .toString("utf8")
    .split("\n")
    .flatMap((l) => {
      try {
        const line = JSON.parse(l) as Partial<Line> | null;
        return typeof line?.event === "string" ? [line as Line] : [];
      } catch {
        return [];
      }
    });
};

/**
 * The lifecycle lines `log` holds after its first `from` bytes, once one of
 * `ends` is among them, or once `writer`, when given, has exited without
 * one.  A log shorter than `from` counts whole, as one does that a start
 * moved aside and began again; one that doesn't exist yet holds no line.
 *
 * It reads the log now and every 20 ms, and never waits for the OS to
 * report a change.  A daemon keeps its log open for as long as it runs,
 * and macOS reports a write to a folder's watcher only once the writer
 * closes the file, so a line a running daemon adds wakes no `fs.watch` of
 * its folder.  And Node's watches, `fs.watchFile` too, start a moment after
 * they are asked for: a line that lands in that moment is lost to them.
 */
export const logGains = (
  log: string,
  ends: ReadonlyArray<string>,
  from = 0,
  writer?: ChildProcess,
): Promise<ReadonlyArray<Line>> =>
  new Promise((done) => {
    const check = () => {
      const lines = linesOf(log, from);
      const up = writer === undefined || (writer.exitCode === null && writer.signalCode === null);
      if (up && !lines.some((l) => ends.includes(l.event))) return;
      clearInterval(timer);
      writer?.off("exit", check);
      done(lines);
    };
    const timer = setInterval(check, 20);
    writer?.on("exit", check);
    check();
  });

/**
 * Starts `args` on this runtime in the background, its output appended to
 * `log`, and resolves with the lines it wrote there once one of `ends` is
 * among them, or once it exits without one.  `spawned` hears its PID as
 * soon as it has one.
 */
export const startLogged = async (
  args: ReadonlyArray<string>,
  log: string,
  ends: ReadonlyArray<string>,
  env: NodeJS.ProcessEnv,
  spawned?: (pid: number) => void,
): Promise<{ readonly child: ChildProcess; readonly lines: ReadonlyArray<Line> }> => {
  const out = fs.openSync(log, "a");
  const from = fs.fstatSync(out).size;
  const child = spawn(process.execPath, [...args], {
    detached: true,
    windowsHide: true,
    stdio: ["ignore", out, out],
    env: { NODE_COMPILE_CACHE: compileCache, ...env, ...asNode },
  });
  fs.closeSync(out);
  if (child.pid !== undefined) spawned?.(child.pid);
  const lines = await logGains(log, ends, from, child);
  child.unref();
  return { child, lines };
};
