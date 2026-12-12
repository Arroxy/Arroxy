import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber } from "effect";
import { TestClock } from "effect/testing";
import type { ToolRef } from "@arroxy/engine/values";
import { makeFiles } from "../src/files.ts";
import { makeFoundTools, toolFolders, versionIn } from "../src/found-tools.ts";
import type { ManagerPlace } from "../src/install-commands.ts";
import type { OwnTools } from "../src/tools.ts";

const exe = (name: string) => (process.platform === "win32" ? `${name}.exe` : name);

// A folder of its own for each test, removed after it.
const tmp = Effect.acquireRelease(
  Effect.sync(() => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-found-")))),
  (d) => Effect.promise(() => fs.promises.rm(d, { recursive: true, force: true, maxRetries: 5 })),
);
// A runnable file, as a package manager leaves one.
const tool = (dir: string, name: string, body = "#!/bin/sh\n") => {
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, exe(name));
  fs.writeFileSync(file, body, { mode: 0o755 });
  return file;
};

// Looks in `dirs` alone, counting each file's version run; what each
// tool prints is hand-written, modeled on yt-dlp's, gallery-dl's and
// FFmpeg's own `--version` / `-version`.
const finder = (
  dirs: ReadonlyArray<string>,
  o: {
    readonly own?: OwnTools;
    readonly toolsFolder?: string;
    readonly runs?: boolean;
    // Where package managers may be.
    readonly managers?: ReadonlyArray<ManagerPlace> | "sandboxed";
    // The tools Arroxy can't set up, every one unless given.
    readonly stuck?: ReadonlySet<string>;
    // Every run prints nothing, or doesn't answer.
    readonly prints?: "nothing" | "no answer";
  } = {},
) => {
  const runs: Array<string> = [];
  let told = 0;
  const found = makeFoundTools({
    files: makeFiles(),
    platform: process.platform,
    folders: Effect.succeed(dirs.map((dir) => ({ dir, runs: o.runs ?? true }))),
    ...(o.toolsFolder === undefined ? {} : { toolsFolder: o.toolsFolder }),
    own: () => o.own ?? {},
    ...(o.managers === undefined ? {} : { managers: Effect.succeed(o.managers) }),
    stuck: (t) => o.stuck?.has(t) ?? true,
    run: (ref: ToolRef) =>
      Effect.sync(() => {
        runs.push(ref.files[ref.tool]!);
        if (o.prints !== undefined) return o.prints === "nothing" ? "" : undefined;
        return ref.tool === "ffmpeg"
          ? "ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers"
          : ref.tool === "yt-dlp"
            ? "2025.10.22"
            : "1.30.2";
      }),
    onChange: Effect.sync(() => {
      told++;
      for (const w of waiting.splice(0)) w();
    }),
  });
  // Waits for the next change the finder tells.
  const waiting: Array<() => void> = [];
  const changed = Effect.callback<void>((resume) => {
    waiting.push(() => resume(Effect.void));
  });
  return { found, runs, told: () => told, changed };
};

it("looks for a tool on the PATH first, then in Homebrew's, MacPorts', Nix's and WinGet's folders and ~/.local/bin, nowhere in a sandbox, a Flatpak or a Snap, and on macOS runs only a package manager's files", () => {
  const mac = toolFolders(
    { PATH: '/usr/bin:relative/bin::/opt/homebrew/bin/:"/quoted/bin"' },
    "darwin",
    "/Users/jo",
  );
  expect(mac.slice(0, 3)).toEqual([
    { dir: "/usr/bin", runs: false },
    { dir: "/opt/homebrew/bin/", runs: true },
    { dir: "/quoted/bin", runs: false },
  ]);
  expect(mac).toContainEqual({ dir: "/usr/local/bin", runs: true });
  expect(mac).toContainEqual({ dir: "/opt/local/bin", runs: true });
  expect(mac).toContainEqual({ dir: "/Users/jo/.nix-profile/bin", runs: true });
  // An unzipped file someone put on the PATH would show Gatekeeper's dialog.
  expect(mac.at(-1)).toEqual({ dir: "/Users/jo/.local/bin", runs: false });
  expect(mac.filter((f) => f.dir.startsWith("/opt/homebrew/bin"))).toHaveLength(1);
  expect(toolFolders({ PATH: "/usr/bin" }, "linux", "/home/jo")).toContainEqual({
    dir: "/home/linuxbrew/.linuxbrew/bin",
    runs: true,
  });
  expect(toolFolders({ PATH: "/usr/bin" }, "linux", "/home/jo")[0]).toEqual({
    dir: "/usr/bin",
    runs: true,
  });
  const windows = toolFolders(
    {
      Path: 'C:\\Windows\\system32;"C:\\Program Files\\Python\\Scripts"',
      LOCALAPPDATA: "D:\\Profiles\\Jo\\Local",
      ProgramFiles: "D:\\Programs",
    },
    "win32",
    "C:\\Users\\Jo",
  ).map((f) => f.dir);
  expect(windows.slice(0, 4)).toEqual([
    "C:\\Windows\\system32",
    "C:\\Program Files\\Python\\Scripts",
    "D:\\Profiles\\Jo\\Local\\Microsoft\\WinGet\\Links",
    "D:\\Programs\\WinGet\\Links",
  ]);
  // Without the variables that name them, no WinGet folder is guessed.
  expect(toolFolders({ Path: "C:\\Windows" }, "win32", "C:\\Users\\Jo").map((f) => f.dir)).toEqual([
    "C:\\Windows",
    "C:\\Users\\Jo\\.local\\bin",
  ]);
  expect(toolFolders({ PATH: "/usr/bin" }, "linux", "/h", { sandboxed: true })).toEqual([]);
  expect(toolFolders({ PATH: "/usr/bin", FLATPAK_ID: "dev.arroxy.Arroxy" }, "linux", "/h")).toEqual(
    [],
  );
  expect(toolFolders({ PATH: "/usr/bin", SNAP: "/snap/arroxy/1" }, "linux", "/h")).toEqual([]);
});

it("reads each tool's version as the tool prints it", () => {
  // Hand-written, modeled on Homebrew's yt-dlp 2026.08.19 and FFmpeg 9.0.2
  // and gallery-dl's own output.
  expect(versionIn("yt-dlp", "2025.10.22\n")).toBe("2025.10.22");
  expect(versionIn("gallery-dl", "\n1.30.2\n")).toBe("1.30.2");
  expect(
    versionIn("ffmpeg", "ffmpeg version 7.1.1 Copyright (c) 2000-2025 the FFmpeg developers\n"),
  ).toBe("7.1.1");
  expect(versionIn("yt-dlp", "Traceback (most recent call last):\n")).toBeUndefined();
});

it.effect(
  "offers each tool found, with its version from one run per file as it is now, and the set file's version, never the file its setting names, even before the next look, Arroxy's own or an FFmpeg without ffprobe, and tells a change only when one happens",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const bin = path.join(dir, "bin");
      const other = path.join(dir, "other");
      const ytdlp = tool(bin, "yt-dlp");
      tool(bin, "ffmpeg"); // no ffprobe beside it
      const own = tool(other, "gallery-dl");
      const arroxys = path.join(dir, "data", "tools");
      tool(arroxys, "yt-dlp");
      const set: { -readonly [T in keyof OwnTools]: OwnTools[T] } = { "gallery-dl": own };
      const { found, runs, told } = finder([bin, other, arroxys], {
        own: set,
        toolsFolder: arroxys,
      });
      yield* found.look;
      expect(found.found()).toEqual([{ tool: "yt-dlp", path: ytdlp, version: "2025.10.22" }]);
      expect(found.ownVersion("gallery-dl")).toBe("1.30.2");
      expect(told()).toBe(1);

      // Nothing changed: no run and nothing told.
      yield* found.look;
      expect(runs).toEqual([ytdlp, own]);
      expect(told()).toBe(1);

      // Set or moved since the last look: the file set is offered no more,
      // and no other file's version shows beside it.
      set["yt-dlp"] = ytdlp;
      set["gallery-dl"] = path.join(other, "elsewhere");
      expect(found.found()).toEqual([]);
      expect(found.ownVersion("gallery-dl")).toBeUndefined();
      delete set["yt-dlp"];
      set["gallery-dl"] = own;

      // An update replaces the file: it runs once more.  FFmpeg with its
      // ffprobe is offered.
      fs.writeFileSync(ytdlp, "#!/bin/sh\n# newer\n", { mode: 0o755 });
      const ffmpeg = path.join(bin, exe("ffmpeg"));
      tool(bin, "ffprobe");
      yield* found.look;
      expect(runs.filter((r) => r === ytdlp)).toHaveLength(2);
      expect(found.found().map((f) => f.path)).toEqual([ytdlp, ffmpeg]);
      expect(told()).toBe(2);

      // Uninstalled: no longer offered.
      fs.rmSync(ytdlp);
      yield* found.look;
      expect(found.found().map((f) => f.tool)).toEqual(["ffmpeg"]);
      expect(told()).toBe(3);
    }).pipe(Effect.scoped),
);

it.effect(
  "offers a file at the path it was found at, once however many folders lead to it, and runs none from a folder it may not run files from",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      // Two folders on the PATH that lead to one, as a package manager's
      // links do (a junction on Windows, which needs no privilege).
      const real = path.join(dir, "Cellar", "yt-dlp", "2025.10.22", "bin");
      tool(real, "yt-dlp");
      const bin = path.join(dir, "bin");
      const local = path.join(dir, "local");
      fs.symlinkSync(real, bin, "junction");
      fs.symlinkSync(real, local, "junction");
      const { found } = finder([bin, local]);
      yield* found.look;
      expect(found.found()).toEqual([
        { tool: "yt-dlp", path: path.join(bin, exe("yt-dlp")), version: "2025.10.22" },
      ]);
      const unrun = finder([bin], { runs: false });
      yield* unrun.found.look;
      expect(unrun.found.found()).toEqual([
        { tool: "yt-dlp", path: path.join(bin, exe("yt-dlp")) },
      ]);
      expect(unrun.runs).toEqual([]);
    }).pipe(Effect.scoped),
);

it.effect(
  "runs a file that prints no version once, and one that didn't answer again at the next look",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const ytdlp = tool(path.join(dir, "bin"), "yt-dlp");
      for (const [prints, times] of [
        ["nothing", 1],
        ["no answer", 2],
      ] as const) {
        const { found, runs } = finder([path.join(dir, "bin")], { prints });
        yield* found.look;
        yield* found.look;
        expect(found.found()).toEqual([{ tool: "yt-dlp", path: ytdlp }]);
        expect(runs).toHaveLength(times);
      }
    }).pipe(Effect.scoped),
);

it.effect(
  "looks at once, again every 5 s, and at once when asked, as after the tool's setting changed",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const bin = path.join(dir, "bin");
      tool(bin, "yt-dlp");
      const { found, changed } = finder([bin]);
      const first = yield* Effect.forkScoped(changed);
      yield* Effect.yieldNow; // waiting before anything can change
      yield* Effect.forkScoped(found.watch);
      yield* Fiber.join(first);
      expect(found.found().map((f) => f.tool)).toEqual(["yt-dlp"]);
      tool(bin, "gallery-dl");
      const second = yield* Effect.forkScoped(changed);
      yield* Effect.yieldNow; // waiting before anything can change
      yield* TestClock.adjust("5 seconds");
      yield* Fiber.join(second);
      expect(found.found().map((f) => f.tool)).toEqual(["yt-dlp", "gallery-dl"]);
      tool(bin, "ffmpeg");
      tool(bin, "ffprobe");
      const third = yield* Effect.forkScoped(changed);
      yield* Effect.yieldNow; // waiting before anything can change
      yield* found.lookSoon;
      yield* Fiber.join(third);
      expect(found.found().map((f) => f.tool)).toEqual(["yt-dlp", "gallery-dl", "ffmpeg"]);
    }).pipe(Effect.scoped),
);

it.effect(
  "names the command that installs each tool neither found nor set while Arroxy's own can't be set up, with the package manager that is there, and why there is none",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const bin = path.join(dir, "bin");
      tool(bin, "yt-dlp");
      const brewBin = path.join(dir, "brew", "bin");
      const brew = path.join(brewBin, exe("brew"));
      const own: { [t: string]: string } = {
        "gallery-dl": path.join(dir, "own", exe("gallery-dl")),
      };
      const stuck = new Set(["yt-dlp", "gallery-dl", "ffmpeg"]);
      const { found, told } = finder([bin], {
        own,
        stuck,
        managers: [
          { manager: "homebrew", file: path.join(dir, "nowhere", "brew"), onPath: true },
          { manager: "homebrew", file: brew, onPath: false },
        ],
      });
      yield* found.look;
      expect(found.noInstall("ffmpeg")).toBe("no_manager");
      // Installing brew tells clients at the next look.
      const before = told();
      tool(brewBin, "brew");
      yield* found.look;
      expect(told()).toBeGreaterThan(before);
      // By the path where brew is, which the terminal may not find by name.
      expect(found.installs()).toEqual([
        { tool: "ffmpeg", manager: "homebrew", command: expect.stringContaining(brew) },
      ]);
      expect(found.installs()[0]!.command).toMatch(/ install ffmpeg$/);
      expect(found.noInstall("ffmpeg")).toBeUndefined();
      // Once Arroxy's own runs, nothing to fix: no command, no reason.
      stuck.delete("ffmpeg");
      expect(found.installs()).toEqual([]);
      stuck.add("ffmpeg");
      // Setting a tool as the user's own takes its command away at once,
      // and unsetting it brings the command back at once.
      own["ffmpeg"] = path.join(dir, "own", exe("ffmpeg"));
      expect(found.installs()).toEqual([]);
      delete own["ffmpeg"];
      expect(found.installs().map((i) => i.tool)).toEqual(["ffmpeg"]);
      // No package manager that ships it, or none Arroxy can see.
      const none = finder([bin], { managers: [] });
      yield* none.found.look;
      expect(none.found.installs()).toEqual([]);
      expect(none.found.noInstall("gallery-dl")).toBe("no_manager");
      expect(none.found.noInstall("yt-dlp")).toBeUndefined(); // found
      // pipx is there, but it ships no FFmpeg.
      const pipx = tool(path.join(dir, "pipx"), "pipx");
      const some = finder([], { managers: [{ manager: "pipx", file: pipx, onPath: true }] });
      yield* some.found.look;
      expect(some.found.installs().map((i) => i.tool)).toEqual(["yt-dlp", "gallery-dl"]);
      expect(some.found.noInstall("ffmpeg")).toBe("not_shipped");
      const boxed = finder([bin], { managers: "sandboxed", stuck: new Set(["gallery-dl"]) });
      yield* boxed.found.look;
      expect(boxed.found.noInstall("gallery-dl")).toBe("sandboxed");
      expect(boxed.found.noInstall("ffmpeg")).toBeUndefined(); // Arroxy's own runs
    }).pipe(Effect.scoped),
);
