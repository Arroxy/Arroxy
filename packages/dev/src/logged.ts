// A process of this checkout started in the background, its output
// appended to a log, and waited for until a lifecycle line it writes there
// says how its start went: the dev daemon's (daemon.ts) and the fixture
// site's (site.ts).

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

/** One lifecycle line a process writes, such as `{"event":"ready"}`. */
export interface Line {
  readonly event: string;
  readonly [field: string]: unknown;
}

// The lifecycle lines in `log` after its first `from` bytes.
const linesOf = (log: string, from: number): ReadonlyArray<Line> =>
  fs
    .readFileSync(log)
    .subarray(from)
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
    env: { NODE_COMPILE_CACHE: compileCache, ...env },
  });
  fs.closeSync(out);
  if (child.pid !== undefined) spawned?.(child.pid);
  const lines = await new Promise<ReadonlyArray<Line>>((done) => {
    const check = () => {
      const lines = linesOf(log, from);
      const up = child.exitCode === null && child.signalCode === null;
      if (up && !lines.some((l) => ends.includes(l.event))) return;
      fs.unwatchFile(log, check);
      child.off("exit", check);
      done(lines);
    };
    child.on("exit", check);
    fs.watchFile(log, { interval: 20 }, check);
    check();
  });
  child.unref();
  return { child, lines };
};
