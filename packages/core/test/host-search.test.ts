// Host's search for the user's own tools as the daemon runs it: the
// folders it looks in, and the own row, whose version is one run of the
// user's own file through the spawner.  It starts real processes: Node itself
// stands in for each tool, so that version is what the program really prints.

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { expect, it } from "@effect/vitest";
import { Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { encodeList } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { makeHost } from "../src/host.ts";
import { openFresh } from "./fresh.ts";
import { fixedMounts } from "./mounts.ts";

const win = process.platform === "win32";
const exe = (name: string) => (win ? `${name}.exe` : name);
// The Node that runs this test, put where a package manager would put a
// tool: a link, or on Windows a hard link, which needs no privilege, to a
// copy in the test's folder, since a user may not hard-link a file under
// Program Files.
const linker = (dir: string) => {
  const source = win ? path.join(dir, "node.exe") : process.execPath;
  if (win) fs.copyFileSync(process.execPath, source);
  return (folder: string, name: string) => {
    fs.mkdirSync(folder, { recursive: true });
    const file = path.join(folder, exe(name));
    if (win) fs.linkSync(source, file);
    else fs.symlinkSync(source, file);
    return file;
  };
};

const tmp = Effect.acquireRelease(
  Effect.sync(() => fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-search-")))),
  (d) => Effect.promise(() => fs.promises.rm(d, { recursive: true, force: true, maxRetries: 5 })),
);

it.effect(
  "finds a tool in a package manager's folder and one on the PATH, shows the version of the file set as the user's own, tells what waits on that file when it is replaced, and names the command that installs the one it didn't find and has no build of, or, on the notice about it, why there is none",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const node = linker(dir);
      const onPath = path.join(dir, "path");
      const root = path.join(dir, "root");
      const local = path.join(dir, "local");
      // Homebrew's folder under the test's root; WinGet's Links under its
      // LOCALAPPDATA.
      const managed = win
        ? path.join(local, "Microsoft", "WinGet", "Links")
        : path.join(root, "opt", "homebrew", "bin");
      const ytdlp = node(managed, "yt-dlp");
      const ffmpeg = node(onPath, "ffmpeg");
      node(onPath, "ffprobe");
      // The package manager itself, beside its tools.
      const manager = win
        ? node(path.join(local, "Microsoft", "WindowsApps"), "winget")
        : node(managed, "brew");

      fs.mkdirSync(path.join(dir, "data"));
      const db = yield* openFresh(path.join(dir, "data"));
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const keys = generateKeys();
      const list = encodeList({
        format: 1,
        sequence: 1,
        expires: "2099-01-01T00:00:00Z",
        hosts: [],
        consentRegions: [],
        // gallery-dl built only for another computer: Arroxy's own can't be
        // set up here, the one case it offers to install the user's own.
        tools: {
          "gallery-dl": {
            versions: [
              {
                version: "1",
                platforms: {
                  [process.platform === "linux" ? "darwin-arm64" : "linux-x64"]: {
                    url: "https://example.test/1",
                    sha256: "0".repeat(64),
                    size: 1,
                    files: { "gallery-dl": "gallery-dl" },
                  },
                },
              },
            ],
          },
        },
        refused: [],
        orders: {},
      });
      const changes = yield* Queue.unbounded<void>();
      const told = yield* Queue.unbounded<string>();
      const host = makeHost(
        (key) => Queue.offer(told, key),
        {
          sql: db.sql,
          tools: {
            folder: path.join(dir, "data", "tools"),
            builtIn: { list, signature: sign(list, keys.privateKey) },
            publicKey: keys.publicKey,
          },
          routeTo: () => Effect.succeed({ _tag: "direct" }),
          wanted: () => Effect.succeed(false),
          stamp: Effect.succeed(0),
          onChange: Queue.offer(changes, undefined),
          search: {
            env: { PATH: onPath, LOCALAPPDATA: local },
            platform: process.platform,
            home: path.join(dir, "home"),
            root,
          },
        },
        { mounts: fixedMounts },
      );
      // The downloads may run gallery-dl, as the daemon tells at its start.
      yield* host.setUpAhead(["gallery-dl"]);
      yield* Effect.forkScoped(host.watch);
      while (host.found().length < 2) yield* Queue.take(changes);
      // Neither ran, so neither has a version.
      expect(host.found()).toEqual([
        { tool: "yt-dlp", path: ytdlp },
        { tool: "ffmpeg", path: ffmpeg },
      ]);
      // gallery-dl, found nowhere, gets the command that installs it,
      // naming brew by its path, which launchd's PATH lacks.
      expect(host.installs()).toEqual([
        win
          ? {
              tool: "gallery-dl",
              manager: "winget",
              command: "winget install --id mikf.gallery-dl -e --source winget",
            }
          : { tool: "gallery-dl", manager: "homebrew", command: `${manager} install gallery-dl` },
      ]);
      const galleryDl = Effect.map(host.notices("none"), (ns) =>
        ns.filter((n) => n.tool === "gallery-dl").map((n) => [n.code, n.noInstall]),
      );
      expect(yield* galleryDl).toEqual([["no_tool_for_platform", undefined]]);

      // Node prints its version for `--version`.
      yield* host.useSettings({ ownTools: { "yt-dlp": ytdlp } });
      expect(host.found().map((f) => f.tool)).toEqual(["ffmpeg"]);
      while (host.tools().find((t) => t.tool === "yt-dlp")?.version === undefined)
        yield* Queue.take(changes);
      expect(host.tools()).toContainEqual({
        tool: "yt-dlp",
        state: "ready",
        path: ytdlp,
        version: process.version,
      });

      // Upgraded in place: what waits for a newer one of it hears so, a few
      // looks on.
      yield* Queue.clear(told);
      fs.rmSync(ytdlp);
      fs.writeFileSync(ytdlp, "#!/bin/sh\necho 2\n", { mode: 0o755 });
      const looks = yield* Effect.forkScoped(
        Effect.forever(
          Effect.andThen(
            TestClock.adjust("5 seconds"),
            Effect.promise(() => new Promise((next) => setImmediate(next))),
          ),
        ),
      );
      while ((yield* Queue.take(told)) !== "tool:yt-dlp");
      yield* Fiber.interrupt(looks);

      // FFmpeg gone, yet Arroxy's own isn't one it can't set up (this list
      // doesn't name it): no command for it, brew there or not.
      fs.rmSync(ffmpeg);
      yield* TestClock.adjust("5 seconds");
      while (host.found().length > 0) yield* Queue.take(changes);
      expect(host.installs().map((i) => i.tool)).toEqual(["gallery-dl"]);
      // With the package manager gone, the notice about gallery-dl says why
      // there is no command.
      fs.rmSync(manager);
      yield* TestClock.adjust("5 seconds");
      while (host.installs().length > 0) yield* Queue.take(changes);
      expect(yield* galleryDl).toEqual([["no_tool_for_platform", "no_manager"]]);
    }).pipe(Effect.scoped),
);

it.effect(
  "with no tools list, still finds the user's own tools, says so, and runs the one the user sets, leaving that tool's other files out of those it offers a failed task, and runs the runtime itself, failing every other tool as having no build here without telling it on the core's record",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const node = linker(dir);
      const root = path.join(dir, "root");
      const local = path.join(dir, "local");
      const managed = win
        ? path.join(local, "Microsoft", "WinGet", "Links")
        : path.join(root, "opt", "homebrew", "bin");
      const ytdlp = node(managed, "yt-dlp");
      // A second, different file (a hard link on Windows): the search skips
      // another symlink to the first.
      const onPath = win
        ? node(path.join(dir, "path"), "yt-dlp")
        : path.join(dir, "path", "yt-dlp");
      if (!win) {
        fs.mkdirSync(path.dirname(onPath));
        fs.writeFileSync(onPath, "#!/bin/sh\necho 1\n", { mode: 0o755 });
      }

      fs.mkdirSync(path.join(dir, "data"));
      const db = yield* openFresh(path.join(dir, "data"));
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const changes = yield* Queue.unbounded<void>();
      let founds = 0;
      const host = makeHost(
        () => Effect.void,
        {
          sql: db.sql,
          routeTo: () => Effect.succeed({ _tag: "direct" }),
          wanted: () => Effect.succeed(false),
          stamp: Effect.succeed(0),
          onChange: Queue.offer(changes, undefined),
          onFound: Effect.sync(() => void founds++),
          search: {
            env: { PATH: path.join(dir, "path"), LOCALAPPDATA: local },
            platform: process.platform,
            home: path.join(dir, "home"),
            root,
          },
        },
        { mounts: fixedMounts },
      );
      yield* host.setUpAhead(["yt-dlp", "ffmpeg", "js-runtime"]);
      yield* Effect.forkScoped(host.watch);
      while (host.found().length < 2) yield* Queue.take(changes);
      expect(host.found()).toContainEqual({ tool: "yt-dlp", path: ytdlp });
      expect(host.foundUnset().map((f) => f.path)).toEqual(host.found().map((f) => f.path));
      // The tasks failed for want of it are told.
      expect(founds).toBeGreaterThan(0);
      expect(yield* host.notices("none")).toEqual([]);
      expect(yield* host.ensureTool("ffmpeg", 0)).toMatchObject({
        _tag: "failed",
        failure: { code: "no_tool_for_platform" },
      });
      expect(yield* host.ensureTool("js-runtime", 0)).toMatchObject({
        _tag: "ready",
        ref: { tool: "js-runtime", files: { node: process.execPath } },
      });

      yield* host.useSettings({ ownTools: { "yt-dlp": ytdlp } });
      expect(yield* host.ensureTool("yt-dlp", 0)).toMatchObject({
        _tag: "ready",
        ref: { tool: "yt-dlp", files: { "yt-dlp": ytdlp } },
      });
      // Its other file is still found, and no longer offered to a task.
      expect(host.found().map((f) => f.path)).toEqual([onPath]);
      expect(host.foundUnset()).toEqual([]);
    }).pipe(Effect.scoped),
);

const searching = (dir: string, bin: string, more: object = {}, options: object = {}) =>
  Effect.gen(function* () {
    fs.mkdirSync(path.join(dir, "data"));
    const db = yield* openFresh(path.join(dir, "data"));
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const changes = yield* Queue.unbounded<void>();
    const host = makeHost(
      () => Effect.void,
      {
        sql: db.sql,
        routeTo: () => Effect.succeed({ _tag: "direct" }),
        wanted: () => Effect.succeed(false),
        stamp: Effect.succeed(0),
        onChange: Queue.offer(changes, undefined),
        search: {
          env: { PATH: bin },
          platform: process.platform,
          home: path.join(dir, "home"),
          root: path.join(dir, "root"),
        },
        ...more,
      },
      { mounts: fixedMounts, ...options },
    );
    return { host, changes };
  });

// A site names the files Arroxy saves, so a program saved there needs another name.
it.effect(
  "tools are in each folder they are looked for in and in one with a tool of the user's own, however it is reached; not in one inside it nor in the one that holds it",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const bin = path.join(dir, "bin with a long name");
      const own = path.join(dir, "own");
      for (const d of [path.join(bin, "Films"), own]) fs.mkdirSync(d, { recursive: true });
      fs.symlinkSync(bin, path.join(dir, "link"), "junction");
      const { host } = yield* searching(
        dir,
        bin,
        {},
        { settings: { ownTools: { ffmpeg: path.join(own, "ffmpeg") } } },
      );
      for (const folder of [
        bin,
        `${bin}${path.sep}`,
        path.join(dir, "link"),
        own,
        // Looked in though it isn't there yet.
        path.join(dir, "home", ".local", "bin"),
        // One the disk opens as the same folder.
        ...(process.platform === "linux" ? [] : [path.join(dir, "BIN WITH A LONG NAME")]),
      ])
        expect(yield* host.holdsTools(folder), folder).toBe(true);
      for (const folder of [dir, path.join(bin, "Films"), path.join(dir, "home")])
        expect(yield* host.holdsTools(folder), folder).toBe(false);
    }).pipe(Effect.scoped),
);

it.effect(
  "a file Arroxy made, or on Windows one with the mark of the internet, is never offered as a tool; one marked as trusted, as WinGet marks what it installs, is",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const bin = path.join(dir, "bin");
      fs.mkdirSync(bin);
      const [made, marked, ffmpeg] = ["yt-dlp", "gallery-dl", "ffmpeg", "ffprobe"].map((name) => {
        const file = path.join(bin, exe(name));
        fs.writeFileSync(file, name, { mode: 0o755 });
        return file;
      }) as [string, string, string];
      if (win) {
        fs.writeFileSync(`${marked}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=3\r\n");
        fs.writeFileSync(`${ffmpeg}:Zone.Identifier`, "[ZoneTransfer]\r\nZoneId=2\r\n");
      }
      const { host, changes } = yield* searching(dir, bin, {
        made: (f: { readonly within: string }) =>
          Effect.succeed(path.basename(f.within) === path.basename(made)),
      });
      yield* Effect.forkScoped(host.watch);
      while (host.found().length === 0) yield* Queue.take(changes);
      expect(host.found().map((f) => f.path)).toEqual(win ? [ffmpeg] : [marked, ffmpeg]);
    }).pipe(Effect.scoped),
);

it.effect(
  "a copy found on the computer may be set by a yes a person gives an agent only while it is offered and still wasn't downloaded, and with no program Arroxy saved beside it or beside the file its link leads to",
  () =>
    Effect.gen(function* () {
      const dir = yield* tmp;
      const [bin, real] = [path.join(dir, "bin"), path.join(dir, "real")];
      fs.mkdirSync(real);
      const file = path.join(bin, exe("yt-dlp"));
      fs.writeFileSync(path.join(real, exe("yt-dlp")), "yt-dlp", { mode: 0o755 });
      // A link to a file needs a privilege on Windows, one to its folder none.
      if (win) fs.symlinkSync(real, bin, "junction");
      else {
        fs.mkdirSync(bin);
        fs.symlinkSync(path.join(real, "yt-dlp"), file);
      }
      let made = false;
      let saved: string | undefined;
      const { host, changes } = yield* searching(dir, bin, {
        made: () => Effect.sync(() => made),
        madeProgramIn: (at: { readonly within: string }) =>
          Effect.sync(() => saved !== undefined && at.within.endsWith(saved)),
      });
      const stands = (at = file) => host.toolStands("yt-dlp", at);
      expect(yield* stands()).toBe(false);
      yield* Effect.forkScoped(host.watch);
      while (host.found().length === 0) yield* Queue.take(changes);
      expect(yield* stands()).toBe(true);
      expect(yield* stands(path.join(real, exe("yt-dlp")))).toBe(false);
      for (const folder of ["bin", "real"]) {
        saved = folder;
        // Windows' own path of a folder reached by a junction is either.
        if (!win || folder === "bin") expect(yield* stands(), folder).toBe(false);
      }
      saved = undefined;
      made = true;
      expect(yield* stands()).toBe(false);
    }).pipe(Effect.scoped),
);
