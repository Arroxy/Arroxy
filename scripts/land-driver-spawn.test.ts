// The driver's start, run for real: a process starts a driver and exits, and
// the driver, a process of its own, runs next's copy of the land scripts and
// outlives it.  A temporary clone whose `forgejo` is a local bare repository
// stands in for the real one; its next holds this checkout's scripts.

import { describe, expect, it } from "vitest";
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  watch,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { git } from "./git.ts";

const repo = join(import.meta.dirname, "..");

describe("the driver's start", () => {
  it("starts one driver, which starts no other, outlives the process that started it, runs next's copy, and inherits neither LAND_FROM_NEXT nor LAND_UNTIL from it", async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), "land-spawn-")));
    try {
      const remote = join(root, "forgejo.git");
      const main = join(root, "main");
      git(["init", "-q", "--bare", "-b", "next", remote]);
      git(["init", "-q", "-b", "next", main]);
      cpSync(join(repo, "scripts"), join(main, "scripts"), { recursive: true });
      cpSync(join(repo, "package.json"), join(main, "package.json"));
      // So next's unpacked copy, in the clone's git folder, resolves its imports.
      symlinkSync(join(repo, "node_modules"), join(main, "node_modules"), "junction");
      git(["add", "scripts", "package.json"], main);
      git(
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          "-c",
          "commit.gpgsign=false",
          "commit",
          "-qm",
          "next",
        ],
        main,
      );
      git(["remote", "add", "forgejo", remote], main);
      git(["push", "-q", "forgejo", "next"], main);
      git(["fetch", "-q", "forgejo"], main);
      const next = git(["rev-parse", "HEAD"], main).trim();

      // The parent starts the driver and exits; its own marks must not reach it.
      const parent = spawnSync(
        process.execPath,
        [
          "--input-type=module",
          "-e",
          `const m = await import(${JSON.stringify(join(main, "scripts", "land.ts"))}); console.log(process.pid, m.startDriver(${JSON.stringify(main)}));`,
        ],
        {
          cwd: main,
          encoding: "utf8",
          env: { ...process.env, LAND_FROM_NEXT: "leaked", LAND_UNTIL: "1" },
        },
      );
      expect(parent.status, parent.stderr).toBe(0);
      const [parentPid, log = ""] = parent.stdout.trim().split(" ");

      // The driver is no child of this process, so its end shows only in its
      // log: wait on the change events of the log's folder.
      await new Promise<void>((done) => {
        const ended = () => {
          if (/^driver \d+ ends with 0, parent \d+$/m.test(readFileSync(log, "utf8"))) {
            watcher.close();
            done();
          }
        };
        const watcher = watch(dirname(log), ended);
        ended();
      });

      const text = readFileSync(log, "utf8");
      // One start makes one driver: the driver starts no driver of its own.
      expect(text.match(/^starter \d+$/gm)).toHaveLength(1);
      expect(text.match(/^driver \d+ starts /gm)).toHaveLength(1);
      const starter = /^starter (\d+)$/m.exec(text)?.[1];
      const start = /^driver (\d+) starts from (.+) \(next (\S+), until (\S+)\), parent \d+$/m.exec(
        text,
      );
      const end = /^driver (\d+) ends with 0, parent (\d+)$/m.exec(text);
      expect(start?.[2]).toBe(
        join(main, ".git", "land-queue", `next-${next.slice(0, 12)}`, "scripts", "land.ts"),
      );
      expect([start?.[3], start?.[4]]).toEqual([next, "none"]);
      // Its parent at its end is neither the process that started it nor the starter, both gone.
      expect(end?.[1]).toBe(start?.[1]);
      expect([parentPid, starter]).not.toContain(end?.[2]);
      expect(existsSync(join(main, ".git", "land-queue"))).toBe(true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
