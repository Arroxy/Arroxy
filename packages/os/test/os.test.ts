// What clients share about this machine (ARCHITECTURE.md, Daemon): what
// Force stop reads from the OS to tell its daemon from a stranger, and
// where the data folder is.  The lock is tested through Force stop
// (client) and a second daemon's start (blackbox).

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "vitest";
import { withDevTools } from "../src/devTools.ts";
import { daemonEnvironment } from "../src/environment.ts";
import { canReplaceFile } from "../src/installKind.ts";
import { sameImage, startsOf } from "../src/processes.ts";

describe("a PID's start", () => {
  // Bug: Windows' reading came through PowerShell in the console's code
  // page, which turns a letter it lacks into `?`, and macOS's through `ps`
  // in the C locale, which escapes each byte beyond ASCII, so a tool under
  // a folder named in another script was never vouched for, and a crash's
  // leftovers were never killed.
  it("reads the program of a process that runs from a folder named in other scripts", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "Тест 测试 "));
    const program = path.join(dir, path.basename(process.execPath));
    try {
      fs.linkSync(process.execPath, program);
    } catch {
      fs.copyFileSync(process.execPath, program);
    }
    let child: ChildProcess | undefined;
    let exited: Promise<unknown> = Promise.resolve();
    try {
      // A Node that loads its library from beside itself, as Homebrew's
      // does, can't run moved, so there would be no process to read: say so
      // first.
      const tried = spawnSync(program, ["-e", "0"], { encoding: "utf8", timeout: 10_000 });
      expect(
        tried.status,
        `${process.execPath} doesn't run moved to ${dir} (${tried.error?.message ?? tried.signal ?? `exit ${tried.status}`}: ${tried.stderr?.split("\n")[0] ?? ""}); run this test on a self-contained Node, such as nodejs.org's`,
      ).toBe(0);
      child = spawn(program, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore" });
      // Awaited from the spawn on, so a program that quits early fails the
      // test instead of leaving it waiting.
      exited = once(child, "exit").catch(() => {});
      await once(child, "spawn");
      expect((await startsOf([child.pid!])).get(child.pid!)?.image).toBe(
        fs.realpathSync.native(program),
      );
    } finally {
      child?.kill();
      await exited;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

// Hand-written paths, modeled on an AppImage runtime's mount names (`/tmp/.mount_` + the file's name + random characters).
describe("a program's image", () => {
  it.each([
    [
      "one AppImage across two runs",
      "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
      "/tmp/.mount_ArroxyZz99Yy/arroxy-app",
      true,
    ],
    [
      "another binary in an AppImage's mount",
      "/tmp/.mount_ArroxyAb12Cd/arroxy-app",
      "/tmp/.mount_ArroxyZz99Yy/node",
      false,
    ],
    ["a binary outside a mount", "/tmp/.mount_ArroxyAb12Cd/arroxy-app", "/opt/arroxy-app", false],
  ])("compares %s", (_, a, b, same) => {
    expect(sameImage(a, b)).toBe(same);
  });
});

// The core finds a tool WinGet installed in its Links folders, which
// Windows names by LOCALAPPDATA and ProgramFiles, wherever it redirects
// them; yt-dlp finds a browser's profiles by APPDATA and LOCALAPPDATA
// (cookies.py).  A dev or test daemon's home keeps it off the person's
// own (CONTRIBUTING.md, Traps).
it("starts a daemon with where Windows keeps programs and the user's folders, its own home's when that isn't the account's in any case, and no variable of its caller's beyond those it keeps", () => {
  vi.stubEnv("APPDATA", "D:\\Profiles\\Jo\\Roaming");
  vi.stubEnv("LOCALAPPDATA", "D:\\Profiles\\Jo\\Local");
  vi.stubEnv("ProgramFiles", "D:\\Programs");
  vi.stubEnv("ARROXY_SECRET", "caller's own");
  try {
    const account = os.homedir();
    const own = daemonEnvironment(account, "win32");
    expect(own).toMatchObject({
      APPDATA: "D:\\Profiles\\Jo\\Roaming",
      LOCALAPPDATA: "D:\\Profiles\\Jo\\Local",
      ProgramFiles: "D:\\Programs",
      USERPROFILE: account,
    });
    expect(own).not.toHaveProperty("ARROXY_SECRET");
    // Windows reads a path whatever its case.
    expect(daemonEnvironment(account.toUpperCase(), "win32")).toMatchObject({
      APPDATA: "D:\\Profiles\\Jo\\Roaming",
    });
    expect(daemonEnvironment("C:\\checkout\\.dev\\home", "win32")).toMatchObject({
      APPDATA: "C:\\checkout\\.dev\\home\\AppData\\Roaming",
      LOCALAPPDATA: "C:\\checkout\\.dev\\home\\AppData\\Local",
      ProgramFiles: "D:\\Programs",
      USERPROFILE: "C:\\checkout\\.dev\\home",
    });
    // Elsewhere HOME alone names them.
    const posix = daemonEnvironment("/home/jo", "linux");
    expect(posix).toMatchObject({ HOME: "/home/jo" });
    expect(posix).not.toHaveProperty("APPDATA");
    expect(posix).not.toHaveProperty("LOCALAPPDATA");
  } finally {
    vi.unstubAllEnvs();
  }
});

describe("a run from a checkout", () => {
  const cwd = path.join(os.tmpdir(), "checkout");
  it.each([
    [
      "the cache ARROXY_DEV_TOOLS names, from where it runs",
      "cache",
      [],
      ["--tools", path.join(cwd, "cache")],
    ],
    ["no tools list while it is unset", undefined, [], []],
    ["no tools list while it is empty", "", [], []],
    ["the tools list its own flags name", "cache", ["--tools", "/own"], ["--tools", "/own"]],
  ] as const)("gets %s", (_, cache, flags, want) => {
    const env = cache === undefined ? {} : { ARROXY_DEV_TOOLS: cache };
    expect(withDevTools(flags, env, cwd)).toEqual(want);
  });
});

describe("whether a file can be replaced where it lies", () => {
  it("is its folder's write access: yes in the user's own, no in one that isn't there", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-replace-"));
    try {
      expect(canReplaceFile(path.join(dir, "Arroxy.AppImage"))).toBe(true);
      expect(canReplaceFile(path.join(dir, "gone", "Arroxy.AppImage"))).toBe(false);
    } finally {
      fs.rmSync(dir, { recursive: true });
    }
  });
});
