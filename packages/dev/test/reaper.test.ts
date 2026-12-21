// A reaper (reaper.ts) as a killed test run meets it: the run's own hooks
// never ran, so only the reaper is left to stop what the run started.

import { spawn } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { expect, it, onTestFinished } from "vitest";
import { stopDaemon } from "../src/daemon.ts";
import { tempFolder } from "../src/temp.ts";

const src = (file: string) =>
  JSON.stringify(pathToFileURL(path.join(import.meta.dirname, "../src", file)).href);

// What the reaper of `folder` says first, by then every daemon it stopped
// having exited.
const reaperSays = (folder: string) =>
  new Promise<unknown>((done) => {
    const log = path.join(folder, "reaper.log");
    const check = () => {
      const text = fs.existsSync(log) ? fs.readFileSync(log, "utf8") : "";
      if (!text.includes("\n")) return;
      watcher.close();
      done(JSON.parse(text.slice(0, text.indexOf("\n"))));
    };
    const watcher = fs.watch(folder, check);
    check();
  });

// The lifecycle events in the log beside data folder `data`.
const events = (data: string) =>
  [
    ...fs
      .readFileSync(path.join(path.dirname(data), "daemon.log"), "utf8")
      .matchAll(/^\{"event":"(\w+)"/gm),
  ].map((m) => m[1]!);

it("stops each dev daemon in a reaped folder, a start still under way included, draining it as on Quit, once the process that tied the folder is killed", async () => {
  const folder = tempFolder("reaped");
  // Where a journey's scenario keeps its data folder, and where a scenario
  // test's does, the deepest a harness has.
  const ready = path.join(folder, "ready", "data");
  const starting = path.join(folder, "test", "starting", "data");
  onTestFinished(async () => void (await Promise.all([ready, starting].map(stopDaemon))));
  // The owner lives while this test holds its stdin, so a run killed
  // during this test leaves no owner to keep the reaper waiting.  On its
  // own process group, as a test run is, whose every process a Ctrl-C or a
  // cancelled CI job ends at once; Windows has no process groups.
  const groups = process.platform !== "win32";
  const owner = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { reaped } from ${src("reaper.ts")};
       import { startDaemon } from ${src("daemon.ts")};
       reaped(${JSON.stringify(folder)});
       const started = await startDaemon(${JSON.stringify(ready)});
       if (started._tag !== "ready") throw new Error(JSON.stringify(started));
       void startDaemon(${JSON.stringify(starting)});
       process.stdout.write("tied\\n");
       process.stdin.resume();`,
    ],
    { stdio: ["pipe", "pipe", "inherit"], detached: groups },
  );
  await once(owner.stdout!, "data");
  if (groups) process.kill(-owner.pid!, "SIGKILL");
  else owner.kill("SIGKILL");
  const said = (await reaperSays(folder)) as { stopped: ReadonlyArray<object> };
  expect(said.stopped).toHaveLength(2);
  expect(said.stopped).toEqual(
    expect.arrayContaining([ready, starting].map((data) => ({ data, stopped: "stopped" }))),
  );
  // Asked to stop, so each drained; a killed daemon says neither.
  for (const data of [ready, starting])
    expect(events(data).slice(-2)).toEqual(["stopping", "stopped"]);
});

// Bug: a start under way in another process the owner started, such as a
// test's stand-in for the app, took its folder after the reaper had looked,
// and its daemon ran on after the run.
it("stops a dev daemon that takes its folder in a reaped folder after the process that tied it is gone", async () => {
  const folder = tempFolder("reaped-late");
  const late = path.join(folder, "late", "data");
  onTestFinished(async () => void (await stopDaemon(late)));
  // The owner, and a process of its own that starts the daemon only once
  // the owner is gone, which the pipe from it closing says.
  const groups = process.platform !== "win32";
  const owner = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `import { spawn } from "node:child_process";
       import { reaped } from ${src("reaper.ts")};
       reaped(${JSON.stringify(folder)});
       spawn(process.execPath, ["--input-type=module", "-e", ${JSON.stringify(
         `import { startDaemon } from ${src("daemon.ts")};
          process.stdin.once("close", () => void startDaemon(${JSON.stringify(late)}));
          process.stdin.resume();`,
       )}], { stdio: ["pipe", "ignore", "inherit"], detached: true }).unref();
       process.stdout.write("tied\\n");
       process.stdin.resume();`,
    ],
    { stdio: ["pipe", "pipe", "inherit"], detached: groups },
  );
  await once(owner.stdout!, "data");
  if (groups) process.kill(-owner.pid!, "SIGKILL");
  else owner.kill("SIGKILL");
  expect(await reaperSays(folder)).toEqual({
    event: "reaped",
    stopped: [{ data: late, stopped: "stopped" }],
  });
  expect(events(late).slice(-2)).toEqual(["stopping", "stopped"]);
});

it("says a data folder whose lock can't be read in its log, and stops nothing there", async () => {
  const folder = tempFolder("reaped-unreadable");
  // A folder where the lock file should be: opening it fails, and not as a busy lock.
  const data = path.join(folder, "scenario", "data");
  fs.mkdirSync(path.join(data, "lock.db"), { recursive: true });
  const reaper = spawn(
    process.execPath,
    [path.join(import.meta.dirname, "../src/reap.ts"), folder],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  onTestFinished(() => void reaper.kill());
  // Its owner is gone once its stdin closes.
  reaper.stdin.end();
  expect(await reaperSays(folder)).toEqual({ event: "reaped", stopped: [], unreadable: [data] });
});
