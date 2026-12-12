// The suite's own harness: no daemon a test started outlives its run, and
// what a run killed outright leaves, the next run cleans up (daemon.ts).

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import { createRequire } from "node:module";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { alive, startDaemon, sweepLeftovers, tempFolder } from "./daemon.ts";

// The sweep skips a folder whose owner PID runs, and the OS may give an
// ended process's PID to any process started after it (Windows does within
// milliseconds): a running process here stands for that process, and the
// sweep is told which PID was the killed run's.
it("a daemon a killed run left behind is stopped, and its folders removed, by the next run, unless it can't be stopped", async () => {
  const tmp = tempFolder("sweep");
  const taker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1e6)"], { stdio: "ignore" });
  try {
    const gone = taker.pid!;
    expect(alive(gone)).toBe(true);
    const data = path.join(tmp, `arroxy-bb-${gone}-data-left`);
    const left = startDaemon(data);
    await left.next("ready");
    const out = path.join(tmp, `arroxy-bb-${gone}-out-left`);
    const ours = path.join(tmp, `arroxy-bb-${process.pid}-data-mine`);
    // A lock force stop can't read: whatever holds it isn't known to be stopped.
    const unknown = path.join(tmp, `arroxy-bb-${gone}-data-unknown`);
    for (const d of [out, ours, unknown]) fs.mkdirSync(d);
    fs.writeFileSync(path.join(unknown, "lock.db"), "not a database");

    const swept = await sweepLeftovers(tmp, (pid) => pid !== gone && alive(pid));
    expect([...swept].sort()).toEqual([data, out].sort());
    expect(await left.exited).not.toBe(0);
    expect(fs.readdirSync(tmp).sort()).toEqual(
      [path.basename(ours), path.basename(unknown)].sort(),
    );
  } finally {
    taker.kill();
  }
});

// Bug: a test that failed before it stopped its daemon left the daemon
// running after the run, its data folder deleted under it.
it("a test that fails before it stops its daemon leaves none running once its run ends", async () => {
  const pidFile = path.join(tempFolder("pid"), "pid");
  const run = spawn(
    process.execPath,
    [
      // Vitest's own command, wherever pnpm put the package.
      path.join(
        path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
        "vitest.mjs",
      ),
      "run",
      "--config",
      path.join(import.meta.dirname, "fixtures/vitest.config.ts"),
    ],
    {
      stdio: "ignore",
      env: { ...process.env, ARROXY_PID_FILE: pidFile, ARROXY_REPORTS: tempFolder("reports") },
    },
  );
  const code = await new Promise<number | null>((r) => run.on("close", r));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  const left = alive(pid);
  // Never leave it behind, whatever this test finds.
  if (left) process.kill(pid, "SIGKILL");
  expect(code).toBe(1);
  expect(left).toBe(false);
});

// What a red CI job keeps of a failed test (scripts/ci-evidence.ts): the
// daemon's own record, which no one else writes down.
it("a failed test keeps what each daemon it started said, on standard output and error, where CI's evidence takes it", async () => {
  const pidFile = path.join(tempFolder("pid"), "pid");
  const reports = tempFolder("reports");
  const run = spawn(
    process.execPath,
    [
      path.join(
        path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
        "vitest.mjs",
      ),
      "run",
      "--config",
      path.join(import.meta.dirname, "fixtures/vitest.config.ts"),
    ],
    {
      stdio: "ignore",
      env: { ...process.env, ARROXY_PID_FILE: pidFile, ARROXY_REPORTS: reports },
    },
  );
  await new Promise<number | null>((r) => run.on("close", r));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  if (alive(pid)) process.kill(pid, "SIGKILL");

  const on = process.env["ARROXY_BLACKBOX_RUNTIME"] === undefined ? "node" : "electron";
  const kept = (file: string) => path.join(reports, "logs", `blackbox-${on}-${file}-1`);
  expect(fs.readFileSync(path.join(kept("failing.case"), "stdout.log"), "utf8")).toContain(
    '"event":"ready"',
  );
  expect(fs.existsSync(path.join(kept("failing.case"), "stderr.log"))).toBe(true);
  // A file whose hook failed, so that no test ran, keeps its daemon's record too.
  expect(fs.readFileSync(path.join(kept("unready.case"), "stdout.log"), "utf8")).toContain(
    '"event":"ready"',
  );
});

// A hook that never ends is cut off and the hooks after it are skipped, so
// what a daemon said must already be on disk by then.  A file that passed has
// no use for it.
it("a file whose afterAll hangs keeps what its daemon said, written as it ran, and one that passes keeps nothing", async () => {
  const pidFile = path.join(tempFolder("pid"), "pid");
  const reports = tempFolder("reports");
  const run = spawn(
    process.execPath,
    [
      path.join(
        path.dirname(createRequire(import.meta.url).resolve("vitest/package.json")),
        "vitest.mjs",
      ),
      "run",
      "--config",
      path.join(import.meta.dirname, "fixtures/vitest.hung.config.ts"),
    ],
    {
      stdio: "ignore",
      env: { ...process.env, ARROXY_PID_FILE: pidFile, ARROXY_REPORTS: reports },
    },
  );
  const code = await new Promise<number | null>((r) => run.on("close", r));
  const pid = Number(fs.readFileSync(pidFile, "utf8"));
  if (alive(pid)) process.kill(pid, "SIGKILL");

  // The run is red: the hook that hung was cut off.
  expect(code).toBe(1);
  const on = process.env["ARROXY_BLACKBOX_RUNTIME"] === undefined ? "node" : "electron";
  const kept = (file: string) => path.join(reports, "logs", `blackbox-${on}-${file}-1`);
  expect(fs.readFileSync(path.join(kept("hung.case"), "stdout.log"), "utf8")).toContain(
    '"event":"ready"',
  );
  expect(fs.existsSync(kept("passes.case"))).toBe(false);
});
