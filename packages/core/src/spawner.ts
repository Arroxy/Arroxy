// Host's spawner: the one place a tool's process starts (ARCHITECTURE.md,
// Subprocesses and files, "Engines spawn only through Host's spawner").
// Each process gets a fixed environment with the daemon's user folders,
// never the rest of the daemon's own (on Windows libuv still copies in the
// user's profile folder and names), and on
// POSIX its own process group, so its whole tree stops together.  While it
// runs, its PID, its file (image), the step it ran for (`SpawnScope`) and
// when the daemon started it, by its own clock just before and just after
// the OS made it, are recorded in `host_processes`, asking the OS nothing,
// so a daemon that crashed leaves nothing a later start can't find.  That
// start, before any task resumes, asks the OS once, for every row, when
// each PID started and what it runs: a row is a leftover, killed and
// reported with the step it ran for, only while its PID runs its file and
// the OS's reading of its start falls in the recorded span, as far as that
// reading may run early (`startedIn`); a leftover the OS can't vouch for
// is forgotten unkilled, but for the group of a leader that ended while the
// daemon was dead, which still has a member running a file of Arroxy's
// tools and is killed (`orphanGroup`).  A Homebrew yt-dlp is a script, whose
// process image is its interpreter, so the sweep never matches it: after a
// crash its leftovers are forgotten, not killed.
//
// Why: the PID record is the core's data, and the app, the daemon and
// yt-dlp's JS runtime run one binary, so the image alone can match a
// stranger that got a reused PID; asking the OS at every spawn cost
// Windows a PowerShell run per tool, while the span lets a stranger in
// only in a window too narrow to meet (`startedIn`).
//
// On POSIX, when the leader exits, whatever else its group still runs is
// killed at once; Windows has nothing that tracks a child its leader left.
// Closing the spawn's scope stops a tree still running: SIGINT to the
// group, so a tool can finish what it was writing, then SIGKILL to the
// group after the grace; a signal never goes to a group whose leader has
// exited, whose id a stranger may have taken, except the reap's of a group
// with a member running a file of Arroxy's tools (`orphanGroup`).  Windows
// has no group signal Node can send without native code, so there the tree is killed at once
// with `taskkill /T /F`.  Nothing relies on the grace: a tool's output
// counts only when the tool itself reports success.

import { type ChildProcessWithoutNullStreams, execFile } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import {
  type Cause,
  Context,
  Deferred,
  Duration,
  Effect,
  Exit,
  Layer,
  Queue,
  type Scope,
  Sink,
  Stream,
} from "effect";
import type { SqlClient } from "effect/sql";
import { type Command, type Running, type SpawnError, Spawner } from "@arroxy/engine/values";
import type { Failed } from "./model.ts";
import { desktopSession, ownBinaryEnvironment } from "@arroxy/os/environment";
import { membersOf, osProgram, type Started, startsOf } from "@arroxy/os/processes";
import { spawn as spawnChild } from "@arroxy/os/spawn";
import { dataFolderFiles as files } from "./files.ts";
import { isOwnVersion } from "./tools.ts";

// Which module and step started a process, as `host_processes.scope`
// records it and the reap after a crash reports it: `<module>:<step>`, such
// as `sites:t_1.1.fetch` or `media:t_1.1.pass`, and for a Media file of its
// own `:<output>` more (`media:t_1.1.files:thumbnail`).  Whoever runs the
// step provides it; a process Sites holds for no step, a site proof's
// minter, is `sites:minter:<site>`, and Host's run of a user's tool for its
// version `host:version`.
export const SpawnScope = Context.Reference<string>("arroxy/core/SpawnScope", {
  defaultValue: () => "unknown",
});

const isWindows = process.platform === "win32";

// What every tool sees.  The only PATH is the OS's own folders: a tool's
// own folder is never on it; engines run each file by its full path.
// Beside it, the temporary folder and the daemon's own user folders, by
// name, never the rest of its environment: on POSIX HOME, XDG_CONFIG_HOME
// and the desktop session (`desktopSession`), and on Windows APPDATA and
// LOCALAPPDATA, which libuv doesn't add as it does USERPROFILE.  They
// follow the daemon's home (`daemonEnvironment`), so a tool that looks
// for the user's files, as yt-dlp does a browser's profiles and keyring,
// looks in that home: without HOME, POSIX gives a process the account's
// real home, a dev or test daemon's included.
// On POSIX the PATH also has `/usr/local/bin`, where a person installs
// programs, unless `osAlone`: a tool may ask for one by its name and run
// whatever has it.
const fixedEnv = (osAlone: boolean): Record<string, string> => {
  const own = (names: ReadonlyArray<string>) =>
    Object.fromEntries(
      names.flatMap((k) => {
        const v = process.env[k];
        return v === undefined ? [] : [[k, v]];
      }),
    );
  if (!isWindows)
    return {
      PATH: `${osAlone ? "" : "/usr/local/bin:"}/usr/bin:/bin:/usr/sbin:/sbin`,
      TMPDIR: os.tmpdir(),
      ...own(["HOME", "XDG_CONFIG_HOME", ...desktopSession]),
    };
  const root = process.env["SystemRoot"] ?? "C:\\Windows";
  return {
    PATH: `${root}\\System32;${root};${root}\\System32\\Wbem`,
    SystemRoot: root,
    windir: root,
    TEMP: os.tmpdir(),
    TMP: os.tmpdir(),
    ...own(["APPDATA", "LOCALAPPDATA"]),
  };
};
// Never passed, whoever sets them: Node options would put output on a JS
// runtime's stderr, and a proxy variable would send a tool around its route.
const refused = (k: string) => /^(node_options|.*_proxy)$/i.test(k);

// A command whose file is the app's own binary, such as the JS runtime,
// also gets what the runtime the app runs under needs to start it.
export const environment = (c: Command, ownBinary = false): Record<string, string> => {
  const osAlone = c.needsNoPrograms === true && !isOwnVersion(c.tool.version);
  const env: Record<string, string> = { ...fixedEnv(osAlone), ...c.tool.env, ...c.env };
  if (ownBinary)
    for (const [k, v] of Object.entries(ownBinaryEnvironment(env["PATH"])))
      if (v !== undefined) env[k] = v;
  for (const k of Object.keys(env)) if (refused(k)) delete env[k];
  return env;
};

// A tool's row holds when the daemon started it as `<ms>..<ms>`
// (`host_processes.started_at`).  Anything else is never a leftover.
const span = (before: number, after: number) => `${before}..${after}`;
const spanOf = (recorded: string) => {
  const m = /^(\d+)\.\.(\d+)$/.exec(recorded);
  return m === null ? undefined : { before: Number(m[1]), after: Number(m[2]) };
};
// What separate clock readings may differ by, Windows' coarsest included.
const SLACK = 100;
// Whether the OS's reading of a PID's start falls in the span recorded,
// as far as the reading may run early (up to a second on Linux and
// macOS).  A stranger that got a leftover's
// PID started after that tool exited, so it falls in only if the tool
// lived about as long as the reading's error, under a second and a half,
// the daemon crashed before forgetting it, the OS gave its PID out again
// at once, and the stranger runs the very file in this data folder's
// tools.  A wall-clock step since the spawn moves Linux's reading: forward,
// a leftover is missed; backward, a stranger's window grows by the step.
const startedIn = (seen: Started, recorded: string) => {
  const s = spanOf(recorded);
  return s !== undefined && seen.at >= s.before - seen.early - SLACK && seen.at <= s.after + SLACK;
};

// Whether a group `pid` leads has members though no process has the PID: its
// leader ended, and while any member lives the PID can't be given out again.
// That alone doesn't make the group ours: a stranger may have got the PID
// after our group ended and ended its own leader while its children live
// on.  So a member must run a file of Arroxy's tools folder (`tools`,
// resolved), which a stranger runs only by hand, and the daemon's own group
// is never one.  A group whose members are all another user's is never
// ours.
const orphanGroup = async (pid: number, recorded: string, tools: string) => {
  const probe = (target: number) => {
    try {
      process.kill(target, 0);
      return true;
    } catch (e) {
      return target > 0 && (e as NodeJS.ErrnoException).code === "EPERM";
    }
  };
  // A row no core of today wrote is never a leftover.
  if (spanOf(recorded) === undefined || probe(pid) || !probe(-pid)) return false;
  const members = await membersOf(pid);
  // Never the daemon's own group.
  return (
    !members.some((m) => m.pid === process.pid) &&
    members.some((m) => m.image.startsWith(tools + path.sep))
  );
};
const signalGroup = (pid: number, signal: NodeJS.Signals) => {
  try {
    process.kill(-pid, signal);
  } catch {
    // the group is gone
  }
};
const taskkill = (pid: number) =>
  Effect.callback<void>((resume) => {
    execFile(osProgram("taskkill"), ["/T", "/F", "/PID", String(pid)], { windowsHide: true }, () =>
      resume(Effect.void),
    );
  });

const failed = (c: Command, reason: string): SpawnError => ({
  _tag: "spawn_error",
  tool: c.tool.tool,
  reason,
});
/**
 * Whether a start's error `code` means the system won't run a file that is
 * there, as far as Node tells: it has no name for the one Smart App Control
 * gives (ERROR_SYSTEM_INTEGRITY_POLICY_VIOLATION), nor for some rarer ones, as
 * Windows short of its page file, so "may" is all the user can be told.
 */
export const refusesStart = (code: string | undefined) =>
  code === "UNKNOWN" || code === "EACCES" || code === "EPERM";
// Windows ends a program whose DLL it refuses to load with a status of its
// system integrity's (0xC0E9xxxx), as Smart App Control does to an FFmpeg
// whose libraries it doesn't know.  No other system has an exit code so high.
const refusedPart = (code: number) => code >>> 16 === 0xc0e9;
/** What a step fails with whose tool the system refuses to run; undefined for any other error. */
export const refusedTool = (e: { readonly _tag: string } | SpawnError): Failed | undefined =>
  "refused" in e && e.refused === true
    ? { code: "tool_refused", params: { tool: e.tool, windows: isWindows } }
    : undefined;

// A line stream fed from a pipe: every line is queued as it arrives, so a
// tool never blocks on output its engine reads late.
const lines = (from: NodeJS.ReadableStream, to: Queue.Queue<string, Cause.Done>) => {
  let rest = "";
  from.setEncoding("utf8");
  from.on("data", (chunk: string) => {
    const parts = (rest + chunk).split("\n");
    rest = parts.pop() ?? "";
    for (const p of parts) Queue.offerUnsafe(to, p.endsWith("\r") ? p.slice(0, -1) : p);
  });
  from.on("end", () => {
    if (rest !== "") Queue.offerUnsafe(to, rest);
    Queue.endUnsafe(to);
  });
  from.on("error", () => Queue.endUnsafe(to));
};

export interface SpawnerOptions {
  readonly grace?: Duration.Input; // between SIGINT and SIGKILL, POSIX only; 5 s by default
}

export const makeSpawner = (sql: SqlClient.SqlClient, options: SpawnerOptions = {}) => {
  const grace = Duration.fromInputUnsafe(options.grace ?? "5 seconds");
  const forget = (pid: number, at: string) =>
    sql`DELETE FROM host_processes WHERE pid = ${pid} AND started_at = ${at}`.pipe(Effect.ignore);

  const spawn = (c: Command): Effect.Effect<Running, SpawnError, Scope.Scope> =>
    Effect.gen(function* () {
      const names = Object.keys(c.tool.files);
      const name = c.file ?? (names.length === 1 ? names[0] : undefined);
      const file = name === undefined ? undefined : c.tool.files[name];
      if (file === undefined) return yield* Effect.fail(failed(c, `no file ${c.file ?? ""}`));
      // Resolved as the reap resolves what the OS reports: case, short
      // names and mapped drives too.
      const image = yield* Effect.mapError(files.realpath(file), () =>
        failed(c, `missing ${file}`),
      );
      const ownImage = yield* Effect.orElseSucceed(
        files.realpath(process.execPath),
        () => process.execPath,
      );
      const scope = yield* SpawnScope;
      const stdout = yield* Queue.unbounded<string, Cause.Done>();
      const stderr = yield* Queue.unbounded<string, Cause.Done>();
      const exited = yield* Deferred.make<number>();

      const { child, forgetIt } = yield* Effect.acquireRelease(
        Effect.gen(function* () {
          let at = "";
          const p = yield* Effect.callback<ChildProcessWithoutNullStreams, SpawnError>((resume) => {
            const before = Date.now();
            const p = spawnChild(file, [...c.args], {
              cwd: c.cwd,
              env: environment(c, image === ownImage),
              detached: !isWindows,
              windowsHide: true,
              stdio: ["pipe", "pipe", "pipe"],
            });
            at = span(before, Date.now());
            lines(p.stdout, stdout);
            lines(p.stderr, stderr);
            p.stdin.on("error", () => {});
            p.once("exit", (code, signal) => {
              // What the tree left behind dies with its leader, now, while
              // its members keep the group's id from being reused.
              if (!isWindows && p.pid !== undefined) signalGroup(p.pid, "SIGKILL");
              const n = signal === null ? 0 : (os.constants.signals[signal] ?? 0);
              Deferred.doneUnsafe(exited, Exit.succeed(code ?? 128 + n));
            });
            p.once("spawn", () => resume(Effect.succeed(p)));
            // In the user's words, built from what the error means; Node's
            // own text goes to the log.
            p.once("error", (e: NodeJS.ErrnoException) =>
              resume(
                Effect.andThen(
                  Effect.logWarning(`${c.tool.tool} didn't start`, e.message),
                  Effect.fail({
                    ...failed(c, `${file} won't run (${e.code ?? "unknown"})`),
                    ...(refusesStart(e.code) ? { refused: true as const } : {}),
                  }),
                ),
              ),
            );
          });
          const pid = p.pid;
          if (pid === undefined) return { child: p, forgetIt: Effect.void };
          yield* sql`
            INSERT OR REPLACE INTO host_processes (pid, started_at, image, scope)
            VALUES (${pid}, ${at}, ${image}, ${scope})`.pipe(Effect.ignore);
          return { child: p, forgetIt: forget(pid, at) };
        }),
        ({ child: p, forgetIt }) =>
          Effect.gen(function* () {
            const pid = p.pid;
            if (pid === undefined) return;
            // Once the leader has exited, its exit killed the group: the
            // PID and group id may already belong to a stranger.
            if (!Deferred.isDoneUnsafe(exited)) {
              if (isWindows) yield* taskkill(pid);
              else {
                signalGroup(pid, "SIGINT");
                yield* Effect.raceFirst(Deferred.await(exited), Effect.sleep(grace));
                if (!Deferred.isDoneUnsafe(exited)) signalGroup(pid, "SIGKILL");
              }
            }
            yield* forgetIt;
          }),
      );
      // A process that ends by itself is forgotten at once.
      yield* Effect.forkScoped(Effect.andThen(Deferred.await(exited), forgetIt));

      return {
        stdin: Sink.forEach((line: string) =>
          Effect.sync(() => void child.stdin?.write(`${line}\n`)),
        ),
        stdout: Stream.fromQueue(stdout),
        stderr: Stream.fromQueue(stderr),
        exit: Effect.flatMap(Deferred.await(exited), (code) =>
          refusedPart(code)
            ? Effect.fail({
                ...failed(c, `${file} won't run (0x${(code >>> 0).toString(16)})`),
                refused: true as const,
              })
            : Effect.succeed(code),
        ),
      } satisfies Running;
    });

  return { spawn };
};

export const spawnerLayer = (sql: SqlClient.SqlClient, options?: SpawnerOptions) =>
  Layer.succeed(Spawner, makeSpawner(sql, options));

// At start, before anything runs: kills each process tree a crashed
// daemon left, if its PID still runs the same file and started in the span
// recorded, and isn't this daemon, then forgets them all.  Answers what it
// killed, with the step each had run for, and what it forgot unkilled and
// why, so a tool a crash left running that this start didn't find can be
// told from one that had ended.
export interface Reaped {
  readonly pid: number;
  readonly scope: string;
}
// `why`: the OS gave no reading of the PID (`gone`), it runs another file,
// or its start falls outside the recorded span, which an unreadable span
// does too; `recorded`, the span as the row has it, and `seen`, the OS's
// reading of the start and how early it may run, say by how much.
export interface Forgotten {
  readonly scope: string;
  readonly why: "gone" | "other_file" | "other_start";
  readonly recorded: string;
  readonly seen?: { readonly at: number; readonly early: number };
}
export interface Reap {
  readonly killed: ReadonlyArray<Reaped>;
  readonly forgotten: ReadonlyArray<Forgotten>;
}
export const reapLeftovers = (sql: SqlClient.SqlClient, toolsFolder?: string) =>
  Effect.gen(function* () {
    const tools =
      toolsFolder === undefined
        ? undefined
        : yield* Effect.orElseSucceed(files.realpath(toolsFolder), () => undefined);
    const rows = yield* sql<{ pid: number; started_at: string; image: string; scope: string }>`
      SELECT pid, started_at, image, scope FROM host_processes`;
    const now = yield* Effect.promise(() => startsOf(rows.map((r) => r.pid)));
    const killed: Array<Reaped> = [];
    const forgotten: Array<Forgotten> = [];
    for (const r of rows) {
      const seen = now.get(r.pid);
      // A leader that ended by itself after its daemon died, which a tree's
      // end with its leader needs alive, leaves its members running.
      if (
        seen === undefined &&
        !isWindows &&
        r.pid !== process.pid &&
        tools !== undefined &&
        (yield* Effect.promise(() => orphanGroup(r.pid, r.started_at, tools)))
      ) {
        signalGroup(r.pid, "SIGKILL");
        killed.push({ pid: r.pid, scope: r.scope });
        continue;
      }
      if (seen === undefined || seen.image !== r.image || !startedIn(seen, r.started_at)) {
        forgotten.push({
          scope: r.scope,
          why: seen === undefined ? "gone" : seen.image !== r.image ? "other_file" : "other_start",
          recorded: r.started_at,
          ...(seen === undefined ? {} : { seen: { at: seen.at, early: seen.early } }),
        });
        continue;
      }
      if (r.pid === process.pid) continue;
      if (isWindows) yield* taskkill(r.pid);
      else signalGroup(r.pid, "SIGKILL");
      killed.push({ pid: r.pid, scope: r.scope });
    }
    yield* sql`DELETE FROM host_processes`;
    return { killed, forgotten } satisfies Reap;
  });
