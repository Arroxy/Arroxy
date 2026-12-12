// Node's `spawn`, with a start failure always reported the one way.
//
// Node emits some start failures as `error` (ENOENT, EACCES, EAGAIN, EMFILE,
// ENFILE) and throws the rest from `spawn` itself: a file the OS refuses to
// run (ENOEXEC; on Windows a bad .exe), a path through a file (ENOTDIR).  A
// caller that only listens for `error` then dies on a broken download or a
// build for another computer.  This `spawn` never throws a start failure: it
// hands back a child that reports it as Node reports ENOENT, so one `error`
// listener covers every way a program fails to start.
//
// `execFile` is not covered: only fixed OS programs run through it.

import { type ChildProcess, spawn as nodeSpawn, type SpawnOptions } from "node:child_process";
import { EventEmitter } from "node:events";
import { Readable, Writable } from "node:stream";

/** A system error as Node throws it: an errno with the call it came from. */
const isSystemError = (e: unknown): e is NodeJS.ErrnoException & { errno: number } =>
  e instanceof Error &&
  typeof (e as NodeJS.ErrnoException).errno === "number" &&
  typeof (e as NodeJS.ErrnoException).syscall === "string";

// Whether stdio slot `i` is a pipe, by Node's own rule: unset, `pipe` or
// `overlapped`, for the whole option or for that slot.
const piped = (stdio: SpawnOptions["stdio"], i: number) => {
  const slot = Array.isArray(stdio) ? stdio[i] : stdio;
  return slot === undefined || slot === null || slot === "pipe" || slot === "overlapped";
};

// The child of a program that never started, as Node leaves one after an
// emitted ENOENT: no pid, its pipes ended, and, on the next tick, its exit
// code the errno, `error` then `close`, never `spawn` or `exit`.
class Unstarted extends EventEmitter implements ChildProcess {
  readonly stdin: Writable | null;
  readonly stdout: Readable | null;
  readonly stderr: Readable | null;
  readonly stdio: ChildProcess["stdio"];
  readonly channel = null;
  readonly killed = false;
  readonly pid = undefined;
  readonly connected = false;
  exitCode: number | null = null;
  readonly signalCode = null;
  readonly spawnargs: Array<string>;
  readonly spawnfile: string;

  constructor(
    file: string,
    args: ReadonlyArray<string>,
    options: SpawnOptions,
    thrown: NodeJS.ErrnoException & { errno: number },
  ) {
    super();
    this.spawnfile = file;
    this.spawnargs = [file, ...args];
    const ended = () => {
      const r = new Readable({ read() {} });
      r.push(null);
      return r;
    };
    const closed = () => {
      const w = new Writable({ write: (_chunk, _encoding, done) => done() });
      w.destroy();
      return w;
    };
    this.stdin = piped(options.stdio, 0) ? closed() : null;
    this.stdout = piped(options.stdio, 1) ? ended() : null;
    this.stderr = piped(options.stdio, 2) ? ended() : null;
    this.stdio = [this.stdin, this.stdout, this.stderr, undefined, undefined];
    // Node's emitted form of the same failure, which names the file.
    const error: NodeJS.ErrnoException = Object.assign(
      new Error(`spawn ${file} ${String(thrown.code)}`),
      {
        errno: thrown.errno,
        code: thrown.code,
        syscall: `spawn ${file}`,
        path: file,
        spawnargs: [...args],
      },
    );
    process.nextTick(() => {
      this.exitCode = thrown.errno;
      this.emit("error", error);
      this.emit("close", thrown.errno, null);
    });
  }

  kill() {
    return false;
  }
  send() {
    return false;
  }
  disconnect() {}
  unref() {}
  ref() {}
  [Symbol.dispose]() {}
}

const isArgs = (
  a: ReadonlyArray<string> | SpawnOptions | null | undefined,
): a is ReadonlyArray<string> => Array.isArray(a);

/**
 * Node's `spawn`, except that a program that fails to start is never thrown:
 * every such failure arrives as one `error` on the next tick, followed by
 * `close` and never `exit`, as Node reports a missing file, with the file in
 * the error's message.  Listen for `error` before yielding, as with Node's:
 * an `error` nobody listens for ends the process.  An invalid argument, a
 * bug in the caller, still throws.  On Windows a `.bat` or `.cmd` run
 * without a shell fails to start (EINVAL).
 */
export const spawn = ((
  file: string,
  argsOrOptions?: ReadonlyArray<string> | SpawnOptions | null,
  maybeOptions?: SpawnOptions,
): ChildProcess => {
  // Node's own rule: no arguments (an array, or none given) puts the
  // options third.
  const noArgs = argsOrOptions === undefined || argsOrOptions === null;
  const args = isArgs(argsOrOptions) ? argsOrOptions : [];
  const options = (isArgs(argsOrOptions) || noArgs ? maybeOptions : argsOrOptions) ?? {};
  try {
    return nodeSpawn(file, args, options);
  } catch (e) {
    if (!isSystemError(e)) throw e;
    return new Unstarted(file, args, options, e);
  }
}) as unknown as typeof nodeSpawn;
