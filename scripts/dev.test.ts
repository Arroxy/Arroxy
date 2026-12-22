// `pnpm dev` as an agent runs it: started from the command the CLI's
// no-core message gives, reached by the CLI, and stopped so it drains.  Each
// test's data folder is its own.

import { type SpawnOptions, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterAll, expect, it } from "vitest";
import { reaped } from "../packages/dev/src/reaper.ts";
import { runScenario, stopScenario } from "../packages/dev/src/scenarios.ts";
import { lockHeld } from "../packages/os/src/lock.ts";

const root = path.join(import.meta.dirname, "..");
// This environment without ARROXY_DATA, which the dev command and the CLI
// must not need, nor a dev tools cache.
const { ARROXY_DATA: _, ARROXY_DEV_TOOLS: __, ...bare } = process.env;
const devArgs = (data: string, args: ReadonlyArray<string>) => [
  path.join(root, "scripts/dev.ts"),
  ...args,
  "--data",
  data,
];
const devIn = (env: NodeJS.ProcessEnv, data: string, ...args: ReadonlyArray<string>) =>
  spawnSync(process.execPath, devArgs(data, args), { env, encoding: "utf8" });
const dev = (data: string, ...args: ReadonlyArray<string>) => devIn(bare, data, ...args);
const arroxy = (data: string, ...args: ReadonlyArray<string>) =>
  spawnSync(process.execPath, [path.join(root, "packages/cli/src/main.ts"), ...args], {
    env: { ...bare, ARROXY_DATA: data },
    encoding: "utf8",
  });
const arroxyArgs = (args: ReadonlyArray<string>) => [
  path.join(root, "packages/cli/src/main.ts"),
  ...args,
];
/** A node process run beside others: its exit status and output, as `spawnSync` gives them. */
const later = (args: ReadonlyArray<string>, env: Record<string, string> = {}) =>
  new Promise<{ status: number | null; stdout: string; stderr: string }>((resolve) => {
    const child = spawn(process.execPath, args, {
      env: { ...bare, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (b: Buffer) => (stdout += b.toString("utf8")));
    child.stderr.on("data", (b: Buffer) => (stderr += b.toString("utf8")));
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });

// The file's folder, whose dev daemons end with this process however it
// ends: a run killed before `afterAll` leaves none running.
const run = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-dev-"));
reaped(run);
const temps: Array<string> = [];
const temp = () => {
  const dir = fs.mkdtempSync(path.join(run, "test-"));
  temps.push(dir);
  return dir;
};
afterAll(() => {
  for (const dir of temps) {
    for (const data of [path.join(dir, "data"), path.join(dir, "seed")])
      if (lockHeld(data) === true) dev(data, "stop");
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.rmSync(run, { recursive: true, force: true });
});

it("starts the core the CLI's no-core message names, only once, and stops it so it drains, saying when none runs", async ({
  signal,
}) => {
  const dir = temp();
  const data = path.join(dir, "data");
  const none = arroxy(data, "daemon", "status");
  expect(none.status).toBe(4);
  const hint = /dev daemon: (node .+)$/m.exec(none.stderr)?.[1];
  expect(hint, none.stderr).toBeDefined();
  // Pasted as printed, in another folder and a shell without ARROXY_DATA:
  // on Windows PowerShell, the shell it is written for (cmd reads its `'` as
  // a letter, so a quoted path with a space falls apart).  Its output goes to
  // a file, not a pipe: on Windows the daemon it starts keeps the shell's
  // pipes open while it runs.  Awaited, not run sync, so the file's time
  // limit stops a hang.
  const said = path.join(dir, "start.log");
  const out = fs.openSync(said, "w");
  const options: SpawnOptions = {
    cwd: os.tmpdir(),
    env: bare,
    stdio: ["ignore", out, out],
    windowsHide: true,
    signal,
  };
  const shell =
    process.platform === "win32"
      ? spawn("powershell.exe", ["-NoProfile", "-Command", hint ?? ""], options)
      : spawn(hint ?? "", { ...options, shell: true });
  fs.closeSync(out);
  const [code] = await once(shell, "exit");
  expect(code, fs.readFileSync(said, "utf8")).toBe(0);
  // Neither changes the core, so they go together: a spawn costs about a
  // second on a Windows runner.
  const [status, again] = await Promise.all([
    later(arroxyArgs(["--json", "daemon", "status"]), { ARROXY_DATA: data }),
    later(devArgs(data, ["start"])),
  ]);
  expect(status.status).toBe(0);
  const { value } = JSON.parse(status.stdout) as {
    value: { state: { code: string }; daemon: { pid: number } };
  };
  expect(value.state.code).toBe("ready");

  expect(again.status).toBe(0);
  expect(again.stdout).toContain(`already running: pid ${value.daemon.pid}`);

  expect(dev(data, "stop").status).toBe(0);
  expect(lockHeld(data)).toBe(false);
  // Drained, as on Quit, rather than killed.
  expect(fs.readFileSync(path.join(dir, "daemon.log"), "utf8")).toContain('{"event":"stopped",');
  const twice = dev(data, "stop");
  expect(twice.status).toBe(0);
  expect(twice.stdout).toContain("No dev daemon is running");
});

it("keeps every folder left Automatic under the dev folder's own home", () => {
  const dir = temp();
  const data = path.join(dir, "data");
  expect(dev(data, "start").status).toBe(0);
  // Only the places: the whole schema passes what one pipe read holds.
  const got = arroxy(
    data,
    "--json",
    "call",
    "find",
    '{"of":{"_tag":"schema"},"fields":["places"]}',
  );
  const { value } = JSON.parse(got.stdout) as {
    value: {
      projected: ReadonlyArray<{
        fields: { places: ReadonlyArray<{ place: string; path: string }> };
      }>;
    };
  };
  const { places } = value.projected[0]!.fields;
  // Each ships a place, which the daemon finds under its home.
  expect(places).not.toEqual([]);
  for (const { path: at } of places)
    expect(at.startsWith(path.join(dir, "home") + path.sep)).toBe(true);
  expect(dev(data, "stop").status).toBe(0);
});

it("starts the daemon on the tools cache ARROXY_DEV_TOOLS names, a broken one stopping the start with its folder named", () => {
  const dir = temp();
  const data = path.join(dir, "data");
  const cache = path.join(dir, "no-tools");
  fs.mkdirSync(cache);
  const started = devIn({ ...bare, ARROXY_DEV_TOOLS: cache }, data, "start");
  expect(started.status).toBe(1);
  expect(started.stderr).toContain("The dev daemon didn't start");
  expect(started.stderr).toContain(cache);
  expect(lockHeld(data)).toBe(false);
});

it("refuses to seed from or into a folder a running core holds, leaving the data folder unmade", () => {
  const dir = temp();
  const seed = path.join(dir, "seed");
  const data = path.join(dir, "data");
  const outside = path.join(dir, "outside");
  fs.mkdirSync(outside);

  expect(dev(seed, "start").status).toBe(0);
  const onRunning = dev(seed, "start", "--seed", outside);
  expect(onRunning.status).toBe(1);
  expect(onRunning.stderr).toContain(`Not seeded: a dev daemon is running on ${seed}`);
  const inUse = dev(data, "start", "--seed", seed);
  expect(inUse.status).toBe(1);
  expect(inUse.stderr).toContain(`a core is running on ${seed}`);
  expect(fs.existsSync(data)).toBe(false);
  expect(dev(seed, "stop").status).toBe(0);
});

it("refuses to seed into a data folder whose lock can't be read, saying so, and writes nothing in it", () => {
  const dir = temp();
  const seed = path.join(dir, "seed");
  const data = path.join(dir, "data");
  fs.mkdirSync(seed);
  // A folder where the lock file should be: opening it fails, and not as a busy lock.
  fs.mkdirSync(path.join(data, "lock.db"), { recursive: true });

  const said = dev(data, "start", "--seed", seed);
  expect(said.status).toBe(1);
  expect(said.stderr).toContain(`Not seeded: the lock of ${data} can't be read`);
  expect(fs.readdirSync(data)).toEqual(["lock.db"]);
});

it("seeds an empty data folder with a copy, links followed, never one inside the seed or one that holds data", () => {
  const dir = temp();
  const data = path.join(dir, "data");
  const outside = path.join(dir, "outside");
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, "note.txt"), "original");
  const seed = path.join(dir, "seed");
  fs.mkdirSync(seed);
  // A folder link: a junction on Windows, which any user may make; the type
  // means nothing elsewhere.
  fs.symlinkSync(outside, path.join(seed, "linked"), "junction");

  const within = dev(path.join(seed, "data"), "start", "--seed", seed);
  expect(within.status).toBe(1);
  expect(within.stderr).toContain("so the copy would copy itself");

  expect(dev(data, "start", "--seed", seed).status).toBe(0);
  expect(fs.lstatSync(path.join(data, "linked")).isSymbolicLink()).toBe(false);
  expect(fs.readFileSync(path.join(data, "linked", "note.txt"), "utf8")).toBe("original");
  fs.writeFileSync(path.join(data, "linked", "note.txt"), "changed in the copy");
  expect(fs.readFileSync(path.join(outside, "note.txt"), "utf8")).toBe("original");
  expect(dev(data, "stop").status).toBe(0);

  const full = dev(data, "start", "--seed", seed);
  expect(full.status).toBe(1);
  expect(full.stderr).toContain(`${data} already holds data`);
});

// A frozen process takes the connection and never answers, as a hung
// daemon does; Windows has no way to freeze one from outside.
it.skipIf(process.platform === "win32")(
  "force-stops a dev daemon that doesn't answer, once it is asked to stop",
  () => {
    const data = path.join(temp(), "data");
    expect(dev(data, "start").status).toBe(0);
    const pid = (
      JSON.parse(fs.readFileSync(path.join(data, "discovery.json"), "utf8")) as { pid: number }
    ).pid;
    process.kill(pid, "SIGSTOP");
    try {
      // Read as hung after 2 s, not the shipped 10 s, which the client's
      // in-process test keeps.
      const stopped = devIn({ ...bare, ARROXY_TEST_HANDSHAKE_SECONDS: "2" }, data, "stop");
      expect(stopped.status).toBe(0);
      expect(stopped.stdout).toContain("Stopped");
      expect(lockHeld(data)).toBe(false);
    } finally {
      // A failed stop must not leave the frozen daemon this test started;
      // once its lock is free its PID may be another process's.
      if (lockHeld(data) !== false)
        try {
          process.kill(pid, "SIGKILL");
        } catch {}
    }
  },
);

it("refuses an unknown scenario, naming the known ones, and a seed, data folder or daemon flags beside one; the app on a scenario asks which, naming one", () => {
  const run = (...args: ReadonlyArray<string>) =>
    spawnSync(process.execPath, [path.join(root, "scripts/dev.ts"), ...args], {
      env: bare,
      encoding: "utf8",
    });
  const unknown = run("start", "--scenario", "nothing-like-it");
  expect(unknown.status).toBe(64);
  expect(unknown.stderr).toMatch(/nothing-like-it.*item-question/);
  expect(unknown.stderr).toContain("Full help: pnpm dev --help");
  const app = run("app", "--scenario", "nothing-like-it");
  expect(app.status).toBe(64);
  expect(app.stderr).toMatch(/nothing-like-it.*item-question/);
  expect(app.stderr).toContain("Full help: pnpm dev app --help");
  const which = run("app");
  expect(which.status).toBe(64);
  expect(which.stderr).toContain(
    "Which scenario? For example: pnpm dev app --scenario item-question",
  );
  for (const [extra, named] of [
    [["--seed", temp()], "--seed"],
    [["--data", temp()], "--data"],
    [["--", "--tools", temp()], "-- --tools"],
  ] as const) {
    const refused = run("start", "--scenario", "item-question", ...extra);
    expect(refused.status).toBe(64);
    expect(refused.stderr).toContain(named);
    expect(refused.stderr).toContain("Full help: pnpm dev --help");
  }
});

// `pnpm dev site` on the scenario whose data folder is `data`: its flags
// before the lever, since every word from the lever on is the lever's.
const siteArgs = (data: string, args: ReadonlyArray<string>) => [
  path.join(root, "scripts/dev.ts"),
  "site",
  "--data",
  data,
  ...args,
];
const site = (data: string, ...args: ReadonlyArray<string>) =>
  spawnSync(process.execPath, siteArgs(data, args), { env: bare, encoding: "utf8" });
it("pnpm dev site pulls a lever of a scenario's running fixture site, its arguments unread, a sign-in reaching the core; other folders and a stopped scenario have none", async () => {
  const at = path.join(temp(), "scenario");
  const data = path.join(at, "data");
  try {
    const wall = await runScenario("sign-in-wall", at);
    if (wall._tag !== "reached") throw new Error(JSON.stringify(wall));
    const signedIn = site(data, "sign-in", "alice");
    expect(signedIn.status).toBe(0);
    expect(signedIn.stdout).toContain("Signed in as alice");
    // The three that don't wait on one another go together: a spawn costs
    // about a second on a Windows runner.
    const [waited, negative, mine] = await Promise.all([
      later(arroxyArgs(["task", "wait", String(wall.refs[0]!["id"])]), { ARROXY_DATA: data }),
      later(siteArgs(data, ["stall", "members", "-1"])),
      later(siteArgs(path.join(at, "mine"), ["requests"])),
    ]);
    expect(waited.stdout).toContain("1 done");
    // A lever's own words reach it, even one that reads as a flag.
    expect(negative.status).toBe(64);
    expect(negative.stderr).toContain("a whole number");
    expect(negative.stderr).toContain("Full help: pnpm dev site --help");
    // Only a scenario's own data folder has its site beside it.
    expect(mine.status).toBe(1);
  } finally {
    await stopScenario(at);
  }
  const gone = site(data, "requests");
  expect(gone.status).toBe(1);
  expect(gone.stderr).toContain(`No scenario's fixture site runs beside ${data}`);
});

it("a seed that can't be copied whole leaves no half copy behind", () => {
  const dir = temp();
  const seed = path.join(dir, "seed");
  fs.mkdirSync(path.join(seed, "inner"), { recursive: true });
  fs.writeFileSync(path.join(seed, "a.txt"), "copied before the loop");
  // A folder link back to the seed itself: following it never ends.
  fs.symlinkSync(seed, path.join(seed, "inner", "loop"), "junction");
  const data = path.join(dir, "data");
  const half = dev(data, "start", "--seed", seed);
  expect(half.status).toBe(1);
  expect(half.stderr).toContain("links back to a folder that holds it");
  expect(fs.existsSync(data)).toBe(false);
});
