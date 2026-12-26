// The shell's private start of the daemon (ARCHITECTURE.md, Daemon,
// "Startup state" and "In the app"): on the app's own binary in Node mode,
// detached, with a fixed environment, reading its lifecycle lines only
// until it listens or says why it won't.  Node only: no Electron here, so
// tests run it on plain Node.

import type { ChildProcess } from "node:child_process";
import type { Socket } from "node:net";
import * as fs from "node:fs";
import * as path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { Effect } from "effect";
import {
  endedAfterStart,
  lockSettled,
  type Standing,
  type Start,
} from "@arroxy/client/node/connect";
import { ConnectError } from "@arroxy/client/session";
import {
  DAEMON_EXIT,
  type FailedLine,
  readLifecycle,
  startSeconds,
} from "@arroxy/contract/handshake";
import { daemonEnvironment } from "@arroxy/os/environment";
import { readDiscovery } from "@arroxy/os/discovery";
import { lockHeld } from "@arroxy/os/lock";
import { spawn } from "@arroxy/os/spawn";

// How long, in seconds, a start may say nothing before the app looks at what
// it does, once that long has passed: a handshake's time, or a minute for a
// runtime the OS translates (`DaemonProgram.translated`), whose start, its first
// above all, can be slower, and for one nobody waits in front of
// (`unattended`).  Rosetta took 18 s on an x64 app's first start, and over 10 s
// on later ones on a busy Mac; at a login, which starts everything at once,
// a core on the Mac's own processor said nothing for 10 s.
const silence = (program: DaemonProgram) =>
  Effect.gen(function* () {
    const first = startSeconds(program.translated === true);
    yield* Effect.sleep(`${first} seconds`);
    const more = startSeconds(true) - first;
    if (more === 0 || program.unattended === undefined) return first;
    if (!(yield* Effect.promise(program.unattended))) return first;
    yield* Effect.sleep(`${more} seconds`);
    return first + more;
  });
// Past this size, a start that may take the data folder moves the log to
// `daemon.previous.log`, so the log keeps a crash's record and stays small.
// It holds the daemon's lifecycle lines, about 500 bytes a start, and what a
// crash printed, as the core's own lines have a log of their own
// (`--own-log`).  So this is about a hundred starts: a larger limit would
// keep for years what an older Arroxy wrote here, the core's lines included.
const LOG_LIMIT = 1 << 16;

/** The log the app's daemon writes all its output to, in its data folder. */
export const daemonLog = (dataFolder: string) => path.join(dataFolder, "daemon.log");

/**
 * The log of a core that runs but doesn't answer: its own lines
 * (`--own-log`), this start's or an earlier one's, or `daemonLog` where no
 * core has written any.
 */
export const coreLog = (dataFolder: string) => {
  const own = path.join(dataFolder, "core.log");
  return fs.existsSync(own) ? own : daemonLog(dataFolder);
};

// The log opened for appending, and its size before this start, or
// undefined when the folder can't hold it, which the daemon then names.
const openLog = (dataFolder: string) => {
  try {
    fs.mkdirSync(dataFolder, { recursive: true, mode: 0o700 });
    const file = daemonLog(dataFolder);
    // A daemon that runs keeps its log; only a start that may take the folder rotates it.
    const size = fs.statSync(file, { throwIfNoEntry: false })?.size ?? 0;
    if (size > LOG_LIMIT && lockHeld(dataFolder) === false)
      try {
        fs.renameSync(file, path.join(dataFolder, "daemon.previous.log"));
      } catch {
        // Another program holds one of them: this start adds to the log.
      }
    const fd = fs.openSync(file, "a", 0o600);
    return { file, fd, from: fs.fstatSync(fd).size };
  } catch {
    return undefined;
  }
};

export interface DaemonProgram {
  // The binary that runs the daemon as Node: the app's own, or Node's in tests.
  readonly runtime: string;
  // The daemon's entry script, and flags after `--data <folder>`.
  readonly entry: string;
  readonly args?: ReadonlyArray<string>;
  // The home folder the daemon's choices left Automatic fall under.
  readonly home: string;
  // Whether `runtime` runs translated from another processor's code, as an
  // x64 app under Rosetta on an Apple Silicon Mac does.
  readonly translated?: boolean;
  // Whether nobody waits in front of this start, such as a login's, asked once
  // it has said nothing for a while: an error then would only disturb.
  readonly unattended?: () => Promise<boolean>;
}

/**
 * A `Start` (`@arroxy/client/node/connect`) for the app: starts the daemon
 * of `dataFolder` and succeeds `own` once it listens, or `other` once it
 * finds another daemon holding the folder, which `ensure()` then proves.  Fails
 * `not_started` when the start failed before listening, with the failure its
 * `failed` line names, or the exit code of a daemon that named none.  A
 * start that neither listens nor says why for `startSeconds` (a minute when
 * translated or unattended) is left running while any process holds the folder, for
 * `ensure()` to prove or find hung: `own` once its discovery file names it,
 * else `other`, as a start waiting behind a drain or one that took the
 * folder and hangs before it listens.  Once its lifecycle line said it took
 * the lock, `holder` gives its PID for the app's Force stop until it exits,
 * as no discovery file names it before it listens.  One stuck while no
 * process holds the folder, such as one on a dead mount, or whose folder's
 * lock stays unreadable, is ended and fails `not_started`, since no Force
 * stop could find it.  All it prints goes to its log (`daemonLog`).
 *
 * A start left running is followed until it listens or ends, reading only
 * its own process's lines from the log every start adds to: one that takes
 * the lock only then is `holder` too, and one that ends before it listens
 * is the failure `ended` gives.
 */
export const startDaemon = (
  program: DaemonProgram,
): Start & { readonly holder: () => number | undefined } => {
  // The last start that said it took the folder's lock, while it runs.
  let took: ChildProcess | undefined;
  const holder = () =>
    took !== undefined && took.exitCode === null && took.signalCode === null ? took.pid : undefined;
  // The failure of the last start that ended before it listened, cleared by
  // each new start and by any that listens; and the closes of the starts
  // still followed.
  let failure: ConnectError | undefined;
  const following = new Set<Promise<void>>();
  const ended = Effect.promise(() => Promise.all(following)).pipe(
    Effect.timeoutOption("2 seconds"),
    Effect.map(() => failure),
  );
  const start = (dataFolder: string) =>
    Effect.suspend(() => {
      const notStarted = (message: string, failure?: Failure) =>
        Effect.fail(
          new ConnectError({
            code: "not_started",
            message,
            ...(failure === undefined ? {} : { failure }),
          }),
        );
      // Everything the daemon prints, its lifecycle lines and its stderr,
      // goes to its log, so the lines it writes once the app stops reading
      // are kept too.  Without a log, its lines come by a pipe.
      const log = openLog(dataFolder);
      const child = spawn(
        program.runtime,
        [program.entry, "--data", dataFolder, "--own-log", ...(program.args ?? [])],
        {
          detached: true,
          stdio: ["ignore", log?.fd ?? "pipe", log?.fd ?? "ignore"],
          env: { ...daemonEnvironment(program.home), ELECTRON_RUN_AS_NODE: "1" },
          windowsHide: true,
        },
      );
      if (log !== undefined) fs.closeSync(log.fd);
      failure = undefined;
      // A failure to start arrives on the next tick, which may come before
      // `read` below listens: kept for it.
      let startFailure: NodeJS.ErrnoException | undefined;
      child.once("error", (e) => (startFailure = e));
      let failed: Failure | undefined;
      let listening = false;
      let held = false;
      // Whether this start ended it, as one stuck that never took the folder.
      let killing = false;
      let buffer = "";
      const decoder = new StringDecoder("utf8");
      const take = (chunk: Buffer) => {
        buffer += decoder.write(chunk);
        let i: number;
        while ((i = buffer.indexOf("\n")) >= 0) {
          const parsed = readLifecycle(buffer.slice(0, i));
          buffer = buffer.slice(i + 1);
          // Another start's line, in the log they share.
          const pid = (parsed as { readonly pid?: unknown } | undefined)?.pid;
          const line = typeof pid === "number" && pid !== child.pid ? undefined : parsed;
          if (line?.event === "listening") listening = true;
          if (line?.event === "lock_held") held = true;
          if (line?.event === "lock_taken") took = child;
          if (line?.event === "failed") failed = (line as FailedLine).reason;
        }
      };
      // What the log gained since it was last read.
      let offset = log?.from ?? 0;
      const readLog = () => {
        if (log === undefined) return;
        try {
          const fd = fs.openSync(log.file, "r");
          try {
            const grown = Buffer.alloc(Math.max(0, fs.fstatSync(fd).size - offset));
            offset += fs.readSync(fd, grown, 0, grown.length, offset);
            take(grown);
          } finally {
            fs.closeSync(fd);
          }
        } catch {
          // Gone or unreadable: the exit code still says how the start went.
        }
      };
      // Why a start that ended before it listened didn't, in the words of
      // its `failed` line when it named one.
      const endOf = (code: number | null, signal: NodeJS.Signals | null) =>
        code === DAEMON_EXIT.bootFailed && failed !== undefined
          ? new ConnectError({
              code: "not_started",
              message: `The daemon's start failed: ${failed.code}`,
              failure: failed,
            })
          : new ConnectError({
              code: "not_started",
              message: `The daemon exited before it listened (${String(code ?? signal)})`,
            });
      // Its lines are followed until it listens or ends, whether or not
      // `read` below still waits for them (`onLine`).
      let onLine: (() => void) | undefined;
      const follow = () => {
        readLog();
        onLine?.();
        if (listening) unfollow();
      };
      const fromPipe = (chunk: Buffer) => {
        take(chunk);
        onLine?.();
        if (listening) unfollow();
      };
      let closed = () => {};
      const closing = new Promise<void>((done) => (closed = done));
      following.add(closing);
      const unfollow = () => {
        following.delete(closing);
        if (log !== undefined) fs.unwatchFile(log.file, follow);
        child.stdout?.off("data", fromPipe);
        child.stdout?.destroy();
        if (listening) failure = undefined;
      };
      if (log === undefined) child.stdout?.on("data", fromPipe);
      else fs.watchFile(log.file, { interval: 100 }, follow).unref();
      // After its output closed, so every line it wrote is read.
      child.once("close", (code, signal) => {
        readLog();
        unfollow();
        if (code === DAEMON_EXIT.lockHeld) held = true;
        if (!listening && !held && !killing) failure = endOf(code, signal);
        closed();
      });
      // The wait's own listeners, which end with it.
      let waiting:
        | {
            readonly error: (e: NodeJS.ErrnoException) => void;
            readonly close: (code: number | null, signal: NodeJS.Signals | null) => void;
          }
        | undefined;
      // The follower keeps nothing alive: the app outlives it either way.
      const detach = () => {
        onLine = undefined;
        if (waiting !== undefined) {
          child.off("error", waiting.error);
          child.off("close", waiting.close);
        }
        child.unref();
        (child.stdout as Socket | null)?.unref();
      };
      const whose = () => (held ? ("other" as const) : ("own" as const));
      const read = Effect.callback<"own" | "other", ConnectError>((resume) => {
        let settled = false;
        const done = (then: Effect.Effect<"own" | "other", ConnectError>) => {
          if (settled) return;
          settled = true;
          resume(then);
        };
        onLine = () => {
          if (listening || held) done(Effect.succeed(whose()));
        };
        // In the user's words: which program, and the OS's code for why.
        const didntStart = (e: NodeJS.ErrnoException) =>
          done(
            notStarted(
              `The daemon didn't start: ${program.runtime} won't run (${e.code ?? "unknown"})`,
            ),
          );
        // After the follower's own, which reads its last lines first.
        const close = (code: number | null, signal: NodeJS.Signals | null) =>
          done(held || listening ? Effect.succeed(whose()) : Effect.fail(endOf(code, signal)));
        waiting = { error: didntStart, close };
        if (startFailure !== undefined) didntStart(startFailure);
        else child.once("error", didntStart);
        child.once("close", close);
      }).pipe(Effect.ensuring(Effect.sync(detach)));
      // A kill takes effect once a process stuck in the OS returns, which on a
      // dead mount may be never; it dies before it runs again, so it never
      // takes the lock.
      const killed = Effect.callback<void>((resume) => {
        // It never took the folder: nothing of it is left to follow.
        killing = true;
        unfollow();
        if (child.exitCode !== null || child.signalCode !== null) return resume(Effect.void);
        child.once("exit", () => resume(Effect.void));
        child.kill("SIGKILL");
      }).pipe(Effect.timeoutOrElse({ duration: "2 seconds", orElse: () => Effect.void }));
      // Held by this start's daemon once its discovery file names it, which
      // it writes once it listens; else read as another's, which this one
      // may be waiting behind, such as a drain.  A start that took the lock
      // and hangs before it listens reads as another's too, though `holder`
      // names it: `ensure()` then reads a start that ends without listening
      // as no stop of its own, and tries again.  A read that fails once is
      // read again (`lockSettled`); a lock that stays unreadable shows no
      // daemon holding it, so this start is ended as one that doesn't.
      const stuck = (seconds: number) =>
        Effect.flatMap(lockSettled(dataFolder), (held) =>
          held === true
            ? Effect.sync(() => {
                follow();
                return readDiscovery(dataFolder)?.pid === child.pid
                  ? ("own" as const)
                  : ("other" as const);
              })
            : Effect.andThen(
                killed,
                notStarted(
                  `The daemon's start said nothing for ${seconds} seconds and never took the data folder${held === undefined ? ", whose lock can't be read" : ""}, so it was ended`,
                ),
              ),
        );
      return Effect.raceFirst(
        Effect.map(read, (whose) => ({ whose })),
        Effect.map(silence(program), (seconds) => ({ seconds })),
      ).pipe(Effect.flatMap((r) => ("whose" in r ? Effect.succeed(r.whose) : stuck(r.seconds))));
    });
  return Object.assign(start, { holder, ended });
};

type Failure = NonNullable<ConnectError["failure"]>;

/**
 * Why the app has no session, from `failure` (`ensure()`'s or a connect's,
 * as it starts or opens a session): `stopped` when a client stopped the
 * daemon, which ends the app as the client asked (ARCHITECTURE.md, Daemon,
 * "Lifetime"); `running` when the daemon answers again, so only that open
 * failed; `crashed` or `unknown` when `ended` (connect.ts) finds the daemon
 * whose endpoint didn't answer, or that closed the connection as it opened,
 * gone otherwise, which the app asks about as it does after a session; else
 * the failure to ask the user about, a hung daemon's `not_answering`
 * included.  A stop shows as a daemon that drains
 * (says `stopping`), one gone before the app proved its own start
 * (`ENDED_AFTER_START`) or that left no discovery file, or one `ended`
 * finds stopped.
 */
export const whyNoSession = (
  failure: unknown,
  ended: (startId: string) => Effect.Effect<Standing, unknown>,
): Effect.Effect<Standing | { readonly failure: unknown }> => {
  if (!(failure instanceof ConnectError)) return Effect.succeed({ failure });
  if (
    failure.code === "none_running" ||
    endedAfterStart(failure) ||
    (failure.code === "refused" &&
      failure.refused?.code === "not_ready" &&
      failure.refused.params?.["state"] === "stopping")
  )
    return Effect.succeed("stopped" as const);
  if (failure.startId === undefined) return Effect.succeed({ failure });
  return ended(failure.startId).pipe(Effect.catch((e) => Effect.succeed({ failure: e })));
};
