import { spawn as nodeSpawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it, vi } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Scope, Stream } from "effect";
import { TestClock } from "effect/testing";
import type { ToolRef } from "@arroxy/engine/values";
import { daemonEnvironment } from "@arroxy/os/environment";
import { startsOf } from "@arroxy/os/processes";
import {
  makeSpawner,
  reapLeftovers,
  refusedTool,
  refusesStart,
  SpawnScope,
} from "../src/spawner.ts";
import { openFresh } from "./fresh.ts";

const database = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-spawner-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openFresh(dir);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  return { sql: db.sql, dir };
});

const isWindows = process.platform === "win32";
const sh: ToolRef = { tool: "ffmpeg", version: "os", dir: "/bin", files: { sh: "/bin/sh" } };
// Node as a tool, to run the same script on every OS.
const node: ToolRef = {
  tool: "ffmpeg",
  version: "os",
  dir: path.dirname(process.execPath),
  files: { node: process.execPath },
};
// A child that sleeps, holding the parent's stdout, and whose PID the
// parent prints first.
const SLEEPS = "setTimeout(() => {}, 100_000)";
const withChild = `const c = require("node:child_process").spawn(process.execPath, ["-e", ${JSON.stringify(SLEEPS)}], { stdio: ["ignore", "inherit", "inherit"] }); console.log(c.pid);`;
const rows = (sql: Effect.Success<typeof database>["sql"]) =>
  sql<{ pid: number; scope: string }>`SELECT pid, scope FROM host_processes`;

const firstLine = (s: Stream.Stream<string>) =>
  Effect.map(Stream.runHead(s), (o) => (o._tag === "Some" ? o.value : ""));

describe("the spawner", () => {
  it.effect("stops the whole tree when its scope closes, and forgets it", () =>
    Effect.gen(function* () {
      const { sql, dir } = yield* database;
      const spawner = makeSpawner(sql);
      const scope = yield* Scope.make();
      const running = yield* spawner
        .spawn({ tool: node, args: ["-e", `${withChild} ${SLEEPS}`], cwd: dir })
        .pipe(Effect.provideService(SpawnScope, "task:t1"), Scope.provide(scope));
      const background = Number(yield* firstLine(running.stdout));
      expect(background).toBeGreaterThan(0);
      expect(yield* rows(sql)).toMatchObject([{ scope: "task:t1" }]);
      yield* Scope.close(scope, Exit.void);
      // stdout ends only once every process holding it, the background
      // sleep included, has died.
      yield* Stream.runDrain(running.stdout);
      // Killed by SIGINT, or on Windows by taskkill, which leaves exit code 1.
      const code = yield* running.exit;
      if (isWindows) expect(code).toBe(1);
      else expect(code).toBeGreaterThan(128);
      expect(yield* rows(sql)).toEqual([]);
    }),
  );

  // A tree is a process group, which only POSIX has: on Windows nothing
  // tracks a child its leader left, and taskkill ends a tree at once, with
  // no grace.
  describe.skipIf(isWindows)("on POSIX", () => {
    // Inside the Flatpak the daemon runs under zypak, whose preload sends a
    // start of the app's own binary through `zypak-helper`, found on PATH:
    // on Ubuntu 26.04, the binary started in Node mode under zypak started
    // itself again only with ZYPAK_BIN, ZYPAK_LIB and the helper's folder on
    // PATH, and failed with ENOENT on the fixed PATH.  Any other program,
    // which the preload leaves alone, keeps the fixed environment.
    it.effect(
      "a run that needs no program of the computer's has no folder a person installs programs in on its PATH, but where the tool is the user's own file",
      () =>
        Effect.gen(function* () {
          const { sql, dir } = yield* database;
          const pathOf = (version: string, more: { readonly needsNoPrograms?: true }) =>
            Effect.scoped(
              Effect.flatMap(
                makeSpawner(sql).spawn({
                  tool: { ...sh, version },
                  args: ["-c", 'echo "$PATH"'],
                  cwd: dir,
                  ...more,
                }),
                (r) => Stream.runCollect(r.stdout),
              ),
            ).pipe(Effect.map(([line]) => line!.split(":").includes("/usr/local/bin")));
          expect({
            needsNone: yield* pathOf("1", { needsNoPrograms: true }),
            mayNeedOne: yield* pathOf("1", {}),
            usersOwn: yield* pathOf("own:/opt/yt-dlp 1", { needsNoPrograms: true }),
          }).toEqual({ needsNone: false, mayNeedOne: true, usersOwn: true });
        }),
    );

    it.effect(
      "gives a start of the app's own binary what zypak starts it by, its helper's folder first on PATH, and any other program none of it",
      () =>
        Effect.gen(function* () {
          const { sql, dir } = yield* database;
          const zypak = { ZYPAK_BIN: "/app/bin", ZYPAK_LIB: "/app/lib" };
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              for (const [k, v] of Object.entries(zypak)) vi.stubEnv(k, v);
            }),
            () => Effect.sync(() => vi.unstubAllEnvs()),
          );
          const seen = (tool: ToolRef, args: ReadonlyArray<string>) =>
            Effect.scoped(
              Effect.flatMap(makeSpawner(sql).spawn({ tool, args, cwd: dir }), (r) =>
                Stream.runCollect(r.stdout),
              ),
            ).pipe(
              Effect.map((lines) =>
                Object.fromEntries(
                  lines.map((l) => l.split(/=(.*)/s).slice(0, 2) as [string, string]),
                ),
              ),
            );
          const own = yield* seen(node, [
            "-e",
            "for (const [k, v] of Object.entries(process.env)) console.log(`${k}=${v}`)",
          ]);
          const other = yield* seen(sh, ["-c", "env"]);
          expect(own).toMatchObject({ ...zypak, PATH: `/app/bin:${other["PATH"]}` });
          for (const k of Object.keys(zypak)) expect(other).not.toHaveProperty(k);
        }),
    );

    it.effect("kills what a tree leaves behind as soon as its leader exits", () =>
      Effect.gen(function* () {
        const { sql, dir } = yield* database;
        const running = yield* makeSpawner(sql).spawn({
          tool: sh,
          args: ["-c", "sleep 100 & echo $!"],
          cwd: dir,
        });
        expect(yield* running.exit).toBe(0);
        // Ends only once the background sleep, which holds stdout, has died,
        // with the spawn's scope still open.
        yield* Stream.runDrain(running.stdout);
      }),
    );

    it.effect("kills a tree that ignores SIGINT once the grace has passed", () =>
      Effect.gen(function* () {
        const { sql, dir } = yield* database;
        const spawner = makeSpawner(sql, { grace: "5 seconds" });
        const scope = yield* Scope.make();
        const running = yield* spawner
          .spawn({ tool: sh, args: ["-c", "trap '' INT; sleep 100 & echo $!; wait"], cwd: dir })
          .pipe(Scope.provide(scope));
        yield* firstLine(running.stdout);
        const closing = yield* Effect.forkChild(Scope.close(scope, Exit.void));
        yield* Effect.yieldNow;
        expect(closing.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("5 seconds");
        yield* Fiber.join(closing);
        yield* Stream.runDrain(running.stdout);
        expect(yield* running.exit).toBe(128 + os.constants.signals.SIGKILL);
      }),
    );

    // The daemon that spawned a tool died, then the tool's leader ended by
    // itself (a broken pipe, say), leaving the rest of its group running: the
    // exit kill that ends a group with its leader needs the daemon alive.
    const groupWithoutLeader = () =>
      Effect.gen(function* () {
        const { sql } = yield* database;
        const sleeper = fs.realpathSync.native("/bin/sleep");
        const before = Date.now();
        // The leader starts a sleeper in its group and ends; the sleeper holds
        // the pipe, which closes only when it dies.
        const leader = nodeSpawn("/bin/sh", ["-c", "/bin/sleep 100 & exit 0"], {
          detached: true,
          stdio: ["ignore", "pipe", "ignore"],
        });
        const closed = yield* Deferred.make<void>();
        leader.stdout.on("close", () => Deferred.doneUnsafe(closed, Exit.void));
        leader.stdout.resume();
        // Whatever the test finds, the sleeper never outlives it.
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() =>
            Deferred.isDoneUnsafe(closed)
              ? Effect.void
              : Effect.sync(() => {
                  try {
                    process.kill(-leader.pid!, "SIGKILL");
                  } catch {
                    // already gone
                  }
                }),
          ),
        );
        const left = yield* Deferred.make<void>();
        leader.once("exit", () => Deferred.doneUnsafe(left, Exit.void));
        yield* Deferred.await(left);
        yield* sql`INSERT INTO host_processes (pid, started_at, image, scope)
        VALUES (${leader.pid!}, ${`${before}..${Date.now()}`}, ${"/bin/sh"}, 'sites:t_1.1.fetch')`;
        return { sql, leader, closed, sleeper };
      });

    it.effect("at start, ends what a recorded leader that ended left running in its group", () =>
      Effect.gen(function* () {
        const { sql, leader, closed, sleeper } = yield* groupWithoutLeader();
        // The sleeper stands for a tool of Arroxy's own: its folder is the tools folder.
        expect((yield* reapLeftovers(sql, path.dirname(sleeper))).killed).toEqual([
          { pid: leader.pid, scope: "sites:t_1.1.fetch" },
        ]);
        yield* Deferred.await(closed);
      }).pipe(Effect.scoped),
    );

    // A stranger may have got the leader's PID after its group ended, and left
    // a group of its own whose leader ended.
    it.effect(
      "at start, leaves a leaderless group alone when no member runs a file of the tools folder",
      () =>
        Effect.gen(function* () {
          const { sql, leader } = yield* groupWithoutLeader();
          const reaped = yield* reapLeftovers(sql, os.tmpdir());
          expect(reaped.killed).toEqual([]);
          expect(reaped.forgotten.map((f) => f.why)).toEqual(["gone"]);
          // Its member still runs.
          expect(() => process.kill(-leader.pid!, 0)).not.toThrow();
        }).pipe(Effect.scoped),
    );
  });

  it.effect("gives a tool only the fixed environment, its own and the command's", () =>
    Effect.gen(function* () {
      const { sql, dir } = yield* database;
      // Set and deleted one by one: a copy of Windows' environment loses
      // its case-insensitive keys.
      const root = process.env["SystemRoot"] ?? "C:\\Windows";
      // The daemon's desktop session, as `daemonEnvironment` keeps it on the
      // user's own home: a tool on POSIX finds the user's browser profiles
      // and keyring by it (yt-dlp's cookies.py); hand-written, as GNOME and
      // KDE set it.
      const session = {
        XDG_CONFIG_HOME: path.join(dir, "config"),
        DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus",
        XDG_CURRENT_DESKTOP: "ubuntu:GNOME",
        DESKTOP_SESSION: "ubuntu",
        GNOME_DESKTOP_SESSION_ID: "this-is-deprecated",
        KDE_FULL_SESSION: "true",
        KDE_SESSION_VERSION: "6",
      };
      const set = [
        "NODE_OPTIONS",
        "HTTPS_PROXY",
        "ARROXY_DAEMON_ONLY",
        ...Object.keys(session),
      ] as const;
      // Put back however the test ends, so no other test sees them.
      yield* Effect.acquireRelease(
        Effect.sync(() => {
          const before = set.map((k) => process.env[k]);
          process.env["NODE_OPTIONS"] = "--inspect";
          process.env["HTTPS_PROXY"] = "http://proxy.test";
          process.env["ARROXY_DAEMON_ONLY"] = "1";
          Object.assign(process.env, session);
          return before;
        }),
        (before) =>
          Effect.sync(() =>
            set.forEach((k, i) => {
              if (before[i] === undefined) delete process.env[k];
              else process.env[k] = before[i];
            }),
          ),
      );
      const env: ToolRef = { ...node, tool: "js-runtime", env: { ELECTRON_RUN_AS_NODE: "1" } };
      const out = yield* Effect.scoped(
        Effect.flatMap(
          makeSpawner(sql).spawn({
            tool: env,
            args: [
              "-e",
              "for (const [k, v] of Object.entries(process.env)) console.log(`${k}=${v}`)",
            ],
            cwd: dir,
            env: { LANG: "C.UTF-8", http_proxy: "http://sneaky.test" },
          }),
          (r) => Stream.runCollect(r.stdout),
        ),
      );
      // What lands in every process below the spawner: macOS's text
      // encoding, and on Windows the user's folders and names, which libuv
      // copies in, and the processor, which Windows sets.
      const added = new Set(
        isWindows
          ? [
              "HOMEDRIVE",
              "HOMEPATH",
              "LOGONSERVER",
              "SYSTEMDRIVE",
              "USERDOMAIN",
              "USERNAME",
            ].concat(["USERPROFILE", "PROCESSOR_ARCHITECTURE"])
          : ["__CF_USER_TEXT_ENCODING"],
      );
      const seen = out.map((l) => l.split(/=(.*)/s).slice(0, 2)).filter(([k]) => !added.has(k!));
      // And the daemon's own user folders, as this process has them.
      const folders = Object.fromEntries(
        (isWindows ? ["APPDATA", "LOCALAPPDATA"] : ["HOME"]).flatMap((k) =>
          process.env[k] === undefined ? [] : [[k, process.env[k]]],
        ),
      );
      expect(Object.fromEntries(seen)).toEqual({
        ...(isWindows
          ? {
              PATH: `${root}\\System32;${root};${root}\\System32\\Wbem`,
              SystemRoot: root,
              windir: root,
              TEMP: os.tmpdir(),
              TMP: os.tmpdir(),
            }
          : {
              PATH: "/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
              TMPDIR: os.tmpdir(),
              ...session,
            }),
        ...folders,
        ELECTRON_RUN_AS_NODE: "1",
        LANG: "C.UTF-8",
      });
    }),
  );

  // A tool finds the user's files by these folders, as yt-dlp finds a
  // browser's profiles (cookies.py: `~`, %APPDATA%, %LOCALAPPDATA%).  On
  // POSIX a process with no HOME is given the account's real home, so a dev
  // or test daemon's tool would read the person's own browser.
  it.effect(
    "a tool of a daemon whose home isn't the account's sees that home's folders, not the account's",
    () =>
      Effect.gen(function* () {
        const { sql, dir } = yield* database;
        const home = path.join(dir, "home");
        // This process as a daemon started with that home: set and deleted
        // one by one, since a copy of Windows' environment loses its
        // case-insensitive keys.
        const daemon = daemonEnvironment(home);
        const keys = Object.keys(daemon);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            const before = keys.map((k) => process.env[k]);
            for (const k of keys) process.env[k] = daemon[k];
            return before;
          }),
          (before) =>
            Effect.sync(() =>
              keys.forEach((k, i) => {
                if (before[i] === undefined) delete process.env[k];
                else process.env[k] = before[i];
              }),
            ),
        );
        const out = yield* Effect.scoped(
          Effect.flatMap(
            makeSpawner(sql).spawn({
              tool: node,
              args: [
                "-e",
                "console.log(JSON.stringify({ home: require('node:os').homedir(), appData: process.env.APPDATA ?? null, localAppData: process.env.LOCALAPPDATA ?? null }))",
              ],
              cwd: dir,
            }),
            (r) => firstLine(r.stdout),
          ),
        );
        expect(JSON.parse(out)).toEqual({
          home,
          appData: isWindows ? path.join(home, "AppData", "Roaming") : null,
          localAppData: isWindows ? path.join(home, "AppData", "Local") : null,
        });
      }),
  );

  it.effect(
    "fails to spawn a tool whose file is missing or isn't a program, saying which file and why in the user's words, and tells one the system refuses to run, or a part of which it does, from one that is broken",
    () =>
      Effect.gen(function* () {
        const { sql, dir } = yield* database;
        // An empty file the OS refuses to run, as a broken download or a
        // build for another computer on the PATH: Node throws for it at once
        // (ENOEXEC, or ERROR_BAD_EXE_FORMAT on Windows) rather than emitting.
        // Linux runs any such file through /bin/sh instead, so the spawn
        // starts there and that row has nothing to check.  A missing file's
        // reason is the one Sites reads to reinstall the tool.
        const broken = path.join(dir, process.platform === "win32" ? "broken.exe" : "broken");
        fs.writeFileSync(broken, "");
        fs.chmodSync(broken, 0o755);
        // A file that may not be run (EACCES), which Node emits rather than
        // throws, everywhere but Windows, which has no such bit.
        const locked = path.join(dir, "locked");
        fs.writeFileSync(locked, "#!/bin/sh\n");
        fs.chmodSync(locked, 0o644);
        const missing = path.join(dir, "nope");
        const rows: Array<[string, string]> = [
          [missing, `missing ${missing}`],
          ...(process.platform === "win32"
            ? []
            : [[locked, `${locked} won't run (<code>)`] as [string, string]]),
          ...(process.platform === "linux"
            ? []
            : [[broken, `${broken} won't run (<code>)`] as [string, string]]),
        ];
        const refused = {
          code: "tool_refused",
          params: { tool: "yt-dlp", windows: isWindows },
        };
        for (const [file, reason] of rows) {
          const tool: ToolRef = { tool: "yt-dlp", version: "1", dir, files: { y: file } };
          const e = yield* Effect.flip(
            Effect.scoped(makeSpawner(sql).spawn({ tool, args: [], cwd: dir })),
          );
          expect(refusedTool(e), file).toEqual(file === locked ? refused : undefined);
          // The OS's code for why, such as ENOEXEC, varies by system.
          const said = e._tag === "spawn_error" ? e.reason.replace(/\([A-Z_]+\)$/, "(<code>)") : e;
          expect({ tag: e._tag, tool: e.tool, said }, file).toEqual({
            tag: "spawn_error",
            tool: "yt-dlp",
            said: reason,
          });
        }
        // UNKNOWN is Node's code for Smart App Control's refusal (error 4551).
        expect(["UNKNOWN", "EACCES", "ENOEXEC", "EFTYPE", "EMFILE"].filter(refusesStart)).toEqual([
          "UNKNOWN",
          "EACCES",
        ]);
        // STATUS_SYSTEM_INTEGRITY_POLICY_VIOLATION, which Windows ends a
        // program with whose DLL Smart App Control blocks; elsewhere an exit
        // code is its low byte.
        const ended = yield* makeSpawner(sql)
          .spawn({ tool: node, args: ["-e", "process.exit(0xc0e90002 | 0)"], cwd: dir })
          .pipe(
            Effect.flatMap((r) => r.exit),
            Effect.scoped,
            Effect.catch((e) => Effect.succeed(refusedTool(e))),
          );
        expect(ended).toEqual(
          isWindows ? { code: "tool_refused", params: { tool: "ffmpeg", windows: true } } : 2,
        );
      }),
  );

  it.effect(
    "at start, kills a recorded leftover that still matches, and only that, naming its step and saying why it left each other row",
    () =>
      Effect.gen(function* () {
        const { sql, dir } = yield* database;
        const start = () => {
          const p = nodeSpawn(process.execPath, ["-e", SLEEPS], {
            detached: true,
            stdio: "ignore",
          });
          const ended = Effect.runSync(
            Deferred.make<{ code: number | null; signal: NodeJS.Signals | null }>(),
          );
          p.once("exit", (code, signal) =>
            Deferred.doneUnsafe(ended, Exit.succeed({ code, signal })),
          );
          return { pid: p.pid ?? 0, ended, kill: () => p.kill("SIGTERM") };
        };
        // The leftover, started by a spawner whose daemon then crashed: its
        // scope never closes.
        const leftover = yield* makeSpawner(sql)
          .spawn({ tool: node, args: ["-e", SLEEPS], cwd: dir })
          .pipe(
            Effect.provideService(SpawnScope, "media:t_1.1.pass"),
            Scope.provide(yield* Scope.make()),
          );
        const [{ pid } = { pid: 0 }] = yield* sql<{ pid: number }>`
        SELECT pid FROM host_processes`;
        // Another leftover, which ended before the crash's next start: what
        // the OS no longer runs hides no other leftover from the reap.
        const ended = start();
        ended.kill();
        yield* Deferred.await(ended.ended);
        // The rest recorded by hand.  The stranger got the PID of a tool that
        // started four seconds before it, and the next runs another file.
        const before = Date.now();
        const stranger = start();
        const elsewhere = start();
        const at = `${before}..${Date.now()}`;
        const image = fs.realpathSync.native(process.execPath);
        yield* sql`INSERT INTO host_processes (pid, started_at, image, scope) VALUES
        (${ended.pid}, ${at}, ${image}, 'task:a'),
        (${stranger.pid}, ${`${before - 4_000}..${before - 4_000}`}, ${image}, 'task:b'),
        (${elsewhere.pid}, ${at}, ${path.join(path.dirname(image), "other")}, 'task:c')`;
        const reading = yield* Effect.promise(() =>
          startsOf([stranger.pid, elsewhere.pid].map((p) => p!)),
        );
        const seenOf = (p: number | undefined) => {
          const x = reading.get(p!)!;
          return { at: x.at, early: x.early };
        };
        // It says what it killed, and which step each had run for.
        expect(yield* reapLeftovers(sql)).toEqual({
          killed: [{ pid, scope: "media:t_1.1.pass" }],
          // Each row it left alone says why, with the span it recorded and
          // the OS's reading, by how much it missed.
          forgotten: [
            { scope: "task:a", why: "gone", recorded: at },
            {
              scope: "task:b",
              why: "other_start",
              recorded: `${before - 4_000}..${before - 4_000}`,
              seen: seenOf(stranger.pid),
            },
            { scope: "task:c", why: "other_file", recorded: at, seen: seenOf(elsewhere.pid) },
          ],
        });
        // SIGKILL, or on Windows taskkill, which leaves exit code 1.
        expect(yield* leftover.exit).toBe(isWindows ? 1 : 128 + os.constants.signals.SIGKILL);
        // Had any been killed, the reap would have reached it before its SIGTERM.
        for (const p of [stranger, elsewhere]) {
          p.kill();
          expect(yield* Deferred.await(p.ended)).toMatchObject({ signal: "SIGTERM" });
        }
        expect(yield* rows(sql)).toEqual([]);
      }),
  );
});
