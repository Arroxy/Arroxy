// A checkout's dev daemon (CONTRIBUTING.md, Traps): started on a data folder
// of its own, in the background, and stopped so it drains, as on Quit.
// `scripts/dev.ts` is its command line; journeys start one the same way.
// Beside the data folder go its log, `daemon.log`, which each start appends
// its lifecycle lines and stderr to, and its home, `home/`, so a choice left
// Automatic, such as the download folder, never reaches the real one.

import { type ChildProcess, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { Effect } from "effect";
import { stop } from "@arroxy/client/node/connect";
import { readDiscovery } from "@arroxy/os/discovery";
import { daemonEnvironment } from "@arroxy/os/environment";
import { lockHeld } from "@arroxy/os/lock";
import { endedCheck } from "@arroxy/os/processes";
import { asNode, checkout, startLogged, type Line } from "./logged.ts";

// What a failed line says went wrong, in the process's words.
const why = (failed: Line) =>
  [(failed["reason"] as { message?: unknown } | undefined)?.message, failed["error"]]
    .filter((x) => x !== undefined)
    .map(String)
    .join(": ");

// The daemons this process started that it hasn't reaped yet, by PID.  A
// stop waits for their reaping, so once it resolves `process.kill(pid, 0)`
// no longer finds one, as it would find the zombie on Linux.
const unreaped = new Map<number, ChildProcess>();

// A start under way on `data`: its process's PID, in `<data>.starting`
// beside the data folder from the moment the process exists until the start
// has gone one way or another.  A daemon takes its folder's lock and listens
// only a moment after it exists, and a reaper (reaper.ts) whose owner ended
// in that moment must wait for it.
const STARTING = ".starting";
const startingFile = (data: string) => `${data}${STARTING}`;

/** The data folder whose start under way `file` records, if it records one. */
export const startingOf = (file: string): string | undefined =>
  file.endsWith(STARTING) ? file.slice(0, -STARTING.length) : undefined;

// How long a start may take to listen: far longer than any does.
const START_MS = 60_000;

// How often a wait looks again: a start or a stop takes a few tenths of a
// second, so a tenth of a second between looks was a third of it.
const POLL_MS = 20;

/**
 * Resolves once no start of the dev daemon of `data` is under way: none was
 * recorded, its process has ended, or it listens, so a stop reaches it.
 */
export const startSettled = async (data: string): Promise<void> => {
  let pid: number;
  try {
    pid = Number(fs.readFileSync(startingFile(data), "utf8"));
  } catch {
    return;
  }
  for (const end = Date.now() + START_MS; Date.now() < end; await delay(POLL_MS))
    if (readDiscovery(data)?.pid === pid || !runs(pid)) return;
};

// Whether process `pid` runs: a zombie has ended.
const runs = (pid: number) => {
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EPERM") return false;
  }
  return !zombie(pid);
};

/** How a start went. */
export type Started =
  | { readonly _tag: "ready"; readonly pid: number; readonly log: string }
  // One was already running on the folder, and is left as it is.
  | { readonly _tag: "running"; readonly pid?: number }
  // It started but its boot failed; it stays up to tell clients why.
  | { readonly _tag: "cant_work"; readonly why: string; readonly log: string }
  | { readonly _tag: "not_started"; readonly why: string; readonly log: string };

/** The daemon's script in this checkout, which `startDaemon` runs unless it is given another. */
export const daemonSource = path.join(checkout, "packages/core/src/main.ts");

/**
 * Starts the dev daemon of `data`, a dev core with the fixture site, with the
 * daemon's own `flags`, unless one runs there.  `program` is the script it
 * runs: the checkout's sources, or a bundle of them (`Programs`).  `env` goes
 * over the environment the app would give it.
 */
export const startDaemon = async (
  data: string,
  flags: ReadonlyArray<string> = [],
  program: string = daemonSource,
  env: NodeJS.ProcessEnv = {},
): Promise<Started> => {
  const running = (): Started => {
    const pid = readDiscovery(data)?.pid;
    return { _tag: "running", ...(pid === undefined ? {} : { pid }) };
  };
  if (lockHeld(data) === true) return running();
  const home = path.join(path.dirname(data), "home");
  const log = path.join(path.dirname(data), "daemon.log");
  fs.mkdirSync(data, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  const { child, lines } = await startLogged(
    [program, "--data", data, "--fixture-site", ...flags],
    log,
    ["ready", "failed", "lock_held"],
    { ...daemonEnvironment(home), ...env },
    (pid) => fs.writeFileSync(startingFile(data), String(pid)),
  ).finally(() => fs.rmSync(startingFile(data), { force: true }));
  if (child.exitCode === null && child.signalCode === null) {
    const pid = child.pid!;
    unreaped.set(pid, child);
    child.once("exit", () => unreaped.delete(pid));
  }
  if (lines.some((l) => l.event === "ready")) return { _tag: "ready", pid: child.pid!, log };
  if (lines.some((l) => l.event === "lock_held")) return running();
  const failed = lines.find((l) => l.event === "failed");
  // A boot that fails once the daemon listens stays up to say why; one that
  // fails before it ends the process, maybe a moment after its line.
  if (failed !== undefined && lines.some((l) => l.event === "listening"))
    return { _tag: "cant_work", why: why(failed), log };
  // Ended, so its lock is free once this returns; held by a ref meanwhile,
  // since the detached daemon's process is unref'd.
  if (child.exitCode === null && child.signalCode === null) {
    child.ref();
    await new Promise((done) => child.once("exit", done));
  }
  return {
    _tag: "not_started",
    why: failed === undefined ? `exit ${String(child.exitCode ?? child.signalCode)}` : why(failed),
    log,
  };
};

// `arroxy <args>` on this checkout's CLI, on `data`, printing what it
// prints; its exit code.
const arroxy = (data: string, args: ReadonlyArray<string>): number =>
  spawnSync(process.execPath, [path.join(checkout, "packages/cli/src/main.ts"), ...args], {
    stdio: "inherit",
    env: { ...process.env, ...asNode, ARROXY_DATA: data },
  }).status ?? 1;

// Asks the daemon of `data` to stop over a connection of this process, as
// `arroxy daemon stop --yes` does, without starting a CLI process: whether it
// was asked, or none runs.  Anything that goes wrong, a thrown error too,
// reads as not asked, so the caller force-stops.
const askStop = (data: string): Promise<boolean> =>
  Effect.runPromise(
    stop(data, "cli").pipe(
      Effect.as(true),
      Effect.catch((e) => Effect.succeed(e.code === "none_running")),
    ),
  ).catch(() => false);

// Whether process `pid` has exited and waits for its parent to reap it, as
// an orphan does in a container whose first process reaps none (Linux's
// `/proc`; elsewhere the OS reaps orphans).
const zombie = (pid: number): boolean => {
  let stat: string;
  try {
    stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
  } catch {
    return false;
  }
  const name = stat.lastIndexOf(")");
  return stat.charAt(name + 2) === "Z";
};

// Whether, within `ms`, the data folder's lock is free and the daemon's
// process has exited and, if this process started it, been reaped: a daemon
// lets go of its lock before it exits.  One this process started has
// exited once its own exit is seen, which also reaps it; any other is asked
// of the OS (`endedCheck`, which a reused PID doesn't fool, or a zombie), and
// that costs a process to read while it still runs: on Windows a PowerShell
// call of about a second, which every journey's end made.
const exited = async (
  data: string,
  daemon: { readonly pid: number; readonly pidStartedAt: string } | undefined,
  ms: number,
): Promise<boolean> => {
  const child = daemon === undefined ? undefined : unreaped.get(daemon.pid);
  const ended = endedCheck();
  const gone = async () => {
    if (lockHeld(data) !== false) return false;
    if (daemon === undefined) return true;
    if (child !== undefined) return child.exitCode !== null || child.signalCode !== null;
    return zombie(daemon.pid) || (await ended(daemon.pid, daemon.pidStartedAt));
  };
  for (const end = Date.now() + ms; Date.now() < end; await delay(POLL_MS))
    if (await gone()) return true;
  return gone();
};

/**
 * How long a stop waits for the daemon to let go of its folder.  A drain
 * kills what still runs after a short grace (ARCHITECTURE.md, Daemon,
 * Lifetime), so a daemon still holding its folder after this no longer
 * drains.
 */
export const DRAIN_MS = 60_000;

/** How a stop went. */
export type Stopped =
  | { readonly _tag: "none" }
  | { readonly _tag: "stopped" }
  // Asked, or killed for not answering, but it still holds the folder or runs.
  | { readonly _tag: "still_holds" }
  // It didn't answer, and force stop couldn't end it, or it never listened.
  | { readonly _tag: "not_stopped" };

// Whether the daemon holding `data` listens, which its discovery file
// says, waiting while it is still starting: a daemon takes its folder's
// lock well before it listens.  A file whose process no longer runs is one
// a killed daemon left, which a start replaces only once it listens.
// `gone` once the folder is let go first, `never` when it still isn't
// listening after a start's time.
const listening = async (data: string): Promise<"yes" | "gone" | "never"> => {
  const listens = () => {
    const d = readDiscovery(data);
    return d !== undefined && runs(d.pid);
  };
  for (const end = Date.now() + START_MS; Date.now() < end; await delay(POLL_MS)) {
    if (listens()) return "yes";
    if (lockHeld(data) === false) return "gone";
  }
  return listens() ? "yes" : lockHeld(data) === false ? "gone" : "never";
};

/**
 * Stops the dev daemon of `data`, or any other on it, such as the app's:
 * sends `stop`, so it drains as on Quit, and resolves once it has exited.
 * One still starting, which holds the folder before it listens, is asked
 * once it listens; one whose start ends by itself first was none, and
 * one that never listens is not stopped.  It kills only a daemon that
 * doesn't answer, and only while its PID still runs the daemon the
 * discovery file names (`arroxy daemon force-stop`).
 */
export const stopDaemon = async (data: string): Promise<Stopped> => {
  if (lockHeld(data) === false) return { _tag: "none" };
  const listens = await listening(data);
  if (listens === "gone") return { _tag: "none" };
  if (listens === "never") return { _tag: "not_stopped" };
  const daemon = readDiscovery(data);
  const asked = await askStop(data);
  if (!asked && arroxy(data, ["daemon", "force-stop"]) !== 0) return { _tag: "not_stopped" };
  return (await exited(data, daemon, DRAIN_MS)) ? { _tag: "stopped" } : { _tag: "still_holds" };
};
