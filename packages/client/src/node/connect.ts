// How a client on this computer reaches the daemon of a data folder: its
// discovery file names the endpoint and the token, and the local socket or
// named pipe carries the protocol (`../session.ts`).
//
// On a computer `connect()` also has a daemon started when none runs and
// replaces a stale one; on a server it only reports (ARCHITECTURE.md, Daemon).

import { type ChildProcess, execFile, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as net from "node:net";
import * as path from "node:path";
import { NodeSocket } from "@effect/platform-node";
import { Clock, Duration, Effect, Option, Schedule, type Scope } from "effect";
import { APP_VERSION, startSeconds } from "@arroxy/contract/handshake";
import { frameLine, lineReader, MAX_FRAME_LINE } from "@arroxy/contract/proof";
import { checkout } from "@arroxy/os/dataFolder";
import { runsTranslated } from "@arroxy/os/translated";
import { type Discovery, discoveryFile, readDiscovery } from "@arroxy/os/discovery";
import { FLATPAK_COMMAND, type Install, thisInstall } from "@arroxy/os/installKind";
import { LOCK_LOOK_MS, LOCK_LOOKS, lockHeld } from "@arroxy/os/lock";
import { endedCheck, isDaemon, osProgram } from "@arroxy/os/processes";
import { spawn } from "@arroxy/os/spawn";
import type { NotKilled } from "../bridge.ts";
import * as session from "../session.ts";
import { type Endpoint, loopbackUrl } from "../websocket.ts";
import { ConnectError, type FrameChannel, lineTooLong } from "../session.ts";
import { desktopEnvironment } from "./desktop.ts";
import { startOutsideJob } from "./outsideJob.ts";

const discovered = (dataFolder: string) =>
  Effect.suspend(() => {
    const d = readDiscovery(dataFolder);
    return d === undefined
      ? Effect.fail(
          new ConnectError({
            code: "none_running",
            message: "No daemon has written a discovery file",
          }),
        )
      : Effect.succeed(d);
  });

// A connection to a local socket or named pipe, carrying frames as lines.
export const socketChannel = (
  endpoint: string,
): Effect.Effect<FrameChannel, ConnectError, Scope.Scope> =>
  Effect.gen(function* () {
    const socket = yield* Effect.acquireRelease(
      Effect.callback<net.Socket, ConnectError>((resume) => {
        const s = net.connect(endpoint);
        s.once("connect", () => resume(Effect.succeed(s)));
        s.once("error", (e) =>
          resume(Effect.fail(new ConnectError({ code: "unreachable", message: e.message }))),
        );
      }),
      (s) => Effect.sync(() => s.destroy()),
    );
    const closed = new Promise<void>((resolve) => socket.once("close", () => resolve()));
    const reader = lineReader();
    let cut = false;
    const onData = (chunk: Buffer) => {
      reader.push(chunk);
      // A daemon that never ends its line is no daemon of ours.
      if (reader.partial() > MAX_FRAME_LINE) {
        cut = true;
        socket.destroy();
      }
    };
    socket.on("data", onData);
    socket.on("end", reader.end);
    socket.on("close", reader.end);
    return {
      send: (text) => Effect.sync(() => void socket.write(frameLine(text))),
      next: Effect.flatMap(Effect.promise(reader.next), (text) =>
        text === undefined && cut ? Effect.fail(lineTooLong()) : Effect.succeed(text),
      ),
      rpc: Effect.suspend(() => {
        socket.off("data", onData);
        socket.off("end", reader.end);
        socket.off("close", reader.end);
        socket.pause();
        const rest = reader.rest();
        if (rest.length > 0) socket.unshift(rest);
        return NodeSocket.fromDuplex(Effect.succeed(socket));
      }),
      closed: Effect.promise(() => closed),
      // `close` follows `destroy` whatever the daemon does.
      close: Effect.sync(() => void socket.destroy()),
    } satisfies FrameChannel;
  });

// `use` on a connection to the endpoint the discovery file names, with its
// token, or `none_running`.  An endpoint that doesn't answer, and one that
// closes the connection before `use` has its answer, as a drain closes it,
// fail with the start that file named (`unreachable`, `closed`), so a
// client can ask how that start's daemon left (`ended`).
const local = <A, R>(
  dataFolder: string,
  use: (
    channel: Effect.Effect<FrameChannel, ConnectError, Scope.Scope>,
    prover: session.Prover,
  ) => Effect.Effect<A, ConnectError, R>,
) =>
  Effect.flatMap(discovered(dataFolder), (d) =>
    Effect.mapError(use(socketChannel(d.endpoint), session.tokenProver(d.token)), (e) =>
      e.code === "unreachable" || e.code === "closed"
        ? new ConnectError({ code: e.code, message: e.message, startId: d.startId })
        : e,
    ),
  );

/**
 * How a computer has a daemon started for a data folder when none proves
 * itself: the app's own private start, or, for any other client, opening
 * the app.  It succeeds once a daemon may prove itself, saying whose:
 * `own`, the daemon it ran, or `other`, another that held the data folder,
 * which its own then left alone; or it fails `not_started`.
 */
export type Start = ((dataFolder: string) => Effect.Effect<"own" | "other", ConnectError>) & {
  /**
   * The failure of the last start that ended before its daemon listened,
   * once any still ending has ended, a moment at most; none when its daemon
   * listened or ended as another's.  A start that can't tell, as opening
   * the app, leaves it out.  `ensure()` reads it where a start's daemon
   * ended unproved, as a stop would: no client stops a daemon that never
   * listened.
   */
  readonly ended?: Effect.Effect<ConnectError | undefined>;
};

/**
 * The app's executable of `install`, whose binary is `execPath`: the file
 * the user has where the package names one other than the binary
 * (`installKind`), the portable's `.exe` or the AppImage, whose binary runs
 * from a copy that ends with the run that made it; inside a Flatpak, its
 * command, which its launcher runs; else the binary.
 */
export const appExecutableOf = (install: Install, execPath: string): string => {
  if (install.kind === "flatpak") return FLATPAK_COMMAND;
  return "file" in install ? install.file : execPath;
};

/**
 * The app's executable when this client runs on it in Node mode, as the
 * `arroxy` command does (`appExecutableOf`).  None on plain Node, or on a
 * checkout's Electron, which is no app.
 */
export const appExecutable: string | undefined =
  process.versions["electron"] === undefined || checkout !== undefined
    ? undefined
    : appExecutableOf(thisInstall(), process.execPath);

// How long a client waits for the app it opened to start a core: the app's
// own launch plus the longest its daemon's start may stay silent, a minute in
// an app opened hidden, as here.  An x64 app on an Apple Silicon Mac, which
// Rosetta translates, took about 20 s to launch at its first start and 18 s
// more for its daemon.
const OPEN_WAIT = "2 minutes";

/**
 * The app's flag to start in the tray, first among the arguments whenever a
 * client or a login opens it.  An AppImage started with it is always the app,
 * never the `arroxy` command, whatever its file is called
 * (packages/shell/src/appImageCommand.ts).
 */
export const HIDDEN = "--hidden";

/**
 * Starts the app's argument that opens its window at a download, whose id
 * follows at once (`isDownloadId`); first among the arguments, as `HIDDEN` is
 * and for the same reason.
 */
export const AT_DOWNLOAD = "--download=";
/** Whether this may be a download's id, as a start of the app carries one. */
export const isDownloadId = (x: string): boolean => /^[\w.-]{1,64}$/.test(x);

/**
 * The `Start` of a client other than the app, on a computer: opens the app
 * hidden in the tray on `dataFolder`, as a user would (ARCHITECTURE.md,
 * Daemon, "Lifetime"), and succeeds once a daemon holds the folder, for
 * `ensure()` to prove.  Fails `not_started` as soon as the app ends without
 * one holding it, so a failed start, which the app shows, never costs the
 * whole wait; or once `OPEN_WAIT` has passed without one.  A lock that can't
 * be read when the app ends is read again for a second, and one that stays
 * unreadable fails saying so.  A failure of an app opened with no display
 * to show itself on is marked `noDisplay`, and one macOS held to ask about
 * a download's quarantine `quarantined`.  `app` is the app's executable.  `launch` opens
 * it with these arguments: on macOS through the OS, so the app gets its own
 * environment and folder permissions; on Windows through WMI, outside the
 * caller's job, which a terminal that kills its job on close would take the
 * app down with; elsewhere the executable started directly, in its own folder
 * and with no Node settings of the caller's.  A test passes its own.
 */
export const openApp =
  (app: string, launch: Launch = launchApp(app)): Start =>
  (dataFolder) =>
    Effect.flatMap(lockSettled(dataFolder), (before) => {
      const notStarted = (message: string) => new ConnectError({ code: "not_started", message });
      // Held before the app opened: the tail of a drain `ensure` no longer saw.
      // A lock that stays unreadable says nothing, so a holder is assumed:
      // `ensure()` starts again if it was a drain's.
      const whose = before === false ? ("own" as const) : ("other" as const);
      const opened = launch([HIDDEN, "--data", dataFolder]);
      // Why the app may not have started, which the person can act on.
      const marks = {
        ...(opened.noDisplay === true ? { noDisplay: true as const } : {}),
        ...(opened.quarantined === true ? { quarantined: true as const } : {}),
      };
      // A failure to start arrives on the next tick, which may come before
      // `ended` below listens: kept for it.
      let startFailure: NodeJS.ErrnoException | undefined;
      opened.process.once("error", (e) => (startFailure = e));
      const held = Effect.sync(() => lockHeld(dataFolder)).pipe(
        Effect.repeat({ until: (h) => h === true, schedule: Schedule.spaced("100 millis") }),
        Effect.asVoid,
      );
      const ended = Effect.callback<void, ConnectError>((resume) => {
        // In the user's words: which file, and the OS's code for why.
        const didntOpen = (e: NodeJS.ErrnoException) =>
          resume(
            Effect.fail(
              notStarted(`Arroxy didn't open: ${app} won't run (${e.code ?? "unknown"})`),
            ),
          );
        if (startFailure !== undefined) return didntOpen(startFailure);
        opened.process.once("error", didntOpen);
        opened.process.once("exit", (code, signal) =>
          resume(
            lockSettled(dataFolder).pipe(
              Effect.flatMap((held) =>
                held === true
                  ? Effect.void
                  : Effect.fail(
                      new ConnectError({
                        code: "not_started",
                        message: `Arroxy closed before its core started (${String(code ?? signal)})${held === undefined ? ", and the data folder's lock can't be read" : ""}`,
                        ...marks,
                      }),
                    ),
              ),
            ),
          ),
        );
      });
      return Effect.raceFirst(held, ended).pipe(
        Effect.as(whose),
        Effect.timeoutOrElse({
          duration: OPEN_WAIT,
          orElse: () =>
            Effect.fail(
              new ConnectError({
                code: "not_started",
                message: `Arroxy didn't start its core within ${OPEN_WAIT}`,
                ...marks,
              }),
            ),
        }),
        Effect.ensuring(Effect.sync(opened.release)),
      );
    });

export { LOCK_LOOK_MS, LOCK_LOOKS };

/**
 * The data folder's lock, read again while it can't be read (`lockHeld` says
 * `undefined`), for as long as such a read may be transient, perhaps while the
 * daemon opens its files: `true` or `false` once it reads, `undefined` once it
 * stays unreadable.  What a caller does on `undefined` is for it to say, but
 * never what it does on `false`: nothing holds the lock.
 */
export const lockSettled = (dataFolder: string): Effect.Effect<boolean | undefined> =>
  Effect.gen(function* () {
    for (let looks = 1; ; looks++) {
      const now = lockHeld(dataFolder);
      if (now !== undefined || looks === LOCK_LOOKS) return now;
      yield* Effect.sleep(LOCK_LOOK_MS);
    }
  });

/**
 * How `openApp` opens the app: the process to watch, which ends when the
 * app does, and what to do with it once the app's daemon holds the folder.
 * `noDisplay` says it was opened with no display found for it, so the app
 * can't show itself, and the person must open it; `quarantined`, that macOS
 * asks the person whether to open it before it starts (`clearOwnQuarantine`).
 */
export type Launch = (args: ReadonlyArray<string>) => {
  readonly process: ChildProcess;
  readonly release: () => void;
  readonly noDisplay?: boolean;
  readonly quarantined?: boolean;
};

/**
 * Takes macOS's quarantine of a download off the app bundle `bundle` when it
 * holds this run's own binary (`self`), and says whether macOS will still
 * ask the person whether to open it.  A bundle copied out of a downloaded
 * disk image, or one a Homebrew cask installed, is held until someone opens
 * the app, and opening it then shows macOS's question whether to open an
 * app downloaded from the internet, a window that a hidden start for an
 * agent would wait on unseen.  The attribute stays once a person has opened
 * the app, flagged as approved, and then nothing asks.  Taking it off is
 * safe: this run is that bundle's own code, already running from it, and
 * Apple checked the bundle when it notarized it; links in the bundle aren't
 * followed, so nothing outside it is touched.  A bundle this run can't
 * write, such as one installed by another user, stays held.  `xattr` runs
 * xattr(1) with these arguments and answers what it printed, or undefined
 * when it failed.
 */
export const clearOwnQuarantine = (
  bundle: string,
  self: string = process.execPath,
  xattr: (args: ReadonlyArray<string>) => string | undefined = (args) => {
    const r = spawnSync(osProgram("xattr"), args, { encoding: "utf8", timeout: 30_000 });
    return r.status === 0 ? r.stdout : undefined;
  },
): boolean => {
  const asks = () => {
    const value = xattr(["-p", QUARANTINE, bundle]);
    // The flags lead the value, in hex; 0x40 is the person's approval.
    return value !== undefined && (Number.parseInt(value.split(";")[0] ?? "", 16) & 0x40) === 0;
  };
  if (!asks()) return false;
  const inside = path.relative(bundle, self);
  if (inside === "" || inside.startsWith("..") || path.isAbsolute(inside)) return true;
  xattr(["-d", "-r", "-s", QUARANTINE, bundle]);
  return asks();
};
const QUARANTINE = "com.apple.quarantine";

/**
 * `openApp`'s own `Launch`: the app's executable started directly, or on
 * macOS its bundle opened by the OS, out of a download's quarantine where
 * it can (`clearOwnQuarantine`) (`open -W` ends when the app does, and
 * is ended itself once released, which leaves the app running), or on
 * Windows started outside the caller's job (`startOutsideJob`, which ends
 * with the app and is ended the same way).  On Linux, a caller with no
 * display, as an agent host's MCP server is, opens it in the desktop session
 * (`desktopEnvironment`).  Never in Node mode, which the CLI that opens it may
 * run in, and without the command's name for itself (`ARROXY_COMMAND`), which
 * is the CLI's alone, even where the desktop session has them.  A caller that
 * waits for the app to end keeps the process it answers and skips its
 * release.
 * The app's stdout and stderr are thrown away, or written to the file
 * `output` names and, for stderr, that name with `.err` added.
 */
export const launchApp =
  (app: string, { output }: { readonly output?: string } = {}): Launch =>
  (args) => {
    const desktop = process.platform === "linux" ? desktopEnvironment(process.env) : undefined;
    const env = { ...(desktop?.env ?? process.env) };
    for (const name of ["ELECTRON_RUN_AS_NODE", "NODE_OPTIONS", "ARROXY_COMMAND"]) delete env[name];
    const bundle = path.resolve(app, "..", "..", "..");
    if (process.platform === "darwin" && bundle.endsWith(".app")) {
      const quarantined = clearOwnQuarantine(bundle);
      const to = output === undefined ? [] : ["--stdout", output, "--stderr", `${output}.err`];
      const open = spawn(
        osProgram("open"),
        ["-n", "-g", "-W", ...to, "-a", bundle, "--args", ...args],
        { stdio: "ignore", env },
      );
      return {
        process: open,
        release: () => void open.kill(),
        ...(quarantined ? { quarantined: true } : {}),
      };
    }
    // A file that isn't there fails as it does everywhere, naming it.
    if (
      process.platform === "win32" &&
      fs.existsSync(app) &&
      fs.existsSync(osProgram("powershell"))
    ) {
      const watcher = startOutsideJob(app, args, env, output);
      return { process: watcher, release: () => void watcher.kill() };
    }
    // The child has its own copies of the descriptors once started.
    const fds =
      output === undefined ? [] : [output, `${output}.err`].map((f) => fs.openSync(f, "a"));
    try {
      const child = spawn(app, [...args], {
        detached: true,
        stdio: fds.length === 0 ? "ignore" : ["ignore", ...fds],
        env,
        cwd: path.dirname(app),
      });
      return {
        process: child,
        release: () => child.unref(),
        ...(desktop?.display === false ? { noDisplay: true } : {}),
      };
    } finally {
      for (const fd of fds) fs.closeSync(fd);
    }
  };

/**
 * A session with the daemon of `dataFolder`, for the scope.  A daemon still
 * starting or migrating is waited for, each of its hellos told to
 * `onStarting`; any other refusal, such as a failed boot's, is the
 * caller's to show.
 */
export const connect = (
  dataFolder: string,
  client: string,
  onStarting?: (hello: session.Hello) => void,
  // The agent app's own name, from the MCP adapter.
  agent?: string,
): Effect.Effect<session.Session, ConnectError, Scope.Scope> => {
  const open = local(dataFolder, (channel, prover) =>
    session.open(channel, prover, client, runsTranslated(), undefined, agent),
  );
  const starting = (state: unknown) => state === "starting" || state === "migrating";
  const ready = hello(dataFolder, client).pipe(
    Effect.tap((h) => (starting(h.state.code) ? Effect.sync(() => onStarting?.(h)) : Effect.void)),
    Effect.repeat({
      until: (h) => !starting(h.state.code),
      schedule: Schedule.spaced("250 millis"),
    }),
  );
  // A boot that failed after the hello said starting is refused with no
  // failure; the next hello names it.
  const waits = (e: ConnectError) => {
    const state = e.refused?.code === "not_ready" ? e.refused.params?.["state"] : undefined;
    return starting(state) || (state === "failed" && e.failure === undefined);
  };
  return Effect.catchIf(open, waits, () => Effect.andThen(ready, open));
};

/**
 * Makes sure the daemon of `dataFolder` is one this client may use, on a
 * computer (ARCHITECTURE.md, Daemon): one from an older app version is
 * stopped and one started in its place; a draining one is waited out, and
 * one started once it lets go; one is started when none proves itself; a
 * newer one is left alone, and so is one whose boot failed, so no start
 * repeats on its own.  With `replaceFailed`, the user's Restart, a failed
 * one is replaced too, unless a newer app's.  Answers the hello of the
 * daemon that runs now, whether this call ran a start, and whether an
 * older one was stopped for it, whose app may still be ending.  A hello
 * that says `stopping` then is a stop a client sent meanwhile.
 * A daemon that holds the folder and never proves itself, or never lets go
 * of it once stopped, fails `not_answering`: only the user's Force stop
 * ends it.  `version` is this client's app version, which only a test sets
 * otherwise; so is `look`, how often a start waiting on a holder looks, which
 * a test on a clock it controls sets wide to spare the looks a slow computer
 * makes.  `startIfNone: false` is for a client that can answer without a
 * daemon and so only looks: where no daemon holds the folder it fails as the
 * hello did, and a draining one is answered with its hello, `stopping`,
 * neither waited out nor followed by a start; one that holds the folder and
 * doesn't answer yet is starting, and is waited for as a start's is, with
 * `onStarting` told once; an older daemon is still replaced, since no
 * client leaves a stale one behind.  Without a `start`, a client that can't
 * open the app, a server's or a checkout's, only reports: it looks as
 * `startIfNone: false` does and replaces nothing.
 */
export const ensure = (
  dataFolder: string,
  client: string,
  start: Start | undefined,
  {
    version = APP_VERSION,
    replaceFailed = false,
    look = LOOK,
    startIfNone = true,
    onStarting,
  }: {
    readonly version?: string;
    readonly replaceFailed?: boolean;
    readonly look?: Duration.Input;
    readonly startIfNone?: boolean;
    readonly onStarting?: () => void;
  } = {},
): Effect.Effect<
  { readonly hello: session.Hello; readonly started: boolean; readonly replaced: boolean },
  ConnectError
> =>
  Effect.gen(function* () {
    let seen = yield* Effect.result(hello(dataFolder, client));
    if (seen._tag === "Failure" && !absent(seen.failure)) return yield* seen.failure;
    if (seen._tag === "Failure" && (start === undefined || !startIfNone)) {
      // A daemon takes the lock before it listens and writes its discovery
      // file, so a held lock with no answer is a start in progress, waited for;
      // so is a lock that stays unreadable, which a start's own wait takes as held.
      if ((yield* lockSettled(dataFolder)) === false) return yield* seen.failure;
      onStarting?.();
      const proof = yield* Effect.result(proved(dataFolder, client, "other", look));
      if (proof._tag === "Failure")
        return yield* endedAfterStart(proof.failure) ? seen.failure : proof.failure;
      seen = proof;
    }
    if (start === undefined) {
      if (seen._tag === "Failure") return yield* seen.failure;
      return { hello: seen.success, started: false, replaced: false };
    }
    const replaced = seen._tag === "Success" && older(seen.success.versions.app, version);
    if (seen._tag === "Success") {
      const failed =
        replaceFailed &&
        seen.success.state.code === "failed" &&
        replacesFailed(seen.success.versions.app, version);
      if (!replaced && !failed && !draining(seen.success))
        return { hello: seen.success, started: false, replaced };
      if (!startIfNone && draining(seen.success) && !replaced)
        return { hello: seen.success, started: false, replaced };
      yield* draining(seen.success) ? released(dataFolder) : stopped(dataFolder, client);
    }
    // A start that found the folder held by a drain, which began after the
    // look above, waits it out and starts once more.
    for (let tries = 2; ; tries--) {
      const whose = yield* start(dataFolder);
      const proof = yield* Effect.result(proved(dataFolder, client, whose, look));
      const drained =
        whose === "other" &&
        (proof._tag === "Success" ? draining(proof.success) : endedAfterStart(proof.failure));
      if (!drained || tries === 1) {
        if (proof._tag === "Success") return { hello: proof.success, started: true, replaced };
        const own =
          endedAfterStart(proof.failure) && start.ended !== undefined
            ? yield* start.ended
            : undefined;
        return yield* own ?? proof.failure;
      }
      if (proof._tag === "Success") yield* released(dataFolder);
    }
  });

const draining = (h: session.Hello) => h.state.code === "stopping";

/**
 * How `ensure()` says a daemon it started ended before proving itself, with
 * no failure of its own: a client stopped it meanwhile, or it was killed.
 */
export const ENDED_AFTER_START = "The daemon started and ended without proving itself";

/** Whether `e` is how `ensure()` says so (`ENDED_AFTER_START`). */
export const endedAfterStart = (e: unknown) =>
  e instanceof ConnectError &&
  e.code === "not_started" &&
  e.failure === undefined &&
  e.message.startsWith(ENDED_AFTER_START);

// No daemon answers at the endpoint the data folder names, if it names one,
// or it closed the connection, as a drain does.
const absent = (e: ConnectError) =>
  e.code === "none_running" || e.code === "unreachable" || e.code === "closed";

// The hello of the daemon a start left running: its own, or that of the
// daemon whose lock made it exit (ARCHITECTURE.md, Daemon, "Startup
// state"), which may not have written its discovery file yet.  Waits
// while the lock is held, as long as a start may take (`startSeconds`);
// while the discovery file names a daemon that has ended (its PID gone, or
// taken by a process that started later), as long as the OS may take to
// free a dead process's folder (`TEARDOWN`), since the holder may be a
// crashed daemon the OS still tears down.  Whether
// that daemon ended is read only once no daemon answered, so a start whose
// daemon answers at once never pays the read (on Windows about a second),
// and before the lock, so a holder that ends during the read is seen gone.
// The read can outlast the whole wait on a busy computer, and a daemon may
// begin to answer meanwhile, so only a look that began once the wait was
// over calls the holder hung; one the wait ran out during is followed by
// that last look at once.  An unreadable start is read once and taken as
// not ended.
// Once the daemon of this start (`whose` is `own`), which wrote its
// discovery file, no longer holds the lock, `left` says how it went: a stop
// ends the wait with `ENDED_AFTER_START`, as a client's stop does, and a
// crash or a folder it can't read is a failed start.  Any other lock that
// frees ends it with `ENDED_AFTER_START`: the holder of another's start is
// no daemon of this start's, whatever it left, and `ensure()` starts again
// once it is gone.
const proved = (dataFolder: string, client: string, whose: "own" | "other", look: Duration.Input) =>
  Effect.gen(function* () {
    const holder: Duration.Input = `${startSeconds(runsTranslated())} seconds`;
    const ended = endedCheck();
    const since = yield* Clock.currentTimeMillis;
    const waited = Effect.map(Clock.currentTimeMillis, (now) => now - since);
    for (;;) {
      const began = yield* waited;
      const r = yield* Effect.catchIf(hello(dataFolder, client), absent, (e) => Effect.succeed(e));
      if (!(r instanceof ConnectError)) return r;
      const d = readDiscovery(dataFolder);
      const dead = d !== undefined && (yield* Effect.promise(() => ended(d.pid, d.pidStartedAt)));
      const lock = lockHeld(dataFolder);
      if (lock !== true && whose === "own" && r.startId !== undefined) {
        const how = yield* left(dataFolder, r.startId);
        return yield* Effect.fail(
          new ConnectError({
            code: "not_started",
            message:
              how === "stopped"
                ? `${ENDED_AFTER_START}: ${r.message}`
                : how === "crashed"
                  ? `The daemon crashed before proving itself: ${r.message}`
                  : `The daemon ended before proving itself, and its data folder can't be read to tell how: ${r.message}`,
          }),
        );
      }
      if (lock === false)
        return yield* Effect.fail(
          new ConnectError({ code: "not_started", message: `${ENDED_AFTER_START}: ${r.message}` }),
        );
      const limit = Duration.toMillis(Duration.fromInputUnsafe(dead ? TEARDOWN : holder));
      if (began >= limit)
        return yield* Effect.fail(
          new ConnectError({
            code: "not_answering",
            message: "A daemon holds the data folder but never proves itself",
          }),
        );
      if ((yield* waited) < limit) yield* Effect.sleep(look);
    }
  });
// How often `proved` looks.
const LOOK: Duration.Input = "100 millis";

// Whether the user's Restart, from an app at `version`, replaces a failed
// core of app version `core`: never a newer app's, which only that app may.
const replacesFailed = (core: string, version: string) => !older(version, core);

/**
 * What a client that couldn't have a session may offer its user, from the
 * error `e`, as an app at `version`: `restart` when the user's Restart
 * (`ensure` with `replaceFailed`) replaces what failed, a start or a core
 * whose boot failed; `newer` when a newer app's core holds the folder,
 * which only that app replaces; `hung` when the core no longer answers,
 * which Force stop ends; `none` when no verb helps. A `not_ready` refusal
 * with no `appVersion`, made by hand rather than by `open`, reads as this app's.
 */
export const offersFor = (
  e: ConnectError,
  version: string = APP_VERSION,
): "restart" | "newer" | "hung" | "none" => {
  if (e.code === "not_answering") return "hung";
  if (e.code === "not_started") return "restart";
  if (e.code !== "refused") return "none";
  if (e.refused?.older === "client") return "newer";
  if (e.refused?.code !== "not_ready") return "none";
  return e.appVersion === undefined || replacesFailed(e.appVersion, version) ? "restart" : "newer";
};

// Whether app version `a` is older than `b`, by semantic versioning's
// order: numbers first, then a prerelease before its release.
export const older = (a: string, b: string): boolean => {
  const parse = (v: string) => {
    const [main = "", pre] = v.split("+")[0]!.split(/-(.*)/s);
    return { nums: main.split(".").map(Number), pre: pre === undefined ? [] : pre.split(".") };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < 3; i++) {
    const d = (x.nums[i] ?? 0) - (y.nums[i] ?? 0);
    if (d !== 0) return d < 0;
  }
  if (x.pre.length === 0 || y.pre.length === 0) return x.pre.length > y.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === q) continue;
    if (p === undefined) return true;
    if (q === undefined) return false;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) < Number(q);
    if (pn !== qn) return pn;
    return p < q;
  }
  return false;
};

// Stops the daemon of `dataFolder` and waits until its drain lets go of
// the lock (`released`).
const stopped = (dataFolder: string, client: string) =>
  Effect.andThen(stop(dataFolder, client), released(dataFolder));

/**
 * Once no process holds the lock of `dataFolder`, as after a drain or the
 * end of the process holding it, a minute at most; `not_answering` after.
 * Then the daemon started next takes it; on Windows an ended process's
 * other files may stay held a moment longer.  It sends no `stop`: a drain
 * has its own, and once that ends a second could reach the daemon started
 * next.
 */
export const released = (dataFolder: string) =>
  Effect.flatMap(freedWithin(dataFolder, "1 minute"), (freed) =>
    freed
      ? Effect.void
      : Effect.fail(
          new ConnectError({
            code: "not_answering",
            message: "The daemon didn't finish stopping within a minute",
          }),
        ),
  );

// Whether, within `within`, no process holds the lock of `dataFolder`; a
// lock that can't be read isn't free.  SQLite's lock tells no one when it
// frees, so it is looked at every 50 ms.
const freedWithin = (dataFolder: string, within: Duration.Input) =>
  Effect.sync(() => lockHeld(dataFolder)).pipe(
    Effect.repeat({ until: (h) => h === false, schedule: Schedule.spaced("50 millis") }),
    Effect.timeoutOption(within),
    Effect.map(Option.isSome),
  );

/** How a core stands once a session with it closed or couldn't open (`ended`). */
export type Standing = "running" | "stopped" | "crashed" | "unknown";

/**
 * How the daemon of start `startId` stands once a session with it has
 * closed or couldn't open: `running` when it still serves, so only the
 * session broke; `stopped` when another daemon answers or it says it
 * drains; otherwise as `left` sorts it once it no longer answers.  A
 * daemon that answers but doesn't prove itself, or `left` finds hung,
 * fails `not_answering`, for Force stop.
 */
export const ended = (dataFolder: string, startId: string): Effect.Effect<Standing, ConnectError> =>
  Effect.matchEffect(hello(dataFolder, "shell"), {
    onSuccess: (h) =>
      Effect.succeed(
        h.daemon.startId === startId && h.state.code !== "stopping"
          ? ("running" as const)
          : ("stopped" as const),
      ),
    onFailure: (e) => (e.code === "not_answering" ? Effect.fail(e) : left(dataFolder, startId)),
  });

// How long the OS may take to let go of a dead process's files.  Windows
// frees them only once the process's teardown ends, which on a busy
// computer took over 6 seconds after the kill: several times that,
// so a dead daemon's folder is always seen freed.
const TEARDOWN: Duration.Input = "30 seconds";

// One look at a data folder: whether its lock is held (undefined when it
// can't be read), then its discovery file.
interface Look {
  readonly lock: boolean | undefined;
  readonly file: Discovery | "none" | "unreadable";
}

// A look at `dataFolder`, the lock read before the file: a drain removes its
// discovery file before its process lets go of the lock, so a lock found
// free followed by a file that still names the start is a crash, never a
// stop that removed the file between the two reads.
const lookAt = (dataFolder: string): Effect.Effect<Look> =>
  Effect.sync(() => {
    const lock = lockHeld(dataFolder);
    return { lock, file: discoveryFile(dataFolder) };
  });

// What one look shows of the daemon of start `startId` once it no longer
// answers, or undefined while it can't tell (`left`).
const sortLeft = (startId: string, { lock, file }: Look) =>
  file === "unreadable"
    ? undefined
    : file === "none" || file.startId !== startId
      ? ("stopped" as const)
      : lock === false
        ? ("crashed" as const)
        : undefined;

// How the daemon of start `startId`, which no longer answers, left
// `dataFolder`: `stopped` once its discovery file no longer names that
// start, which only its own clean stop removes and another start replaces;
// `crashed` once the lock is free and the file still names it, as a daemon
// that died without draining leaves it (ARCHITECTURE.md, Daemon, "Lifetime"
// and "The discovery file").  While the lock is held and the file names it,
// the daemon may be draining or a crashed one the OS still tears down, so
// it looks again, as long as the OS may take (`TEARDOWN`); one still held
// then fails `not_answering`: it has no drain behind it, which removes the
// file first, so it is hung, for Force stop.  A file it can't read is no
// removed file, and a lock it can't read may be one a scan holds for a
// moment: it looks again at both.  `unknown` when, after that wait, the
// lock still can't be read while the file names the start, or the lock is
// free and the file still can't be read.
const left = (
  dataFolder: string,
  startId: string,
): Effect.Effect<Exclude<Standing, "running">, ConnectError> =>
  Effect.gen(function* () {
    const since = yield* Clock.currentTimeMillis;
    const limit = Duration.toMillis(Duration.fromInputUnsafe(TEARDOWN));
    for (;;) {
      const l = yield* lookAt(dataFolder);
      const sorted = sortLeft(startId, l);
      if (sorted !== undefined) return sorted;
      if ((yield* Clock.currentTimeMillis) - since >= limit) {
        if (l.lock !== true) return "unknown" as const;
        return yield* Effect.fail(
          new ConnectError({
            code: "not_answering",
            message: "The daemon no longer answers but still holds the data folder",
          }),
        );
      }
      yield* Effect.sleep(LOOK);
    }
  });

/**
 * Where a page whose proofs this client makes, such as the app's window,
 * reaches the daemon of `dataFolder` (`Endpoint`), from a fresh hello proved
 * with its token: so a hung daemon reads as hung, never as gone.  Asked
 * before each connect, never remembered: after a restart another local
 * account may bind the freed port and relay the proof, which carries no
 * channel binding.
 */
export const loopbackEndpoint = (dataFolder: string, client: string): Effect.Effect<Endpoint> =>
  hello(dataFolder, client).pipe(
    Effect.map((h) => (h.loopback === undefined ? undefined : loopbackUrl(h.loopback.port))),
    Effect.catch((e) =>
      Effect.succeed(e.code === "not_answering" ? ({ _tag: "hung" } as const) : undefined),
    ),
  );

// The daemon's hello alone (`session.hello`).
// `translated`: this client's program is translated, as `runsTranslated` says,
// which only a test sets otherwise.
export const hello = (dataFolder: string, client: string, translated = runsTranslated()) =>
  local(dataFolder, (channel, prover) => session.hello(channel, prover, client, translated));

// `stop`, on a connection of its own (`session.stop`).
export const stop = (dataFolder: string, client: string, translated = runsTranslated()) =>
  local(dataFolder, (channel, prover) => session.stop(channel, prover, client, translated));

// Force stop: kills the daemon the discovery file names, at once, without a
// word with it, for one that holds the lock but never proves itself
// (ARCHITECTURE.md, Daemon, "Startup state").  It kills only while the data
// folder's lock is held and the PID is still that daemon, running the same
// program as this client, as the app's daemon and its CLI do; a killed
// download resumes at the next start, which also stops the tools it left.
// `killed` answers once the OS has let go of the folder, so a start right
// after it never meets the dying daemon (`freedWithin`).  Where the
// discovery file names no running daemon, or there is none, `own` gives
// the PID of the caller's own start that holds the folder, if any, which it
// kills instead: the app's start that hangs before it listens
// (`startDaemon`'s `holder`).
// `none_running`: nobody holds the lock, so there is nothing to stop.
// Otherwise the reason says why, for the user to end the process by hand:
// the lock can't be read, the folder has no discovery file, its PID is no
// longer that daemon, or the OS refused the kill, each with nothing killed;
// or `still_held`, the kill was sent but `within` later the folder is
// still held, or its lock can't be read, as by a process stuck in a disk
// the OS can't interrupt; by
// default `within` is as long as the OS may take to let go of a dead
// process's files, so a kill that worked never reads as failed.
export type ForceStopped =
  | { readonly _tag: "killed"; readonly pid: number }
  | { readonly _tag: "none_running" }
  | NotKilled;
export const forceStop = (
  dataFolder: string,
  image: string = fs.realpathSync.native(process.execPath),
  within: Duration.Input = TEARDOWN,
  own: () => number | undefined = () => undefined,
): Effect.Effect<ForceStopped> =>
  Effect.gen(function* () {
    const held = lockHeld(dataFolder);
    if (held === false) return { _tag: "none_running" } as const;
    if (held === undefined) return { _tag: "not_killed", reason: "lock_unreadable" } as const;
    const d = readDiscovery(dataFolder);
    const named =
      d !== undefined && (yield* Effect.promise(() => isDaemon(d.pid, d.pidStartedAt, image)));
    // Where the file names no running daemon, as one a killed daemon left,
    // the caller's own start that holds the folder: its child, which the OS
    // can't give another process while the caller hasn't seen it exit.
    const pid = named ? d!.pid : own();
    if (pid === undefined)
      return d === undefined
        ? ({ _tag: "not_killed", reason: "no_discovery" } as const)
        : ({ _tag: "not_killed", reason: "not_daemon", pid: d.pid } as const);
    const killed = yield* Effect.callback<boolean>((resume) => {
      if (process.platform !== "win32") {
        try {
          process.kill(pid, "SIGKILL");
          resume(Effect.succeed(true));
        } catch (e) {
          // Gone since the check is as good as killed.
          resume(Effect.succeed((e as NodeJS.ErrnoException).code === "ESRCH"));
        }
      } else
        execFile(osProgram("taskkill"), ["/F", "/PID", String(pid)], { windowsHide: true }, (e) =>
          resume(Effect.succeed(e === null)),
        );
    });
    if (!killed) return { _tag: "not_killed", reason: "kill_refused", pid } as const;
    return (yield* freedWithin(dataFolder, within))
      ? ({ _tag: "killed", pid } as const)
      : ({ _tag: "not_killed", reason: "still_held", pid } as const);
  });
