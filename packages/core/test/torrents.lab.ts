// Torrents started as the daemon starts them (torrents/start.ts), on real files,
// settings and a real database, with a Host and a program of the test's own, or the
// real one (torrents.tools.test.ts).

import * as fs from "node:fs";
import * as path from "node:path";
import { expect } from "@effect/vitest";
import { Effect, Exit, Layer, Scope } from "effect";

import { tempFolder } from "@arroxy/dev/temp";

import type { SwarmProgram } from "@arroxy/engine/swarm";
import { Spawner, type ToolRef } from "@arroxy/engine/values";
import { dataFolderFiles } from "../src/files.ts";
import type { Host } from "../src/host.ts";
import { makeHub } from "../src/hub.ts";
import { makeSettings } from "../src/settings.ts";
import { makeShares } from "../src/shares.ts";
import { startTorrents, torrentPlaces } from "../src/torrents/start.ts";
import { cachedComputerProxy } from "../src/computerProxy.ts";
import { now } from "../src/time.ts";
import { openFresh } from "./fresh.ts";
import { makeFake, torrentOf, two } from "./torrents.fake.ts";

export const setupWith = (own?: {
  readonly tool: ToolRef;
  readonly program: SwarmProgram;
  readonly spawner: Layer.Layer<Spawner>;
  readonly root?: string;
}) =>
  Effect.gen(function* () {
    const root = own?.root ?? fs.realpathSync(tempFolder("torrents-start"));
    const data = path.join(root, "data");
    const into = path.join(root, "in");
    for (const d of [data, into]) fs.mkdirSync(d, { recursive: true });
    const scope = yield* Effect.acquireRelease(Scope.make(), (s) => Scope.close(s, Exit.void));
    const db = yield* openFresh(data).pipe(Scope.provide(scope));
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const hub = yield* makeHub;
    const fake = makeFake();
    const world = {
      computer: "" as string, // its proxy
      limit: undefined as number | undefined,
      tool: (own?.tool.version ?? "3.1.6") as string | undefined, // none: `hold` says why
      hold: "tool_setup",
      fails: false, // whoever asks for the version set up
      slowly: undefined as Effect.Effect<void> | undefined, // before the next route is said
      broken: undefined as string | undefined, // a setting that can't be read
      used: [] as Array<string>,
      bin: true as boolean | "full", // whether the trash can be reached
      away: undefined as string | undefined, // the folder whose drive isn't connected
      starts: "LaunchAgents", // the folder the computer starts things from
      trashed: [] as Array<string>,
      opened: [] as Array<string>,
      marked: [] as Array<string>,
      opens: "opened" as "opened" | "shown" | "missing",
    };
    // Read as the daemon does: only when somebody asks, and kept for a while.
    const real = makeSettings(db.sql, hub, {
      computerProxy: (changed) =>
        cachedComputerProxy(
          () =>
            Promise.resolve(
              world.computer === ""
                ? { _tag: "none" as const }
                : { _tag: "proxy" as const, url: world.computer, bypass: [] },
            ),
          now,
          changed,
        ),
    });
    const settings: typeof real = {
      ...real,
      read: (key) => (key === world.broken ? Effect.die(new Error("broken")) : real.read(key)),
      routeTo: (link) =>
        Effect.suspend(() => {
          const { slowly = Effect.void } = world;
          world.slowly = undefined;
          return Effect.andThen(slowly, real.routeTo(link));
        }),
    };
    const shares = makeShares(() => ({ limit: world.limit, slots: 1 }));
    const ref = (version: string) =>
      own?.tool ?? { tool: "aria2-next" as const, version, dir: "", files: {} };
    const host = {
      files: dataFolderFiles,
      trash: (file: string) =>
        Effect.suspend(() => {
          if (!world.bin) return Effect.die(new Error("broken"));
          if (world.bin === "full") return Effect.succeed("no_trash" as const);
          world.trashed.push(path.basename(file));
          fs.rmSync(file, { recursive: true });
          return Effect.succeed("trashed");
        }),
      open: (file: string, dryRun: boolean) =>
        Effect.sync(() => {
          if (!dryRun) world.opened.push(file);
          return world.opens;
        }),
      follow: (f: string) => Effect.succeed(f),
      ensureTool: () =>
        Effect.sync(() =>
          world.tool === undefined
            ? { _tag: "hold", hold: { code: world.hold } }
            : { _tag: "ready", ref: ref(world.tool) },
        ),
      versionSetUp: () =>
        Effect.sync(() => {
          if (world.fails) throw new Error("broken");
          return world.tool;
        }),
      inUse: ([r]: ReadonlyArray<{ readonly version: string }>) =>
        Effect.acquireRelease(
          Effect.sync(() => void world.used.push(r!.version)),
          () => Effect.sync(() => void world.used.push(`-${r!.version}`)),
        ),
      spawner: own?.spawner ?? Layer.succeed(Spawner, {} as never),
      waitsForTerms: () => false,
      folderState: (f: string) =>
        Effect.sync(() =>
          world.away !== undefined && f.startsWith(path.join(root, world.away))
            ? { _tag: "hold", state: "offline" }
            : { _tag: "ready", volume: "v" },
        ),
      markDownloaded: (files: ReadonlyArray<string>) =>
        Effect.sync(() => {
          world.marked.push(...files);
          return [];
        }),
      joinShares: shares.join,
      barred: (f: string) =>
        Effect.sync(() =>
          f.startsWith(path.join(root, world.starts)) ? "starts_things" : undefined,
        ),
      folderAt: (f: string) =>
        Effect.succeed(path.isAbsolute(f) ? f : path.join(root, f.split("/").at(-1)!)),
    } as unknown as Host;
    const core = { sql: db.sql, host, platform: process.platform };
    const started = yield* startTorrents({
      ...core,
      places: torrentPlaces(core),
      settings,
      hub,
      dataFolder: data,
      app: { name: "Arroxy", version: "1" },
      program: own?.program ?? fake.program,
      firstSafe: own?.tool.version ?? "3.1.6",
    }).pipe(Scope.provide(scope));
    const device = yield* settings.thisDevice;
    let at = own?.root === undefined ? 1_000_000 : Date.now() * 1000;
    // `store`: written, and nobody told yet.
    const store = (key: string, value: unknown) =>
      Effect.gen(function* () {
        const w = yield* settings.write(
          [{ ref: { _tag: "setting", key }, patch: { value } as never }],
          { dryRun: false, who: { device, client: "renderer" }, at: (at += 1_000_000) },
        );
        expect(w, key).toMatchObject({ results: [{ outcome: "changed" }] });
      });
    const set = (key: string, value: unknown) =>
      Effect.andThen(store(key, value), started.settingsChanged);
    const add = (name: string) =>
      Effect.map(
        started.torrents.add({
          given: { _tag: "file", bytes: torrentOf(name, two) },
          folder: into,
        }),
        (a) => a.id,
      );
    return {
      root,
      db,
      settings,
      fake,
      world,
      hub,
      shares,
      started,
      store,
      set,
      add,
      stop: Scope.close(scope, Exit.void),
    };
  });
export const setup = setupWith();
export type Lab = Effect.Success<typeof setup>;
// Real files take real time, which the test's clock doesn't pass.
export const until = (what: string, is: () => boolean | Effect.Effect<boolean, unknown>) =>
  Effect.gen(function* () {
    for (let i = 0; i < 600; i++) {
      const now = is();
      if (typeof now === "boolean" ? now : yield* now) return;
      yield* Effect.promise(() => new Promise((done) => setTimeout(done, 3)));
    }
    return yield* Effect.die(new Error(`never: ${what}`));
  });
export const runs = (lab: Lab, id: string) =>
  until(`${id} runs\n${lab.fake.log.join("\n")}`, () => lab.fake.calls.get(id) !== undefined);
export const quiet = Effect.promise(() => new Promise((done) => setTimeout(done, 2)));
export const some = Effect.forEach(Array.from({ length: 20 }), () => quiet, { discard: true });
export const given = (lab: Lab) => lab.fake.opened.at(-1)!.settings.get;
export const good = (lab: Lab) =>
  expect(lab.fake.log.filter((l) => l.startsWith("BAD"))).toEqual([]);
