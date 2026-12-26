import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect } from "effect";
import type { ToolRef } from "@arroxy/engine/values";
import { makeFiles } from "../src/files.ts";
import { makeFoundTools, toolFolders } from "../src/found-tools.ts";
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

// Looks in `dirs` alone, noting each file it runs for its version; what
// each tool prints is hand-written, modeled on yt-dlp's, gallery-dl's and
// FFmpeg's own `--version` / `-version`.
const finder = (
  dirs: ReadonlyArray<string>,
  o: {
    readonly own?: OwnTools;
    readonly toolsFolder?: string;
    // Where package managers may be.
    readonly managers?: ReadonlyArray<ManagerPlace> | "sandboxed";
    // The tools Arroxy can't set up, every one unless given.
    readonly stuck?: ReadonlySet<string>;
    // The system refuses to run every file.
    readonly refused?: boolean;
    readonly downloaded?: ReadonlySet<string>;
  } = {},
) => {
  const runs: Array<string> = [];
  const replaced: Array<string> = [];
  let told = 0;
  const found = makeFoundTools({
    files: makeFiles(),
    platform: process.platform,
    folders: Effect.succeed(dirs),
    ...(o.toolsFolder === undefined ? {} : { toolsFolder: o.toolsFolder }),
    downloaded: (file) => Effect.sync(() => o.downloaded?.has(file) === true),
    own: () => o.own ?? {},
    ...(o.managers === undefined ? {} : { managers: Effect.succeed(o.managers) }),
    stuck: (t) => o.stuck?.has(t) ?? true,
    run: (ref: ToolRef) =>
      Effect.sync(() => {
        runs.push(ref.files[ref.tool]!);
        if (o.refused === true) return false;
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
    onReplaced: (t) => Effect.sync(() => void replaced.push(t)),
  });
  // Waits for the next change the finder tells.
  const waiting: Array<() => void> = [];
  const changed = Effect.callback<void>((resume) => {
    waiting.push(() => resume(Effect.void));
  });
  return { found, runs, replaced, told: () => told, changed };
};

it("looks for a tool on the PATH first, then in Homebrew's, MacPorts', Nix's and WinGet's folders and ~/.local/bin, and nowhere in a sandbox, a Flatpak or a Snap", () => {
  const mac = toolFolders(
    { PATH: '/usr/bin:relative/bin::/opt/homebrew/bin/:"/quoted/bin"' },
    "darwin",
    "/Users/jo",
  );
  expect(mac.slice(0, 3)).toEqual(["/usr/bin", "/opt/homebrew/bin/", "/quoted/bin"]);
  expect(mac).toContain("/usr/local/bin");
  expect(mac).toContain("/opt/local/bin");
  expect(mac).toContain("/Users/jo/.nix-profile/bin");
  expect(mac.at(-1)).toBe("/Users/jo/.local/bin");
  expect(mac.filter((d) => d.startsWith("/opt/homebrew/bin"))).toHaveLength(1);
  const linux = toolFolders({ PATH: "/usr/bin" }, "linux", "/home/jo");
  expect(linux[0]).toBe("/usr/bin");
  expect(linux).toContain("/home/linuxbrew/.linuxbrew/bin");
  const windows = toolFolders(
    {
      Path: 'C:\\Windows\\system32;"C:\\Program Files\\Python\\Scripts"',
      LOCALAPPDATA: "D:\\Profiles\\Jo\\Local",
      ProgramFiles: "D:\\Programs",
    },
    "win32",
    "C:\\Users\\Jo",
  );
  expect(windows.slice(0, 4)).toEqual([
    "C:\\Windows\\system32",
    "C:\\Program Files\\Python\\Scripts",
    "D:\\Profiles\\Jo\\Local\\Microsoft\\WinGet\\Links",
    "D:\\Programs\\WinGet\\Links",
  ]);
  // Without the variables that name them, no WinGet folder is guessed.
  expect(toolFolders({ Path: "C:\\Windows" }, "win32", "C:\\Users\\Jo")).toEqual([
    "C:\\Windows",
    "C:\\Users\\Jo\\.local\\bin",
  ]);
  expect(toolFolders({ PATH: "/usr/bin" }, "linux", "/h", { sandboxed: true })).toEqual([]);
  expect(toolFolders({ PATH: "/usr/bin", FLATPAK_ID: "dev.arroxy.Arroxy" }, "linux", "/h")).toEqual(
    [],
  );
  expect(toolFolders({ PATH: "/usr/bin", SNAP: "/snap/arroxy/1" }, "linux", "/h")).toEqual([]);
});

// Bug: a download waiting for the user's own yt-dlp to be updated never heard
// that it was, so it stayed until Try now or a restart.
it.effect(
  "a set file replaced in place is told once, when two looks found the same new one, so never half written, though it was gone meanwhile; one that stays the same, or a setting that names another file, is not",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const own = tool(path.join(dir, "a"), "yt-dlp");
      const set: { -readonly [T in keyof OwnTools]: OwnTools[T] } = { "yt-dlp": own };
      const { found, replaced } = finder([], { own: set });
      yield* found.look;
      yield* found.look;
      expect(replaced).toEqual([]);
      fs.rmSync(own);
      yield* found.look;
      // Written over a longer while, as on a slow link.
      for (const part of ["#!/bin/sh\n# n", "#!/bin/sh\n# newe", "#!/bin/sh\n# newer\n"]) {
        tool(path.join(dir, "a"), "yt-dlp", part);
        yield* found.look;
        expect(replaced).toEqual([]);
      }
      yield* found.look;
      yield* found.look;
      expect(replaced).toEqual(["yt-dlp"]);
      // Another for one look, then the same again.
      const kept = path.join(dir, "kept");
      fs.renameSync(own, kept);
      tool(path.join(dir, "a"), "yt-dlp", "#!/bin/sh\n");
      yield* found.look;
      fs.renameSync(kept, own);
      yield* found.look;
      yield* found.look;
      expect(replaced).toEqual(["yt-dlp"]);
      set["yt-dlp"] = tool(path.join(dir, "b"), "yt-dlp");
      yield* found.look;
      yield* found.look;
      expect(replaced).toEqual(["yt-dlp"]);
    }).pipe(Effect.scoped),
);

it.effect(
  "offers each tool found and runs none of them, only the file a setting names, once as it is now, for its version; never offers that file, even before the next look, Arroxy's own, a downloaded file, an FFmpeg without ffprobe or with a downloaded one, or a file the system refused to run once chosen, and tells a change only when one happens",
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
      expect(found.found()).toEqual([{ tool: "yt-dlp", path: ytdlp }]);
      expect(found.ownVersion("gallery-dl")).toBe("1.30.2");
      expect(told()).toBe(1);

      // Nothing changed: no run and nothing told.
      yield* found.look;
      expect(runs).toEqual([own]);
      expect(told()).toBe(1);

      // Set or moved since the last look: the file set is offered no more,
      // and no other file's version shows beside it.
      set["yt-dlp"] = ytdlp;
      set["gallery-dl"] = path.join(other, "elsewhere");
      expect(found.found()).toEqual([]);
      expect(found.ownVersion("gallery-dl")).toBeUndefined();
      delete set["yt-dlp"];
      set["gallery-dl"] = own;

      // An update replaces both files: the set one alone runs again.  FFmpeg
      // with its ffprobe is offered.
      for (const f of [ytdlp, own]) fs.writeFileSync(f, "#!/bin/sh\n# newer\n", { mode: 0o755 });
      const ffmpeg = path.join(bin, exe("ffmpeg"));
      tool(bin, "ffprobe");
      yield* found.look;
      expect(runs).toEqual([own, own]);
      expect(found.found().map((f) => f.path)).toEqual([ytdlp, ffmpeg]);
      expect(told()).toBe(2);

      // Uninstalled: no longer offered.
      fs.rmSync(ytdlp);
      yield* found.look;
      expect(found.found().map((f) => f.tool)).toEqual(["ffmpeg"]);
      expect(told()).toBe(3);

      // Downloaded, as Arroxy or a browser saves one: never offered.
      const real = fs.realpathSync(tool(other, "yt-dlp"));
      const probe = fs.realpathSync(path.join(bin, exe("ffprobe")));
      const fetched = finder([other, bin], { downloaded: new Set([real, probe]) });
      yield* fetched.found.look;
      expect(fetched.found.found().map((f) => f.path)).toEqual([own]);

      // Chosen, then refused, as by Windows, which shows a message each
      // time: run once, and not offered again when the setting is reset.
      const chosen: { -readonly [T in keyof OwnTools]: OwnTools[T] } = { ffmpeg };
      const blocked = finder([bin], { own: chosen, refused: true });
      yield* blocked.found.look;
      yield* blocked.found.look;
      delete chosen.ffmpeg;
      yield* blocked.found.look;
      expect(blocked.found.found()).toEqual([]);
      expect(blocked.runs).toEqual([ffmpeg]);
    }).pipe(Effect.scoped),
);
