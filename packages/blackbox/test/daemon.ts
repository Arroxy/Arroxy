// A daemon as a server runs it: its own process on this runtime, with a
// data folder of its own and a fixed environment, driven only over the
// contract.  The suite waits on what the daemon says on stdout, never on time.

import { type ChildProcess, spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { connect, forceStop } from "@arroxy/client/node/connect";
import { programs } from "@arroxy/dev/testPrograms";
import { userDataFolder } from "@arroxy/os/dataFolder";
import { daemonEnvironment } from "@arroxy/os/environment";

/**
 * The program that runs the daemon and the CLI: this process's Node, or, when
 * `ARROXY_BLACKBOX_RUNTIME` names Electron's executable, Electron in Node
 * mode, as the app runs the daemon.  Both are given the environment
 * the app gives.
 */
const asked = process.env["ARROXY_BLACKBOX_RUNTIME"];
export const electron = asked !== undefined;
export const runtime = asked ?? process.execPath;
export const runtimeEnvironment: NodeJS.ProcessEnv = electron ? { ELECTRON_RUN_AS_NODE: "1" } : {};

export interface Daemon {
  readonly dataFolder: string;
  // Its home folder, of its own, so a choice left Automatic never reaches
  // the real one.
  readonly home: string;
  readonly process: ChildProcess;
  // Resolves on the first lifecycle line with this event, such as "ready";
  // rejects once the daemon has exited without saying it.
  readonly next: (
    event: string,
  ) => Promise<{ readonly event: string; readonly [k: string]: unknown }>;
  readonly exited: Promise<number | null>;
}

// A folder of the test file's own, deleted once its tests are done: a
// machine that keeps its temp folder, such as the dev sandbox, would
// otherwise fill its disk with daemons' data folders and media.  Its name
// carries this process's PID, so a later run can tell it was left behind.
const made: Array<string> = [];
const PREFIX = "arroxy-bb-";
export const tempFolder = (name: string) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `${PREFIX}${process.pid}-${name}-`));
  made.push(dir);
  return dir;
};
const usersDataIn = (home: string) =>
  userDataFolder(process.platform, daemonEnvironment(home), home);
/**
 * A home of its own and, in it, the data folder the installed app keeps
 * there, for `startDaemon(data, args, { home })`: the core treats the user's
 * own data folder otherwise than one someone named, such as `tempFolder`'s,
 * as no download may go anywhere in it.
 */
export const installedFolders = (): { readonly home: string; readonly data: string } => {
  const home = tempFolder("home");
  const data = usersDataIn(home);
  fs.mkdirSync(data, { recursive: true });
  return { home, data };
};

// What each daemon its file starts says on standard output and error, kept
// for CI's evidence (scripts/ci-evidence.ts) in
// `reports/logs/blackbox-<runtime>-<file>-<n>/`, `<n>` the order it started
// in.  It is appended as it arrives, never written out by a hook: a hook that
// times out is cut off and the hooks after it skipped, so a file whose
// `afterAll` hangs would otherwise keep nothing.  A file whose tests and hooks
// all passed deletes its folders.
const reports =
  process.env["ARROXY_REPORTS"] ?? fileURLToPath(new URL("../../../reports/", import.meta.url));
let fileName = "unknown";
// eslint-disable-next-line no-empty-pattern -- vitest reads the context's fixtures by destructuring
beforeAll(({}, suite) => {
  fileName = path.basename(suite.file.name).replace(/(\.test)?\.ts$/, "");
});
const logged: Array<string> = [];
/** A daemon's two log files, open for appending; none when the disk won't have them. */
const openLogs = (): { out: number; err: number } | undefined => {
  try {
    const on = process.env["ARROXY_BLACKBOX_RUNTIME"] === undefined ? "node" : "electron";
    const into = path.join(reports, "logs", `blackbox-${on}-${fileName}-${logged.length + 1}`);
    // Whatever an earlier run left under this name is not this daemon's.
    fs.rmSync(into, { recursive: true, force: true });
    fs.mkdirSync(into, { recursive: true });
    logged.push(into);
    const out = fs.openSync(path.join(into, "stdout.log"), "a");
    try {
      return { out, err: fs.openSync(path.join(into, "stderr.log"), "a") };
    } catch (e) {
      fs.closeSync(out);
      throw e;
    }
  } catch {
    return undefined;
  }
};
const append = (fd: number | undefined, b: Buffer) => {
  if (fd === undefined) return;
  try {
    fs.writeSync(fd, b);
  } catch {
    // The record is a help, never a reason for a test to fail.
  }
};
interface Ran {
  readonly result?: { readonly state?: string };
  readonly tasks?: ReadonlyArray<Ran>;
}
const failed = (task: Ran): boolean =>
  task.result?.state === "fail" || (task.tasks ?? []).some(failed);

// Every daemon a test started, so none outlives its file: a test that fails
// before it stops its daemon would leave it running.
const started = new Set<Daemon>();
// eslint-disable-next-line no-empty-pattern -- vitest reads the context's fixtures by destructuring
afterAll(async ({}, suite) => {
  for (const d of started) d.process.kill();
  await Promise.all([...started].map((d) => d.exited));
  started.clear();
  for (const dir of made.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
  if (!failed(suite))
    for (const dir of logged.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
// A run interrupted before its hooks, such as by Ctrl-C.
process.once("exit", () => {
  for (const d of started) d.process.kill();
});

export const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/**
 * What runs killed outright left: each of this harness's folders whose
 * process is gone, with the daemon its discovery file names stopped first.
 * Force stop kills only the daemon that holds that folder's lock, so it
 * never reaches another run's daemon, an installed Arroxy or a dev daemon.
 * A run is judged by `isAlive`, the OS's PID table unless a test says
 * otherwise: the OS may give an ended run's PID to any process started
 * after it, which then keeps that run's folders until it ends.
 */
export const sweepLeftovers = async (
  tmp = os.tmpdir(),
  isAlive: (pid: number) => boolean = alive,
): Promise<ReadonlyArray<string>> => {
  const swept: Array<string> = [];
  // Every owner is judged before any stop: a stop starts processes, and on
  // Windows one may get an ended owner's PID, which would then look alive.
  const left = fs.readdirSync(tmp).filter((name) => {
    const owner = Number(/^arroxy-bb-(\d+)-/.exec(name)?.[1]);
    return Number.isInteger(owner) && owner !== process.pid && !isAlive(owner);
  });
  for (const name of left) {
    const dir = path.join(tmp, name);
    // Its daemon's data folder, or a home with one in it (`installedFolders`).
    const inHome = usersDataIn(dir);
    const stopped = await Effect.runPromise(
      forceStop(fs.existsSync(inHome) ? inHome : dir, fs.realpathSync.native(runtime)),
    );
    // A daemon force stop couldn't stop keeps its folder, so a later run can
    // still find it, as can a person.
    if (stopped._tag === "not_killed") {
      process.stderr.write(`left ${dir}: its daemon wasn't stopped (${stopped.reason})\n`);
      continue;
    }
    try {
      // Windows lets go of a killed process's files a moment after the kill.
      await fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5 });
      swept.push(dir);
    } catch {
      // A later run tries again.
    }
  }
  return swept;
};
await sweepLeftovers();

// The fixture site's items have no video, which a video profile, the
// starting one, asks about; a journey that isn't about that takes
// everything instead, as a user who chose it would.  `profile: false` keeps
// the starting profile.
const takeEverything = (dataFolder: string) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.flatMap(connect(dataFolder, "cli"), (c) =>
        Effect.flatMap(
          c.watch({ of: { _tag: "device", where: {} } }).pipe(
            Stream.filter((e) => (e as Record<string, any>)["_tag"] === "record"),
            Stream.map((e) => (e as Record<string, any>)["record"] as Record<string, any>),
            Stream.runHead,
          ),
          (head) =>
            c.call("edit", {
              batch: [
                {
                  ref: (head as any).value.ref,
                  patch: { activeProfile: "builtin.everything" },
                },
              ],
            }),
        ),
      ),
    ),
  );

// A test core, which has the fixture site among its sites and every area
// on; `fixtureSite: false` starts one without the site, and `allAreas:
// false` one that turns off what a release does, as a user's core is.  Its home is a temp
// folder of its own, or `home`, which a test fills first.  Whoever runs it has
// said they read what Arroxy is for, as a server's owner may, or every download
// a window's session adds would wait; `terms: false` starts one nobody has.
export const startDaemon = (
  dataFolder: string,
  args: ReadonlyArray<string> = [],
  {
    fixtureSite = true,
    allAreas = true,
    home = tempFolder("home"),
    profile = true,
    terms = true,
  }: {
    readonly fixtureSite?: boolean;
    readonly allAreas?: boolean;
    readonly home?: string;
    readonly profile?: boolean;
    readonly terms?: boolean;
  } = {},
): Daemon => {
  // Never the machine's own tools, which differ by runner.
  const flags = [
    "--data",
    dataFolder,
    "--no-tool-search",
    ...(fixtureSite ? ["--fixture-site"] : []),
    ...(allAreas ? ["--all-areas"] : []),
  ];
  const child = spawn(runtime, [programs.daemon, ...flags, ...args], {
    env: {
      ...daemonEnvironment(home),
      ...runtimeEnvironment,
      ...(terms ? { ARROXY_TERMS: "understood" } : {}),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const logs = openLogs();
  const seen: Array<{ readonly event: string }> = [];
  const waiting: Array<{
    event: string;
    resolve: (e: { event: string }) => void;
    reject: (e: Error) => void;
  }> = [];
  let gone: number | null | undefined;
  const exitedBefore = (event: string) =>
    new Error(`the daemon exited (${String(gone)}) before "${event}"`);
  let buffer = "";
  child.stdout!.on("data", (b: Buffer) => {
    append(logs?.out, b);
    buffer += b.toString("utf8");
    let i: number;
    while ((i = buffer.indexOf("\n")) >= 0) {
      const e = JSON.parse(buffer.slice(0, i)) as { event: string };
      buffer = buffer.slice(i + 1);
      seen.push(e);
      for (const w of waiting.filter((w) => w.event === e.event)) {
        waiting.splice(waiting.indexOf(w), 1);
        w.resolve(e);
      }
    }
  });
  let stderr = "";
  child.stderr!.on("data", (b: Buffer) => {
    append(logs?.err, b);
    stderr += b.toString("utf8");
  });
  // On close rather than exit, so every line it wrote has been read.
  const exited = new Promise<number | null>((resolve) =>
    child.on("close", (code) => {
      for (const fd of [logs?.out, logs?.err]) if (fd !== undefined) fs.closeSync(fd);
      if (stderr.length > 0) process.stderr.write(`daemon stderr:\n${stderr}\n`);
      gone = code;
      for (const w of waiting.splice(0)) w.reject(exitedBefore(w.event));
      resolve(code);
    }),
  );
  let ready: Promise<unknown> | undefined;
  const daemon: Daemon = {
    dataFolder,
    home,
    process: child,
    exited,
    next: (event) =>
      new Promise<{ event: string }>((resolve, reject) => {
        const had = seen.find((e) => e.event === event);
        if (had !== undefined) resolve(had);
        else if (gone !== undefined) reject(exitedBefore(event));
        else waiting.push({ event, resolve, reject });
      }).then(async (e) => {
        if (event === "ready" && profile && fixtureSite && !args.includes("--old-arroxy")) {
          ready ??= takeEverything(dataFolder);
          await ready;
        }
        return e;
      }),
  };
  started.add(daemon);
  void exited.then(() => started.delete(daemon));
  return daemon;
};
