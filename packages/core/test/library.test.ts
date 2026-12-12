import * as fs from "node:fs";
import nodeFs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, it } from "@effect/vitest";
import { Effect, Exit, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { openDatabase } from "../src/db.ts";
import { folderOffline, makeHost, pathOps } from "../src/host.ts";
import { Offline, fileOps, makeFiles } from "../src/files.ts";
import { fixedMounts } from "./mounts.ts";
import { siteKeys } from "./rules.ts";
import { manualTimers } from "./timers.ts";
import {
  type Delivered,
  type Library,
  type ListTarget,
  type Making,
  type WorkFile,
  makeLibrary,
} from "../src/library.ts";
import { titleOnly } from "../src/names.ts";
import { renderName } from "../src/planner.ts";

// Volumes as Host records them: everything under `usb` is on one volume,
// mounted at `state.at`, which a test unplugs or mounts elsewhere, where a
// folder under `usb` follows it.
// `looked`: the files whose presence was asked.
const usbVolumes = (usb: string) => {
  const state = {
    mounted: true,
    at: usb,
    limit: undefined as number | undefined,
  };
  const looked: Array<string> = [];
  const afterFresh: Array<() => void> = [];
  // Run before the next look at whether a file is there.
  const beforePresent: Array<() => void> = [];
  // The volume's drive is case-blind, as Windows' and macOS's are: a folder
  // spelled in another case is on it, its path within it spelled as given.
  // While it is unmounted nothing is on it: a path under its old mount point
  // is the root volume's and reads nothing (`away`), as an unplugged drive's
  // does.
  const under = (p: string) => {
    const [a, m] = [p.toLowerCase(), state.at.toLowerCase()];
    return a === m || a.startsWith(`${m}${path.sep}`);
  };
  const on = (p: string) => state.mounted && under(p);
  const away = (p: string) => !state.mounted && under(p);
  // Host's file calls on this volume: while it is unmounted every call on it
  // fails as a missing file, though a test may leave the files where they
  // are, and each such failure asks whether the drive left, as Host's does,
  // and fails offline.  The answers of a call that finds nothing, and the
  // check on them, are Host's own tests'; here Library meets only the
  // offline failure.
  const files = makeFiles(
    (p, call) =>
      away(p)
        ? Effect.fail(Object.assign(new Error(`ENOENT: no such file '${p}'`), { code: "ENOENT" }))
        : Effect.tryPromise({ try: () => call(() => {}), catch: (e) => e }),
    process.platform,
    (p) => Effect.sync(() => away(p)),
  );
  const follow = (p: string) =>
    Effect.succeed(
      state.mounted && state.at !== usb && (p === usb || p.startsWith(`${usb}${path.sep}`))
        ? path.join(state.at, path.relative(usb, p))
        : p,
    );
  const volumes = {
    follow,
    volumeOf: (p: string) =>
      Effect.succeed({
        key: on(p) ? "mount:usb" : "mount:/",
        mount: on(p) ? state.at : "/",
        within: on(p) ? p.slice(state.at.length + 1) : path.relative("/", p),
        ...(state.limit === undefined ? {} : { nameLimit: state.limit }),
      }),
    // A fresh read that finds the volume mounted runs the next of
    // `afterFresh` once it has answered, as a drive that goes right after.
    mountOf: (key: string, fresh?: boolean) =>
      Effect.sync(() => {
        if (key !== "mount:usb") return "/";
        if (!state.mounted) return undefined;
        const at = state.at;
        if (fresh === true) afterFresh.shift()?.();
        return at;
      }),
    // As Host's `at`: the path where the volume is mounted, else the hold of
    // its path under the last mount point.
    at: (key: string, within: string, since: number) =>
      Effect.succeed(
        key !== "mount:usb"
          ? ({ _tag: "mounted", path: path.join("/", within) } as const)
          : state.mounted
            ? ({ _tag: "mounted", path: path.join(state.at, within) } as const)
            : ({
                _tag: "offline",
                path: path.join(state.at, within),
                hold: folderOffline(path.join(state.at, within), since),
              } as const),
      ),
    present: (file: string) =>
      Effect.suspend(() => {
        looked.push(file);
        beforePresent.shift()?.();
        return Effect.map(Effect.result(files.access(file)), (r) =>
          r._tag === "Failure" ? ("offline" as const) : r.success ? "present" : "absent",
        );
      }),
    lowerNameLimit: (_key: string, bytes: number) =>
      Effect.sync(() => void (state.limit = Math.min(state.limit ?? 255, bytes))),
  };
  return { state, volumes, files, looked, away, afterFresh, beforePresent };
};

// A Library on a real database in a temp data folder, its migration run,
// with the keys Host emits recorded; the media folder is on a volume of its
// own, which a test may unplug.
const setupOn = () =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-library-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openDatabase(dir, 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const keys: Array<string> = [];
    // `heard`: told each key as it is emitted.
    const heard: { on?: (key: string) => void } = {};
    const record = (k: string) =>
      Effect.sync(() => {
        keys.push(k);
        heard.on?.(k);
      });
    const folder = path.join(dir, "media");
    const usb = usbVolumes(folder);
    // A home and a Recycle Bin of its own, so no test touches the real
    // trash, which a test may make refuse.
    const home = path.join(dir, "home");
    const bin = path.join(home, "Recycle Bin");
    const recycle = async (file: string) => {
      fs.mkdirSync(bin, { recursive: true });
      fs.renameSync(file, path.join(bin, path.basename(file)));
      return "trashed" as const;
    };
    const host = makeHost(record, undefined, { home, recycle, mounts: fixedMounts });
    // `refuses`: every file, or only the one at this path.
    const trash = {
      refuses: false as boolean | string,
      // Runs as each file goes to the trash, as a drive unplugged then.
      during: (): void => undefined,
      // The drive has no trash, as a network share on Windows hasn't.
      none: false,
      // The drive refuses to read the size and time of every file, or of
      // each one the predicate picks, as a share's passing error does,
      // while it still deletes; `offline`, it gives no answer for them, as
      // a volume that stopped answering.
      unreadable: false as boolean | ((file: string) => boolean),
      offline: false,
      // Each file marked as downloaded, with the link it came from.
      marked: [] as Array<[string, string]>,
      at:
        process.platform === "darwin"
          ? path.join(home, ".Trash")
          : process.platform === "win32"
            ? bin
            : path.join(home, ".local", "share", "Trash", "files"),
    };
    // Host's file calls, but those that name a path on the unplugged volume,
    // which answer as a drive that left does (`usb.files`).
    type Call = (...args: Array<unknown>) => unknown;
    const viaHost = Object.fromEntries(
      Object.entries(host.files).map(([name, call]) => [
        name,
        name === "mkdir"
          ? call
          : (...args: Array<unknown>) =>
              args.some((a) => typeof a === "string" && usb.away(a))
                ? (usb.files as unknown as Record<string, Call>)[name]!(...args)
                : (call as Call)(...args),
      ]),
    ) as typeof host.files;
    const stat = (file: string) =>
      !(typeof trash.unreadable === "function" ? trash.unreadable(file) : trash.unreadable)
        ? viaHost.stat(file)
        : trash.offline
          ? Effect.fail(new Offline({ path: file }))
          : // Hand-written, modeled on Node's EIO from stat.
            Effect.fail(
              Object.assign(new Error(`EIO: i/o error, stat '${file}'`), {
                code: "EIO",
                syscall: "stat",
                path: file,
              }),
            );
    // The deliveries and replaces below name files by the absolute path they
    // lie at; Library takes a file by its place within its volume, which
    // each is turned into as Host's `volumeOf` tells it.  A remade file lies
    // on the result's own volume, the media folder's.
    type Rest2<T extends ReadonlyArray<unknown>> = T extends readonly [unknown, unknown, ...infer R]
      ? R
      : never;
    type Absolute = Omit<WorkFile, "at" | "within"> & { readonly from: string };
    const resolved = (files: ReadonlyArray<Absolute>) =>
      Effect.forEach(files, ({ from, ...f }) =>
        Effect.map(usb.volumes.volumeOf(path.dirname(from)), (v): WorkFile => ({
          ...f,
          at: from,
          within: path.join(v.within, path.basename(from)),
        })),
      );
    // `raw`: the Library itself, for a call that names a file as Library takes it.
    const bridged = (lib: Library) => ({
      ...lib,
      raw: lib,
      deliver: (
        task: string,
        files: ReadonlyArray<Absolute>,
        ...rest: Rest2<Parameters<Library["deliver"]>>
      ) => Effect.flatMap(resolved(files), (fs) => lib.deliver(task, fs, ...rest)),
      deliverBeside: (task: string, result: string, files: ReadonlyArray<Absolute>) =>
        Effect.flatMap(resolved(files), (fs) => lib.deliverBeside(task, result, fs)),
      deliverToList: (task: string, list: ListTarget, files: ReadonlyArray<Absolute>) =>
        Effect.flatMap(resolved(files), (fs) => lib.deliverToList(task, list, fs)),
      replace: (
        task: string,
        result: string,
        made: { readonly from: string; readonly ext: string; readonly arrived?: unknown },
        record: Parameters<Library["replace"]>[3],
      ) =>
        lib.replace(
          task,
          result,
          {
            volume: "mount:usb",
            within: path.relative(usb.state.at, made.from),
            ext: made.ext,
            ...(made.arrived === undefined ? {} : { arrived: made.arrived }),
          },
          record,
        ),
    });
    // A Library on the database, as each start of the daemon makes one.
    const restart = () => bridged(makeOn());
    const makeOn = () =>
      makeLibrary(
        db.sql,
        {
          ...host,
          ...usb.volumes,
          trash: (file) =>
            Effect.suspend(() => {
              trash.during();
              return trash.refuses === true || trash.refuses === file
                ? Effect.fail(new Error("the trash refused it"))
                : trash.none
                  ? Effect.succeed("no_trash" as const)
                  : host.trash(file);
            }),
          markDownloaded: (file, link) => Effect.sync(() => void trash.marked.push([file, link])),
          files: {
            ...viaHost,
            stat,
            // A stat, as Host's is.
            exists: (file: string) => Effect.map(stat(file), (st) => st !== undefined),
          },
        },
        record,
        () => Effect.void,
        siteKeys,
      );
    const library = restart();
    const making = (task: string, m: Partial<Making> = {}): Making => ({
      task,
      epoch: 1,
      item: { site: "fixture", id: "one", link: "https://fixture.test/one" },
      catalog: { title: "One" },
      kind: "video",
      parts: ["picture", "sound:en"],
      libraryType: "general",
      folder,
      need: 0,
      ...m,
    });
    // A finished file in the task's work folder, delivered as its media; the
    // file is written only when it isn't there yet, so a retried delivery
    // reads what the cut-short one left.
    const work = (task: string) => path.join(dir, "work", task, "out.mp4");
    // The work folder as a delivery request names it, on the root volume.
    const workIn = (task: string) => ({
      volume: "mount:/",
      within: path.relative("/", path.dirname(work(task))),
    });
    const attempt = (
      task: string,
      stem = "One",
      content = "fetched",
      arrived?: { readonly [k: string]: unknown },
    ) =>
      Effect.gen(function* () {
        const from = work(task);
        fs.mkdirSync(path.dirname(from), { recursive: true });
        if (!fs.existsSync(from) && content !== "") fs.writeFileSync(from, content);
        return yield* library.deliver(
          task,
          [
            {
              output: "media",
              parts: ["picture", "sound:en"],
              from,
              ...(arrived === undefined ? {} : { arrived }),
            },
          ],
          { engine: "fixture", identity: "anonymous", formats: [] },
          2,
          titleOnly(stem),
        );
      });
    const deliver = (
      task: string,
      stem?: string,
      content?: string,
      arrived?: { readonly [k: string]: unknown },
    ) =>
      Effect.flatMap(attempt(task, stem, content, arrived), (d: Delivered) =>
        d._tag === "delivered" ? Effect.succeed(d) : Effect.die(`not delivered: ${d._tag}`),
      );
    return {
      library,
      restart,
      folder,
      keys,
      heard,
      making,
      deliver,
      attempt,
      work,
      workIn,
      usb,
      dir,
      trash,
      db,
    };
  });
const setup = setupOn();

it.effect("begin records the task as making and fixes its folder", () =>
  Effect.gen(function* () {
    const { library, folder, making } = yield* setup;
    expect(yield* library.begin(making("t1"), 1)).toMatchObject({ _tag: "started", folder });
    expect(yield* library.folderOf("t1")).toBe(folder);
    const edited = path.join(folder, "elsewhere");
    expect(yield* library.begin(making("t1", { folder: edited }), 1)).toMatchObject({
      _tag: "started",
      folder,
    });
    expect(fs.existsSync(edited)).toBe(false);
  }),
);

// A task whose plan changed since its `begin` (an edit before its fetch, a
// restart that picks other parts) is making what its new plan says, so
// another task holds only on that.
it.effect("begin updates its own making record when the plan changed", () =>
  Effect.gen(function* () {
    const { library, keys, making } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* library.begin(making("t1", { kind: "audio", parts: ["sound:en"] }), 1);
    expect(yield* library.begin(making("t2"), 1)).toMatchObject({ _tag: "started" });
    const held = yield* library.begin(making("t3", { kind: "audio", parts: ["sound:en"] }), 1);
    expect(held).toMatchObject({
      _tag: "hold",
      hold: { code: "same_parts", params: { task: "t1" } },
    });
    if (held._tag !== "hold") return;
    // Bug: a pass that narrowed what t1 makes woke no task held on it.
    keys.length = 0;
    yield* library.narrow("t1", "picture", ["picture"]);
    expect(keys).toEqual(held.hold.keys);
    expect(
      yield* library.begin(making("t3", { kind: "audio", parts: ["sound:en"] }), 1),
    ).toMatchObject({ _tag: "started" });
  }),
);

// A second connection to the core's database, which waits for no lock: its
// `BEGIN IMMEDIATE` fails at once while the core's writer holds the write
// lock, as another program that wants to write would find it.  Opened
// before the begin it probes, closed with the test.
const probeIn = (dir: string) =>
  Effect.acquireRelease(
    Effect.sync(() => new DatabaseSync(path.join(dir, "arroxy.db"), { timeout: 0 })),
    (db) => Effect.sync(() => db.close()),
  );
// `at(look)` takes the write lock and lets it go at once; `locked` names
// each look at which the core's writer held it.
const lockProbe = (db: DatabaseSync) => {
  const locked: Array<string> = [];
  let probes = 0;
  return {
    locked,
    probes: () => probes,
    at: (look: string) => {
      probes++;
      try {
        db.exec("BEGIN IMMEDIATE");
        db.exec("ROLLBACK");
      } catch {
        locked.push(look);
      }
    },
  };
};

// Bug: a slow drive stalled every write in the core while `begin` looked
// at it, since the look ran inside the write transaction.
it.effect("begin's look at a result's file holds no write lock", () =>
  Effect.gen(function* () {
    const { library, restart, usb, dir, making, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const probe = lockProbe(yield* probeIn(dir));
    // Each look at the drive finds the write lock free.  The drive gives no
    // answer to the look at t1's file, until let go.
    const asked = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const v = usb.volumes;
    const real = { ...v };
    for (const name of ["follow", "volumeOf", "mountOf", "present"] as const) {
      const look = real[name] as (...args: Array<never>) => Effect.Effect<unknown>;
      (v as Record<string, unknown>)[name] = (...args: Array<never>) =>
        Effect.suspend(() => {
          probe.at(name);
          if (name !== "present") return look(...args);
          asked.resolve();
          return Effect.flatMap(
            Effect.promise(() => answer.promise),
            () => look(...args),
          );
        });
    }
    const second = yield* Effect.forkChild(restart().begin(making("t2"), 1));
    yield* Effect.promise(() => asked.promise);
    answer.resolve();
    expect(yield* Fiber.join(second)).toEqual({
      _tag: "had",
      result: d.result,
      own: false,
      present: true,
    });
    expect(probe.locked).toEqual([]);
    expect(probe.probes()).toBeGreaterThan(1);
  }),
);

it.effect("begin's make of the folder it starts in holds no write lock", () =>
  Effect.gen(function* () {
    const { library, dir, folder, making } = yield* setup;
    const probe = lockProbe(yield* probeIn(dir));
    const timers = manualTimers();
    const real = pathOps.call;
    let release: (() => void) | undefined;
    // Each guarded call on the drive finds the write lock free; the first
    // is held until its guard is armed, as a drive that is slow to answer.
    pathOps.call = <A>(f: () => Promise<A>) => {
      probe.at("guarded call");
      if (release !== undefined) return f();
      return new Promise<A>((resolve, reject) => {
        release = () => f().then(resolve, reject);
      });
    };
    const first = yield* Effect.forkChild(library.begin(making("t1"), 1));
    const result = yield* timers.armed(1).pipe(
      Effect.andThen(() => Effect.sync(() => release!())),
      Effect.andThen(() => Fiber.join(first)),
      Effect.ensuring(
        Effect.sync(() => {
          pathOps.call = real;
          timers.restore();
        }),
      ),
    );
    expect(result).toMatchObject({ _tag: "started", folder });
    expect(fs.existsSync(folder)).toBe(true);
    expect(probe.locked).toEqual([]);
    // The make of the folder, after the look, was asked too.
    expect(probe.probes()).toBeGreaterThan(1);
  }),
);

// What commits while `begin` looks at a drive is judged as if it had
// committed before: the answer is decided again in the write transaction,
// not carried over from the look.
// Runs `body` while the first make of `folder` does its work and then gives
// no answer until `answer` is called.  Only a make of that path, the one
// the first `begin` that reaches it asks, is held, whoever else is asking
// the drive.
const quietOnce = <A, E, R>(
  folder: string,
  body: (quiet: {
    readonly reached: Promise<void>;
    readonly answer: () => void;
  }) => Effect.Effect<A, E, R>,
) =>
  Effect.gen(function* () {
    const real = nodeFs.promises.mkdir;
    const reached = Promise.withResolvers<void>();
    const answered = Promise.withResolvers<void>();
    let first = true;
    nodeFs.promises.mkdir = (async (dir: unknown, options: unknown) => {
      const done = await (real as (...a: Array<unknown>) => Promise<unknown>)(dir, options);
      if (first && dir === folder) {
        first = false;
        reached.resolve();
        await answered.promise;
      }
      return done;
    }) as typeof real;
    return yield* body({ reached: reached.promise, answer: answered.resolve }).pipe(
      Effect.ensuring(Effect.sync(() => void (nodeFs.promises.mkdir = real))),
    );
  });

it.effect("begin holds on a task that began for the same parts while it looked at the folder", () =>
  Effect.gen(function* () {
    const { library, restart, folder, making } = yield* setup;
    yield* quietOnce(folder, ({ reached, answer }) =>
      Effect.gen(function* () {
        const second = yield* Effect.forkChild(restart().begin(making("t2"), 1));
        yield* Effect.promise(() => reached);
        expect(yield* library.begin(making("t1"), 1)).toMatchObject({ _tag: "started" });
        answer();
        expect(yield* Fiber.join(second)).toMatchObject({
          _tag: "hold",
          hold: { code: "same_parts", params: { task: "t1" } },
        });
        expect(yield* library.folderOf("t2")).toBeUndefined();
      }),
    );
  }),
);

it.effect("begin finds had a result delivered while it looked at the folder", () =>
  Effect.gen(function* () {
    const { library, restart, folder, making, deliver } = yield* setup;
    yield* quietOnce(folder, ({ reached, answer }) =>
      Effect.gen(function* () {
        const second = yield* Effect.forkChild(restart().begin(making("t2"), 1));
        yield* Effect.promise(() => reached);
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        answer();
        expect(yield* Fiber.join(second)).toEqual({
          _tag: "had",
          result: d.result,
          own: false,
          present: true,
        });
      }),
    );
  }),
);

it.effect("begin starts when the result it saw present was removed while it looked", () =>
  Effect.gen(function* () {
    const { library, restart, usb, dir, making, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    // The drive answers that the file is there, then gives no answer.
    const answered = Promise.withResolvers<void>();
    const seen = Promise.withResolvers<void>();
    const look = usb.volumes.present;
    let first = true;
    usb.volumes.present = (file) =>
      first
        ? Effect.flatMap(
            Effect.suspend(() => {
              first = false;
              return look(file);
            }),
            (state) => {
              seen.resolve();
              return Effect.map(
                Effect.promise(() => answered.promise),
                () => state,
              );
            },
          )
        : look(file);
    const second = yield* Effect.forkChild(restart().begin(making("t2"), 1));
    yield* Effect.promise(() => seen.promise);
    expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
      _tag: "removed",
    });
    answered.resolve();
    expect(yield* Fiber.join(second)).toMatchObject({
      _tag: "started",
      folder: path.join(dir, "media"),
    });
  }),
);

it.effect("holds a second task that the first would make had, naming the first", () =>
  Effect.gen(function* () {
    const { library, making } = yield* setup;
    yield* library.begin(making("t1"), 1);
    expect(yield* library.begin(making("t2"), 1)).toMatchObject({
      _tag: "hold",
      hold: { code: "same_parts", params: { task: "t1" } },
    });
    expect(yield* library.folderOf("t2")).toBeUndefined();
  }),
);

it.effect("never holds a task the first couldn't make had, sharing parts or not", () =>
  Effect.gen(function* () {
    const { library, making } = yield* setup;
    yield* library.begin(making("t1"), 1);
    expect(
      yield* library.begin(making("t2", { kind: "audio", parts: ["sound:en"] }), 1),
    ).toMatchObject({ _tag: "started" });
    expect(yield* library.begin(making("t3", { parts: ["picture", "sound:de"] }), 1)).toMatchObject(
      { _tag: "started" },
    );
    // Bug: a part copy, such as a section, counted as making the item, so
    // a paused one held a whole download of it indefinitely.
    const picture = { kind: "picture", parts: ["picture"] };
    yield* library.begin(making("t4", { ...picture, partCopy: true }), 1);
    const item = { site: "fixture", id: "one" };
    expect(yield* library.state(item, "picture")).toEqual({ state: "none", gone: false });
    expect((yield* library.itemState(item)).results.map((r) => r.kind)).not.toContain("picture");
    expect(yield* library.begin(making("t5", picture), 1)).toMatchObject({ _tag: "started" });
  }),
);

it.effect("abandon frees the parts for the task held on them", () =>
  Effect.gen(function* () {
    const { library, making } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* library.abandon("t1");
    expect(yield* library.folderOf("t1")).toBeUndefined();
    expect(yield* library.begin(making("t2"), 1)).toMatchObject({ _tag: "started" });
  }),
);

// A copy in another codec doesn't meet a task under Convert, which makes
// its own beside it; one made under Convert meets every task of its kind.
it.effect(
  "a task under Convert has a result only in the codec Convert makes, and one made under Convert is had by any task of its kind",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver } = yield* setup;
      yield* library.begin(making("t1"), 1);
      yield* deliver("t1", "One", "fetched", { videoCodec: "vp9" });
      expect(yield* library.begin(making("t2", { codec: "h264" }), 2)).toMatchObject({
        _tag: "started",
      });
      const item = { site: "fixture", id: "one" };
      const parts = ["picture", "sound:en"];
      expect((yield* library.judge(item, "video", parts, undefined, "h264")).had).toBeUndefined();
      const { result } = yield* deliver("t2", "One (H.264)", "converted", { videoCodec: "h264" });
      expect(yield* library.begin(making("t3", { codec: "h264" }), 3)).toEqual({
        _tag: "had",
        result,
        own: false,
        present: true,
      });
      expect(yield* library.begin(making("t4"), 4)).toMatchObject({ _tag: "had" });
      expect((yield* library.judge(item, "video", parts, undefined, "h264")).had).toBe("present");
      expect((yield* library.judge(item, "video", parts, undefined, "av1")).had).toBeUndefined();
    }),
);

it.effect("abandon wakes the task held on the same parts", () =>
  Effect.gen(function* () {
    const { library, keys, making } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const held = yield* library.begin(making("t2"), 1);
    if (held._tag !== "hold") return expect.fail(`expected a hold, got ${held._tag}`);
    yield* library.abandon("t1");
    expect(keys).toEqual(expect.arrayContaining([...held.hold.keys]));
  }),
);

it.effect(
  "answers had for the same item, kind and parts once delivered, and started once the file is deleted",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const { result, files } = yield* deliver("t1");
      expect(yield* library.begin(making("t2"), 3)).toEqual({
        _tag: "had",
        result,
        own: false,
        present: true,
      });
      // The task that made it, restarted after a crash before it recorded the end.
      expect(yield* library.begin(making("t1"), 3)).toEqual({
        _tag: "had",
        result,
        own: true,
        present: true,
      });
      // Bug: a result's state was judged from every file it records, so a
      // deleted thumbnail made the whole video not found, downloaded again.
      // A missing extra is one the result lacks, to make beside it.
      const thumb = path.join(path.dirname(files[0]!.path), ".arroxy-t1", "thumb.jpg");
      fs.mkdirSync(path.dirname(thumb), { recursive: true });
      fs.writeFileSync(thumb, "cover");
      const beside = yield* library.deliverBeside("t1", result, [
        { output: "thumbnail", parts: [], from: thumb },
      ]);
      if (beside._tag !== "delivered") return expect.fail(beside._tag);
      fs.rmSync(beside.files[0]!.path);
      expect(yield* library.begin(making("t2"), 4)).toEqual({
        _tag: "had",
        result,
        own: false,
        present: true,
      });
      expect(yield* library.outputsOf(result)).toEqual([
        { output: "media", part: "picture,sound:en" },
      ]);
      fs.rmSync(files[0]!.path);
      expect(yield* library.begin(making("t3"), 4)).toMatchObject({ _tag: "started" });
    }),
);

it.effect("never answers had for another kind or other parts", () =>
  Effect.gen(function* () {
    const { library, making, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* deliver("t1");
    expect(
      yield* library.begin(making("t2", { kind: "audio", parts: ["sound:en"] }), 3),
    ).toMatchObject({
      _tag: "started",
    });
    yield* library.abandon("t2");
    expect(yield* library.begin(making("t3", { parts: ["picture", "sound:de"] }), 3)).toMatchObject(
      {
        _tag: "started",
      },
    );
  }),
);

it.effect("deliver never overwrites a file: a taken name gets a numbered one", () =>
  Effect.gen(function* () {
    const { library, folder, making, deliver } = yield* setup;
    fs.mkdirSync(folder, { recursive: true });
    fs.writeFileSync(path.join(folder, "One.mp4"), "the user's");
    yield* library.begin(making("t1"), 1);
    const { files } = yield* deliver("t1");
    expect(files[0]!.path).toBe(path.join(folder, "One (2).mp4"));
    expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("the user's");
    expect(fs.readFileSync(files[0]!.path, "utf8")).toBe("fetched");
  }),
);

// A delivery cut short at each of its writes, then run again as a restart
// would: one copy, under the name it reserved, and nothing of the user's
// replaced (ARCHITECTURE.md, Tasks, "Each output is delivered").
const crashing = <A>(
  op: "link" | "rename" | "createNew",
  when: "before" | "after",
  body: Effect.Effect<A, unknown>,
) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const real = fileOps[op];
      fileOps[op] = (async (from: string, dest: string) => {
        if (when === "after") await (real as (a: string, b: string) => unknown)(from, dest);
        throw new Error("crash");
      }) as never;
      return real;
    }),
    () => Effect.exit(body),
    (real) => Effect.sync(() => void (fileOps[op] = real as never)),
  );
const noLinks = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const real = fileOps.link;
      fileOps.link = () => {
        throw Object.assign(new Error("no links here"), { code: "EXDEV" });
      };
      return real;
    }),
    () => body,
    (real) => Effect.sync(() => void (fileOps.link = real)),
  );
const filesIn = (folder: string) => fs.readdirSync(folder).sort();

// Runs `body` while `op` gives no answer once it has done its work, until
// `answer` is called: a drive that did what it was asked, then went quiet.
// The guard's timer fires once the call is stuck.
const stuckAt = <A, E>(
  op: "link" | "rename" | "hash",
  body: (answer: () => Effect.Effect<void>) => Effect.Effect<A, E>,
) =>
  Effect.gen(function* () {
    const timers = manualTimers();
    const ops = fileOps as unknown as Record<typeof op, (...args: Array<unknown>) => unknown>;
    const real = ops[op];
    const answered = Promise.withResolvers<void>();
    ops[op] = async (...args: Array<unknown>) => {
      const done = await real(...args);
      timers.fireAll();
      // A read that was heard from since the timer was set gets once more.
      if (op === "hash") timers.fireAll();
      await answered.promise;
      return done;
    };
    // Lets go of the stuck call, and waits until Host has heard back.
    const answer = () =>
      Effect.promise(async () => {
        answered.resolve();
        await new Promise((r) => setImmediate(r));
      });
    return yield* body(answer).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          ops[op] = real;
          timers.restore();
        }),
      ),
    );
  });

it.effect("a crash after the file is linked into place finishes that move on the next try", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* crashing("link", "after", attempt("t1"));
    const { files } = yield* deliver("t1", "One", "");
    expect(files[0]!.path).toBe(path.join(folder, "One.mp4"));
    expect(filesIn(folder)).toEqual(["One.mp4"]);
  }),
);

// Bug: delivery's file calls were synchronous, so a drive that stopped
// answering mid-delivery froze the daemon.  Now the delivery answers
// offline, keeps what it moved journaled, and the next one finishes it.
it.effect("a delivery whose drive stops answering is offline, and the next one finishes it", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const timers = manualTimers();
    const real = fileOps.link;
    const stuck = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    // It links the file into place, then gives no answer.
    fileOps.link = async (from, dest) => {
      await real(from, dest);
      stuck.resolve();
      await answer.promise;
    };
    const first = yield* Effect.forkChild(attempt("t1"));
    yield* Effect.promise(() => stuck.promise);
    timers.fireAll();
    const d = yield* Fiber.join(first).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          fileOps.link = real;
          timers.restore();
        }),
      ),
    );
    expect(d).toEqual({ _tag: "offline", folder });
    expect(yield* library.moving("t1")).toBe(true);
    // The drive answers again: the move it made is the one delivered.
    answer.resolve();
    yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
    const again = yield* deliver("t1");
    expect(again.files).toEqual([
      { output: "media", path: path.join(folder, "One.mp4"), renamed: false },
    ]);
    expect(filesIn(folder)).toEqual(["One.mp4"]);
  }),
);

it.effect("a crash after a name is reserved but before the move moves it on the next try", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* crashing("link", "before", attempt("t1"));
    yield* deliver("t1", "One", "");
    expect(filesIn(folder)).toEqual(["One.mp4"]);
    expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("fetched");
  }),
);

it.effect(
  "on a drive without hard links, a crash before the rename leaves no stray placeholder",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, attempt, deliver } = yield* setup;
      yield* library.begin(making("t1"), 1);
      yield* noLinks(crashing("rename", "before", attempt("t1")));
      expect(fs.statSync(path.join(folder, "One.mp4")).size).toBe(0);
      yield* noLinks(deliver("t1", "One", ""));
      expect(filesIn(folder)).toEqual(["One.mp4"]);
      expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("fetched");
    }),
);

it.effect("a name taken by someone else while a move was cut short is left alone", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* crashing("link", "before", attempt("t1"));
    fs.writeFileSync(path.join(folder, "One.mp4"), "the user's");
    const { files } = yield* deliver("t1", "One", "");
    expect(files[0]).toMatchObject({ path: path.join(folder, "One (2).mp4"), renamed: true });
    expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("the user's");
  }),
);

// A folder choice spelled in another case, as `c:\Videos` and `C:\Videos`
// name one Windows folder.
it.effect(
  "a name another delivery reserved stays taken in its folder spelled in another case",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, attempt, deliver } = yield* setup;
      yield* library.begin(making("t1"), 1);
      yield* crashing("link", "before", attempt("t1"));
      const cased = path.join(path.dirname(folder), path.basename(folder).toUpperCase());
      const two = { site: "fixture", id: "two", link: "https://fixture.test/two" };
      yield* library.begin(making("t2", { item: two, folder: cased }), 1);
      const { files } = yield* deliver("t2");
      // The fake drive keeps the spelling of the folder it was given, so the
      // folder is compared as the drive's case-blind names read it.
      expect(files[0]).toMatchObject({ renamed: true });
      expect(path.basename(files[0]!.path)).toBe("One (2).mp4");
      expect(files[0]!.path.toLowerCase()).toBe(path.join(folder, "One (2).mp4").toLowerCase());
    }),
);

it.effect("a work file gone with no move finished is reported missing, to be made again", () =>
  Effect.gen(function* () {
    const { library, making, attempt, work } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* crashing("link", "before", attempt("t1"));
    fs.rmSync(work("t1"));
    expect(yield* attempt("t1", "One", "")).toEqual({ _tag: "missing", from: work("t1") });
  }),
);

// Bug: a work file read as absent because its drive was unplugged after the
// delivery resolved its path was reported missing, so the task fetched it
// again instead of waiting for the drive.
it.effect("a work file absent while its volume is unmounted holds the delivery as offline", () =>
  Effect.gen(function* () {
    const { library, making, usb, folder } = yield* setup;
    yield* library.begin(making("t1"), 1);
    usb.state.mounted = false;
    // Where the drive was mounted: nothing is there now, and Host's call
    // says so as offline.
    const from = path.join(folder, ".arroxy-t1", "out.mp4");
    const d = yield* library.deliver(
      "t1",
      [
        {
          output: "media",
          parts: ["picture", "sound:en"],
          from,
        },
      ],
      { engine: "fixture", identity: "anonymous", formats: [] },
      2,
      titleOnly("One"),
    );
    expect(d).toEqual({ _tag: "offline", folder });
  }),
);

it.effect(
  "on a drive without hard links, a crash right after the placeholder is made leaves none behind",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, attempt, deliver } = yield* setup;
      yield* library.begin(making("t1"), 1);
      // The placeholder op takes one path; "after" makes it, then crashes.
      yield* noLinks(crashing("createNew", "after", attempt("t1")));
      expect(fs.statSync(path.join(folder, "One.mp4")).size).toBe(0);
      yield* noLinks(deliver("t1", "One", ""));
      expect(filesIn(folder)).toEqual(["One.mp4"]);
      expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("fetched");
    }),
);

it.effect("a task that gives up mid-delivery takes back only its own empty placeholder", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* noLinks(crashing("rename", "before", attempt("t1")));
    expect(filesIn(folder)).toEqual(["One.mp4"]);
    yield* library.abandon("t1");
    expect(filesIn(folder)).toEqual([]);
  }),
);

// A journal follows its volume, so what a drive left half moved is
// finished where the drive is mounted now, and kept while it isn't mounted.
it.effect("a move cut short on a drive that comes back elsewhere is finished there", () =>
  Effect.gen(function* () {
    const { library, folder, making, usb, restart } = yield* setup;
    yield* library.begin(making("t1"), 1);
    // The work folder is inside the delivery folder, as Tasks makes it, so
    // it moves with the drive.
    const from = path.join(folder, ".arroxy-t1", "out.mp4");
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, "fetched");
    const fetched = { engine: "fixture", identity: "anonymous", formats: [] };
    yield* noLinks(
      crashing(
        "rename",
        "before",
        library.deliver(
          "t1",
          [{ output: "media", parts: ["picture", "sound:en"], from }],
          fetched,
          2,
          titleOnly("One"),
        ),
      ),
    );
    const moved = `${folder}-1`;
    fs.renameSync(folder, moved);
    usb.state.at = moved;
    // Unplugged and plugged again: what reads where the drive was is the
    // root volume's, nothing.
    const again = restart();
    const landed = yield* Queue.unbounded<string>();
    again.onLanded((l) =>
      Queue.offer(landed, Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed"),
    );
    yield* noLinks(
      again.startDelivery("t1", 1, {
        to: "result",
        work: { volume: "mount:usb", within: ".arroxy-t1" },
        files: [{ output: "media", parts: ["picture", "sound:en"], from: "out.mp4" }],
        fetched,
        at: 2,
        name: titleOnly("One"),
        record: {},
      }),
    );
    expect(yield* Queue.take(landed)).toBe("delivered");
    expect(filesIn(moved).filter((n) => !n.startsWith("."))).toEqual(["One.mp4"]);
    expect(fs.readFileSync(path.join(moved, "One.mp4"), "utf8")).toBe("fetched");
  }),
);

// A delivery's record is kept while its drive is away at start, and
// lands where the drive comes back.
it.effect(
  "a delivery whose drive is away at start keeps its record and lands where the drive returns",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, usb, restart } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const from = path.join(folder, ".arroxy-t1", "out.mp4");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "fetched");
      const away = `${folder}-away`;
      const landed = yield* Queue.unbounded<string>();
      const first = restart();
      first.onLanded((l) =>
        Queue.offer(landed, Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed"),
      );
      // The drive goes before the delivery starts: its record is made all the
      // same, and nothing is read or made where the drive was.
      usb.state.mounted = false;
      fs.renameSync(folder, away);
      yield* first.startDelivery("t1", 1, {
        to: "result",
        work: { volume: "mount:usb", within: ".arroxy-t1" },
        files: [{ output: "media", parts: ["picture", "sound:en"], from: "out.mp4" }],
        fetched: { engine: "fixture", identity: "anonymous", formats: [] },
        at: 2,
        name: titleOnly("One"),
        record: {},
      });
      expect(yield* Queue.take(landed)).toBe("offline");
      expect(yield* first.delivering("t1")).toBe(true);
      expect(fs.existsSync(folder)).toBe(false);
      // A start with the drive still away keeps the record.
      yield* first.drain;
      const second = restart();
      second.onLanded((l) =>
        Queue.offer(landed, Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed"),
      );
      yield* second.resumeDeliveries;
      expect(yield* second.delivering("t1")).toBe(true);
      // Back, at another mount point.
      const moved = `${folder}-1`;
      fs.renameSync(away, moved);
      usb.state.at = moved;
      usb.state.mounted = true;
      yield* TestClock.adjust("30 seconds");
      expect(yield* Queue.take(landed)).toBe("delivered");
      expect(yield* second.delivering("t1")).toBe(false);
      expect(fs.readFileSync(path.join(moved, "One.mp4"), "utf8")).toBe("fetched");
      expect(fs.existsSync(folder)).toBe(false);
    }),
);

it.effect("a task that gives up while its drive is away keeps its journal for the drive", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt, usb } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* noLinks(crashing("rename", "before", attempt("t1")));
    usb.state.mounted = false;
    yield* library.abandon("t1");
    expect(yield* library.moving("t1")).toBe(true);
    expect(filesIn(folder)).toEqual(["One.mp4"]);
    // Back, where it was: the next start takes its placeholder back.
    usb.state.mounted = true;
    yield* library.settleOrphans;
    expect(yield* library.moving("t1")).toBe(false);
    expect(filesIn(folder)).toEqual([]);
  }),
);

// Bug: a file a delivery given up after its move left at its name was
// never adopted, though Library's `deliver` promises it: the next
// delivery of the same file saved a copy beside it as "One (2)".
it.effect("a file a given-up delivery left at its name is adopted by the next one", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt, deliver, work } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* crashing("link", "after", attempt("t1"));
    yield* library.abandon("t1");
    expect(filesIn(folder)).toEqual(["One.mp4"]);
    // The same file again, for a task of its own.
    yield* library.begin(making("t2"), 1);
    fs.mkdirSync(path.dirname(work("t2")), { recursive: true });
    fs.copyFileSync(work("t1"), work("t2"));
    const d = yield* deliver("t2");
    expect(d.files).toEqual([
      { output: "media", path: path.join(folder, "One.mp4"), renamed: false },
    ]);
    expect(filesIn(folder)).toEqual(["One.mp4"]);
    expect(fs.existsSync(work("t2"))).toBe(false);
    // A file that differs is never taken over.
    // The same size as the delivered file, so only its hash tells.
    fs.writeFileSync(path.join(folder, "Two.mp4"), "Fetched");
    yield* library.begin(making("t3", { item: { site: "fixture", id: "two", link: "x" } }), 1);
    const other = yield* deliver("t3", "Two");
    expect(path.basename(other.files[0]!.path)).toBe("Two (2).mp4");
  }),
);

// Removing a result takes all its files to the trash or names the
// one it couldn't, and only a result with no file left reads deleted.
it.effect(
  "removing a result sends its files to the trash, names one the trash refuses, and reads deleted once a second remove takes the rest",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, trash } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const media = path.join(folder, "One.mp4");
      const w = path.join(folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "en.srt"), "en");
      yield* library.deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
      ]);
      const subs = path.join(folder, "One.en.srt");
      const revision = (yield* library.resultRecord(d.result))!["revision"];
      trash.refuses = media;
      const refused = yield* library.removeResult(d.result, revision, false, 10);
      // The subtitles went, so the record the person reads again is another revision.
      expect(refused).toEqual({
        _tag: "refused",
        revision: expect.not.stringMatching(new RegExp(`^${revision}$`)),
        files: [{ path: media, why: "refused" }],
      });
      expect((yield* library.resultRecord(d.result))!["revision"]).toBe(
        (refused as { revision: string }).revision,
      );
      // The subtitles after it went; the media stayed, and the result isn't deleted.
      expect(fs.readdirSync(trash.at)).toEqual(["One.en.srt"]);
      expect(fs.existsSync(media)).toBe(true);
      expect(fs.existsSync(subs)).toBe(false);
      expect(yield* library.resultRecord(d.result)).toMatchObject({ state: "present" });
      trash.refuses = false;
      const removed = yield* library.removeResult(
        d.result,
        (refused as { revision: string }).revision,
        false,
        10,
      );
      expect(removed).toMatchObject({ _tag: "removed" });
      expect(fs.readdirSync(trash.at).sort()).toEqual(["One.en.srt", "One.mp4"]);
      const after = yield* library.resultRecord(d.result);
      expect(after).toMatchObject({
        state: "deleted",
        files: [{ state: "deleted" }, { state: "deleted" }],
      });
      expect(after!["revision"]).toBe((removed as { revision: string }).revision);
    }),
);

it.effect(
  "a remove sent at the revision read while a result's file was missing leaves the file once it is back, answering that the result changed",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, trash } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const media = path.join(folder, "One.mp4");
      const away = path.join(folder, "away.mp4");
      fs.renameSync(media, away);
      const seen = yield* library.resultRecord(d.result);
      expect(seen).toMatchObject({ state: "not_found" });
      // The person restores the file before the remove they pressed lands.
      fs.renameSync(away, media);
      const removed = yield* library.removeResult(d.result, seen!["revision"], false, 10);
      expect(removed).toMatchObject({ _tag: "changed_since" });
      expect(fs.existsSync(media)).toBe(true);
      expect(fs.existsSync(path.join(trash.at, "One.mp4"))).toBe(false);
      expect(yield* library.resultRecord(d.result)).toMatchObject({ state: "present" });
    }),
);

// A drive gone before or while its files go to the trash: a file still on
// it is named offline, never counted gone, and the result isn't deleted.
it.effect(
  "a result's file on a drive unplugged before or while the result is removed is named offline, touching nothing, and the result isn't deleted",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, trash, usb } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const media = path.join(folder, "One.mp4");
      // Unplugged before it starts, nothing is touched.
      usb.state.mounted = false;
      expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
        _tag: "refused",
        files: [{ path: media, why: "offline" }],
      });
      usb.state.mounted = true;
      expect(fs.existsSync(trash.at)).toBe(false);
      trash.refuses = true;
      trash.during = () => {
        usb.state.mounted = false;
      };
      expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
        _tag: "refused",
        files: [{ path: media, why: "offline" }],
      });
      usb.state.mounted = true;
      expect(yield* library.resultRecord(d.result)).toMatchObject({ state: "present" });
    }),
);

// Bug: a file whose drive went after the trash took it, between the check
// that the drive is there and the look at the file, read as not found: it was
// counted gone, and the result deleted with its file still on the drive.
it.effect(
  "a result's file whose drive goes as it is checked after the trash is named offline",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, usb, trash } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const media = path.join(folder, "One.mp4");
      // The first look is the removal's own check of the result; the drive
      // goes before the second, the look after the file went to the trash.
      usb.beforePresent.push(
        () => {},
        () => {
          fs.renameSync(folder, `${folder}.away`);
          usb.state.mounted = false;
        },
      );
      expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
        _tag: "refused",
        files: [{ path: media, why: "offline" }],
      });
      expect(fs.readdirSync(trash.at)).toEqual(["One.mp4"]);
      fs.renameSync(`${folder}.away`, folder);
      usb.state.mounted = true;
      expect(yield* library.resultRecord(d.result)).not.toMatchObject({ state: "deleted" });
    }),
);

// Where a drive has no trash, its files are deleted for good only
// while every one is still as Arroxy made it, in size and modified time;
// one the user changed stays, named, and nothing is deleted.
it.effect(
  "removing a result from a drive with no trash deletes its files for good only while none changed in size or modified time or can't be read",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, trash } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const w = path.join(folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "en.srt"), "en");
      yield* library.deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
      ]);
      const media = path.join(folder, "One.mp4");
      const subs = path.join(folder, "One.en.srt");
      const made = fs.statSync(media);
      trash.none = true;
      const refusedFor = Effect.gen(function* () {
        expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
          _tag: "refused",
          files: [{ path: media, why: "changed" }],
        });
        expect(fs.existsSync(subs)).toBe(true);
      });
      // Its modified time alone changed.
      fs.utimesSync(media, made.atime, new Date(made.mtimeMs + 60_000));
      yield* refusedFor;
      // Its size alone changed.
      fs.writeFileSync(media, "the user's own edit");
      fs.utimesSync(media, made.atime, made.mtime);
      yield* refusedFor;
      expect(fs.readFileSync(media, "utf8")).toBe("the user's own edit");
      // A size and time the drive won't read are never taken as
      // unchanged: every file stays, named.
      fs.writeFileSync(media, "fetched");
      fs.utimesSync(media, made.atime, made.mtime);
      trash.unreadable = true;
      expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
        _tag: "refused",
        files: [
          { path: media, why: "changed" },
          { path: subs, why: "changed" },
        ],
      });
      expect([fs.existsSync(media), fs.existsSync(subs)]).toEqual([true, true]);
      // Nor while the drive gives no answer for them: they are offline.
      trash.offline = true;
      expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
        _tag: "refused",
        files: [
          { path: media, why: "offline" },
          { path: subs, why: "offline" },
        ],
      });
      trash.unreadable = false;
      trash.offline = false;
      expect([fs.existsSync(media), fs.existsSync(subs)]).toEqual([true, true]);
      // The user moves their file away: the rest goes for good, not to a trash.
      fs.renameSync(media, path.join(folder, "Mine.mp4"));
      expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
        _tag: "removed",
      });
      expect(fs.existsSync(subs)).toBe(false);
      expect(fs.existsSync(trash.at)).toBe(false);
      expect(yield* library.resultRecord(d.result)).toMatchObject({ state: "deleted" });
    }),
);

// Each file delivered from the internet is marked so, with its
// item's link, as a browser marks its downloads, so the OS warns before
// running a program from it; one from the user's own disk isn't.
it.effect(
  "marks each delivered file as downloaded from its item's link, and none of a file from disk",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, trash } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const w = path.join(folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "en.srt"), "en");
      yield* library.deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
      ]);
      expect(trash.marked).toEqual([
        [path.join(folder, "One.mp4"), "https://fixture.test/one"],
        [path.join(folder, "One.en.srt"), "https://fixture.test/one"],
      ]);
      trash.marked.length = 0;
      yield* library.begin(
        making("t2", {
          item: { site: "local", id: "two", link: "file:///films/Two.mp4" },
          catalog: { title: "Two" },
        }),
        1,
      );
      yield* deliver("t2", "Two");
      expect(trash.marked).toEqual([]);
    }),
);

// A replace a crash cut short is finished before its result is removed,
// so the file it puts in place goes to the trash too, and none turns up
// in the folder after.
it.effect(
  "removing a result first finishes a replace a crash cut short, and trashes the file it put in place",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, folder, trash } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const from = path.join(folder, ".arroxy-t1", "media.mkv");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "remade");
      yield* crashAtHash(old, library.replace("t1", d.result, { from, ext: "mkv" }, reworked));
      expect(yield* library.removeResult(d.result, undefined, false, 10)).toMatchObject({
        _tag: "removed",
      });
      expect(yield* library.settleReplacing()).toEqual([]);
      expect(fs.readdirSync(folder).filter((n) => n.startsWith("One"))).toEqual([]);
      expect(fs.readdirSync(trash.at).sort()).toEqual(["One.mkv", "One.mp4"]);
    }),
);

// A rework cancelled after a crash put its remade file in place goes no
// further than the crash took it: the replace finishes, the records
// following that file.  But only while it is still Arroxy's; one the
// user changed meanwhile stays, and the old file too.
it.effect(
  "a rework cancelled after a crash put its remade file in place finishes the replace, or leaves both files once the user changed that one",
  () =>
    Effect.gen(function* () {
      // `edit`: what the user saves over the remade file while Arroxy is
      // down, the same length as it, so only the hash tells them apart.
      for (const edit of [undefined, "edited"]) {
        const { library, making, deliver, folder, trash } = yield* setup;
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        const old = d.files[0]!.path;
        const remade = path.join(folder, "One.mkv");
        const from = path.join(folder, ".arroxy-t1", "media.mkv");
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.writeFileSync(from, "remade");
        // With no trash, the old file's hash is read again once the remade
        // one is in place: the crash comes there.
        trash.none = true;
        yield* crashAtHash(
          old,
          library.replace("t1", d.result, { from, ext: "mkv" }, reworked),
          () => fs.existsSync(remade),
        );
        if (edit !== undefined) fs.writeFileSync(remade, edit);
        yield* library.abandonWrites("t1");
        yield* library.settleReplacing();
        const read = (f: string) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "gone");
        expect({ remade: read(remade), old: read(old) }).toEqual(
          edit === undefined ? { remade: "remade", old: "gone" } : { remade: edit, old: "fetched" },
        );
        expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
          _tag: "ready",
          path: edit === undefined ? remade : old,
        });
      }
    }),
);

// A replace whose old file has left its place holds its result's only
// copy in the remade file: a failure after that keeps the file and the
// journal, for the next start to finish the records.
it.effect(
  "a replace that fails after the old file was deleted for good keeps the remade file, ends replaced, and the next start finishes its records",
  () =>
    Effect.gen(function* () {
      // What the drive fails to read once, at the next start, once the old
      // file is gone: the remade file's time, or whether the old file is
      // still there.
      for (const unread of ["remade", "old"] as const) {
        const { library, making, deliver, folder, trash, db } = yield* setup;
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        const old = d.files[0]!.path;
        const remade = path.join(folder, "One.mkv");
        const from = path.join(folder, ".arroxy-t1", "media.mkv");
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.writeFileSync(from, "remade");
        // A crash once the remade file is in place, as the test above.
        trash.none = true;
        yield* crashAtHash(
          old,
          library.replace("t1", d.result, { from, ext: "mkv" }, reworked),
          () => fs.existsSync(remade),
        );
        const file = unread === "remade" ? remade : old;
        let faults = 1;
        trash.unreadable = (f) => f === file && !fs.existsSync(old) && faults-- > 0;
        // Its rework ends as the journal will: the remade file in place.
        expect(yield* library.settleReplacing()).toEqual([
          { task: "t1", result: d.result, replaced: { _tag: "replaced", path: remade } },
        ]);
        expect([fs.existsSync(old), fs.existsSync(remade)]).toEqual([false, true]);
        expect(fs.readFileSync(remade, "utf8")).toBe("remade");
        expect(yield* db.sql`SELECT result FROM library_replacing`).toEqual([{ result: d.result }]);
        expect(yield* library.settleReplacing()).toEqual([
          { task: "t1", result: d.result, replaced: { _tag: "replaced", path: remade } },
        ]);
        expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
          _tag: "ready",
          path: remade,
          record: reworked,
        });
        expect(yield* db.sql`SELECT result FROM library_replacing`).toEqual([]);
      }
    }),
);

// The trash refusing the old file keeps it beside the remade one,
// which a failure after that, as the records follow, still says.
it.effect(
  "a replace that fails once the trash refused the old file ends replaced, naming the old file kept",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, folder, trash, db } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const remade = path.join(folder, "One.mkv");
      const from = path.join(folder, ".arroxy-t1", "media.mkv");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "remade");
      // A crash once the remade file is in place, as the tests above.
      trash.none = true;
      yield* crashAtHash(old, library.replace("t1", d.result, { from, ext: "mkv" }, reworked), () =>
        fs.existsSync(remade),
      );
      // At the next start the trash refuses the old file, and the drive
      // fails the second read of the remade file, for its time.
      trash.none = false;
      trash.refuses = old;
      let reads = 0;
      trash.unreadable = (f) => f === remade && ++reads === 2;
      expect(yield* library.settleReplacing()).toEqual([
        { task: "t1", result: d.result, replaced: { _tag: "replaced", path: remade, kept: old } },
      ]);
      expect([fs.existsSync(old), fs.existsSync(remade)]).toEqual([true, true]);
      expect(yield* db.sql`SELECT result FROM library_replacing`).toEqual([{ result: d.result }]);
    }),
);

// A later rework of a result whose earlier replace, its rework ended, is in
// place but unfinished waits for it, never journaling over it: the records
// still name the old file, and the earlier replace would never finish.
it.effect(
  "a rework of a result whose earlier replace is in place but unfinished answers a growing hold, and the next start finishes that replace keeping the second rework's remade file",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, folder, trash, db } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const remade = path.join(folder, "One.mkv");
      const from = path.join(folder, ".arroxy-t1", "media.mkv");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "remade");
      trash.none = true;
      yield* crashAtHash(old, library.replace("t1", d.result, { from, ext: "mkv" }, reworked), () =>
        fs.existsSync(remade),
      );
      // Its rework ends, and the drive fails the replace's second read of
      // the remade file, for its time: the journal stays, revoked.
      let reads = 0;
      trash.unreadable = (f) => f === remade && ++reads === 2;
      yield* yield* library.abandonWrites("t1");
      trash.unreadable = false;
      expect(yield* db.sql`SELECT result FROM library_replacing`).toEqual([{ result: d.result }]);
      // A pass writes its remade file at the same place each time.
      const again = from;
      fs.writeFileSync(again, "remade again");
      reads = 0;
      trash.unreadable = (f) => f === remade && ++reads === 2;
      const wait = (h: unknown) => {
        const hold = (h as { hold: { since: number; until: number } }).hold;
        return hold.until - hold.since;
      };
      const first = yield* library.replace("t1", d.result, { from: again, ext: "mkv" }, reworked);
      expect(first).toMatchObject({
        _tag: "hold",
        hold: { code: "replace_unfinished", params: {} },
      });
      // Each recheck waits twice as long, so a file that never reads isn't hashed forever.
      reads = 0;
      const second = yield* library.replace("t1", d.result, { from: again, ext: "mkv" }, reworked);
      expect(wait(second)).toBe(2 * wait(first));
      trash.unreadable = false;
      expect(fs.readFileSync(again, "utf8")).toBe("remade again");
      expect(yield* library.settleReplacing(new Set([d.result]))).toEqual([]);
      expect(fs.readFileSync(again, "utf8")).toBe("remade again");
      expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
        _tag: "ready",
        path: remade,
        record: reworked,
      });
    }),
);

// The OS refusing to remove `file`, as Windows does one another program
// holds open; every other removal goes through.  Hand-written, modeled on
// Node's EPERM from unlink.
const unremovable = <A, E, R>(file: string, body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const real = nodeFs.promises.rm;
      nodeFs.promises.rm = async (p, options) => {
        if (p === file)
          throw Object.assign(new Error(`EPERM: operation not permitted, unlink '${file}'`), {
            code: "EPERM",
            path: file,
          });
        return real(p, options);
      };
      return real;
    }),
    () => body,
    (real) => Effect.sync(() => void (nodeFs.promises.rm = real)),
  );

// Bug: a placeholder the OS wouldn't remove failed the whole start.
it.effect("at start, a placeholder the OS won't remove is left, and the rest are settled", () =>
  Effect.gen(function* () {
    const { library, folder, making, attempt } = yield* setup;
    const two = { site: "fixture", id: "two", link: "https://fixture.test/two" };
    yield* library.begin(making("t1"), 1);
    yield* library.begin(making("t2", { item: two, catalog: { title: "Two" } }), 1);
    yield* noLinks(crashing("rename", "before", attempt("t1")));
    yield* noLinks(crashing("rename", "before", attempt("t2", "Two")));
    // Each task ended, as a crash leaves it, before its placeholder went.
    yield* library.abandonWrites("t1");
    yield* library.abandonWrites("t2");
    expect(filesIn(folder)).toEqual(["One.mp4", "Two.mp4"]);
    yield* unremovable(path.join(folder, "One.mp4"), library.settleOrphans);
    expect(filesIn(folder)).toEqual(["One.mp4"]);
  }),
);

// Bug: `begin` had only the epoch's own result as the task's, so a Retry
// for one extra ended as a duplicate of its own result, or, downloading
// again or as a part copy, fetched the whole media again.
it.effect("a restarted task's earlier result is its own, until Download again", () =>
  Effect.gen(function* () {
    const { library, making, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const { result } = yield* deliver("t1");
    const own = { _tag: "had", result, own: true, present: true };
    expect(yield* library.begin(making("t1", { epoch: 2 }), 3)).toEqual(own);
    expect(yield* library.begin(making("t1", { epoch: 3, duplicates: "again" }), 4)).toEqual(own);
    // Download again's epoch: what the task made before is another copy.
    expect(
      yield* library.begin(making("t1", { epoch: 4, ownFrom: 4, duplicates: "again" }), 5),
    ).toMatchObject({ _tag: "started" });
    // A part copy is never had, but by the task that made it.
    yield* library.begin(making("t2", { partCopy: true, duplicates: "again" }), 6);
    const copy = yield* deliver("t2", "One part");
    expect(yield* library.begin(making("t2", { epoch: 2, partCopy: true }), 7)).toEqual({
      ...own,
      result: copy.result,
    });
  }),
);

// Bug: `begin` checked a result's files with `existsSync` alone, so a
// result on an unplugged drive read as gone and was downloaded again.
it.effect("a result on an unplugged drive is had, offline, never downloaded again", () =>
  Effect.gen(function* () {
    const { library, folder, making, deliver, usb } = yield* setupOn();
    yield* library.begin(making("t1"), 1);
    yield* deliver("t1");
    usb.state.mounted = false;
    fs.renameSync(folder, `${folder}-unplugged`);
    usb.looked.length = 0;
    expect(yield* library.begin(making("t2"), 3)).toMatchObject({
      _tag: "had",
      present: false,
    });
    expect(yield* library.state({ site: "fixture", id: "one" }, "video")).toEqual({
      state: "offline",
      gone: false,
    });
    // Its path is never read while its volume isn't mounted: a share's
    // automounter could hang on it.
    expect(usb.looked).toEqual([]);
  }),
);

// Bug: a file's path was kept whole, so a share mounted again at another
// path read as not found.
it.effect("a result on a share mounted again elsewhere is still present, at its new path", () =>
  Effect.gen(function* () {
    const { library, folder, making, deliver, usb } = yield* setupOn();
    yield* library.begin(making("t1"), 1);
    const { result } = yield* deliver("t1");
    const moved = `${folder}-1`;
    fs.renameSync(folder, moved);
    usb.state.at = moved;
    expect(yield* library.state({ site: "fixture", id: "one" }, "video")).toMatchObject({
      state: "present",
    });
    expect((yield* library.filesOf(result)).map((f) => f.path)).toEqual([
      path.join(moved, "One.mp4"),
    ]);
  }),
);

// Bug: a folder under its drive's old mount point stayed offline for good
// while the drive was mounted elsewhere.
it.effect(
  "a folder choice on a drive mounted again elsewhere is made and delivered there, a list's too, which its list's folder names",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, usb } = yield* setupOn();
      const moved = `${folder}-1`;
      usb.state.at = moved;
      const music = path.join(folder, "Music");
      const list = { site: "fixture", id: "L" };
      yield* library.noteList(
        list,
        { link: "https://fixture.test/list/L", kind: "playlist", newestFirst: false, title: "L" },
        1,
      );
      expect(
        yield* library.beginList(
          {
            list,
            libraryType: "general",
            folder: music,
            under: titleOnly("L"),
          },
          1,
        ),
      ).toMatchObject({
        _tag: "ready",
        where: path.join(moved, "Music"),
        dir: path.join(moved, "Music", "L"),
      });
      expect(yield* library.begin(making("t1", { folder: music }), 1)).toMatchObject({
        _tag: "started",
        folder: music,
        where: path.join(moved, "Music"),
      });
      const { result } = yield* deliver("t1");
      expect((yield* library.filesOf(result)).map((f) => f.path)).toEqual([
        path.join(moved, "Music", "One.mp4"),
      ]);
      expect(fs.existsSync(folder)).toBe(false);
      // The list's folder, as its item record names it, is where it went.
      expect(yield* library.listFolders(list)).toEqual([
        { libraryType: "general", folder: path.join(moved, "Music", "L") },
      ]);
    }),
);

// Bug: a data folder moved to another OS joined a list's folder recorded
// there in this OS's style, `\Users\…` on Windows for a Mac's, which is
// no path the contract takes, so the list's read failed.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  { system: "macOS", folder: "/Users/ana/Movies", kept: "/Users/ana/Movies/Show" },
  { system: "Windows", folder: "C:\\Users\\ana\\Videos", kept: "C:\\Users\\ana\\Videos\\Show" },
])("a list's folder recorded on $system is named as that OS names it", ({ folder, kept }) =>
  Effect.gen(function* () {
    const { library, db } = yield* setup;
    const list = { site: "fixture", id: "L" };
    yield* library.noteList(
      list,
      { link: "https://fixture.test/list/L", kind: "playlist", newestFirst: false, title: "L" },
      1,
    );
    yield* db.sql`INSERT INTO library_list_folders
      (list_site, list_id, library_type, folder, names, placed)
      VALUES ('fixture', 'L', 'general', ${folder}, '["Show"]', 1)`;
    expect(yield* library.listFolders(list)).toEqual([{ libraryType: "general", folder: kept }]);
  }),
);

// Folder choices that differ only in case are one folder where the drive
// ignores case, and two where it tells them apart: the list keeps a row for
// each folder there is.
// How many folders a list is kept in after two folder choices that differ
// only in case, on a drive that does or does not ignore case, or can't say.
const foldersAfterCaseChoices = (folds: boolean | undefined) =>
  Effect.gen(function* () {
    const { library, folder } = yield* setup;
    const list = { site: "fixture", id: "L" };
    yield* library.noteList(
      list,
      { link: "https://fixture.test/list/L", kind: "playlist", newestFirst: false, title: "L" },
      1,
    );
    const place = (at: string, under: string) =>
      library.beginList({ list, libraryType: "general", folder: at, under: titleOnly(under) }, 1);
    const real = fileOps.foldsCase;
    fileOps.foldsCase = () => Promise.resolve(folds);
    return yield* Effect.gen(function* () {
      yield* place(path.join(folder, "Media"), "L");
      yield* place(path.join(folder, "MEDIA"), "L2");
      return (yield* library.listFolders(list)).length;
    }).pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, { foldsCase: real }))));
  });

it.effect(
  "a list's folder rows for folder choices that differ only in case are one on a drive that ignores case",
  () =>
    Effect.gen(function* () {
      expect(yield* foldersAfterCaseChoices(true)).toBe(1);
    }),
);

it.effect(
  "a list's folder rows for folder choices that differ only in case are two on a drive that tells the cases apart",
  () =>
    Effect.gen(function* () {
      expect(yield* foldersAfterCaseChoices(false)).toBe(2);
    }),
);

it.effect(
  "a list's folder rows for folder choices that differ only in case are two where the drive can't say",
  () =>
    Effect.gen(function* () {
      expect(yield* foldersAfterCaseChoices(undefined)).toBe(2);
    }),
);

// Bug: `begin` never read the duplicates choice.
it.effect("download again never answers had nor holds on another task's making", () =>
  Effect.gen(function* () {
    const { library, making, deliver } = yield* setupOn();
    yield* library.begin(making("t1"), 1);
    yield* deliver("t1");
    yield* library.begin(making("t2", { duplicates: "skip_present" }), 2);
    expect(yield* library.begin(making("t3", { duplicates: "again" }), 3)).toMatchObject({
      _tag: "started",
    });
  }),
);

// Bug: `begin` runs before each step that makes the main output, and
// judged duplicates every time, so a task past its first `begin` met a
// result another task downloading again made meanwhile, and threw its own
// download away as had.
it.effect("begin judges duplicates once per epoch; later only the task's own result", () =>
  Effect.gen(function* () {
    const { library, making, deliver } = yield* setupOn();
    yield* library.begin(making("t1"), 1);
    yield* library.begin(making("t2", { duplicates: "again" }), 2);
    yield* deliver("t2");
    expect(yield* library.begin(making("t1"), 3)).toMatchObject({ _tag: "started" });
    // Its own result, delivered before a crash, is still had.
    const { result } = yield* deliver("t1");
    expect(yield* library.begin(making("t1", { duplicates: "again" }), 5)).toEqual({
      _tag: "had",
      result,
      own: true,
      present: true,
    });
  }),
);

it.effect("skip what was ever had answers had for a result whose files are gone", () =>
  Effect.gen(function* () {
    const { library, making, deliver } = yield* setupOn();
    yield* library.begin(making("t1"), 1);
    const { result, files } = yield* deliver("t1");
    fs.rmSync(files[0]!.path);
    expect(yield* library.state({ site: "fixture", id: "one" }, "video")).toMatchObject({
      state: "not_found",
    });
    expect(yield* library.begin(making("t2", { duplicates: "skip_ever_had" }), 3)).toMatchObject({
      _tag: "had",
      result,
      present: false,
    });
    expect(yield* library.begin(making("t3"), 3)).toMatchObject({ _tag: "started" });
  }),
);

it.effect("download again after a result whose files weren't found names it, for the notice", () =>
  Effect.gen(function* () {
    const { library, making, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const { result, files } = yield* deliver("t1");
    fs.rmSync(files[0]!.path);
    expect(yield* library.begin(making("t2"), 3)).toMatchObject({
      _tag: "started",
      notFound: result,
    });
  }),
);

const named = renderName("{artist}/{title} [{id}]", { artist: "Band", title: "Song", id: "one" });
const fetchedBy = { engine: "fixture", identity: "anonymous", formats: [] };
// Two files of one result in a task's work folder: a picture and a second file.
const pair = (work: (task: string) => string, task: string) => {
  const w = path.dirname(work(task));
  fs.mkdirSync(w, { recursive: true });
  fs.writeFileSync(path.join(w, "a.mp4"), `picture of ${task}`);
  fs.writeFileSync(path.join(w, "b.mp4"), `more of ${task}`);
  return [
    { output: "media", parts: ["picture"], from: path.join(w, "a.mp4") },
    { output: "media", parts: ["sound:en"], from: path.join(w, "b.mp4"), suffix: " 2" },
  ];
};
const stemsOf = (d: Delivered) =>
  d._tag === "delivered"
    ? [...new Set(d.files.map((f) => path.basename(f.path).replace(/( 2)?\.mp4$/, "")))]
    : [];
// Counts the hashes a body takes.
const counting = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const real = fileOps.hash;
      const count = { n: 0 };
      fileOps.hash = (f) => {
        count.n++;
        return real(f);
      };
      return { real, count };
    }),
    ({ count }) => Effect.map(body, (a) => ({ a, hashes: count.n })),
    ({ real }) => Effect.sync(() => void (fileOps.hash = real)),
  );

// Bug: two deliveries at once chose one stem, then one numbered a single
// file past the other's while keeping the stem it chose.
it.effect("two deliveries at once into one folder each keep one stem for all their files", () =>
  Effect.gen(function* () {
    const { library, making, work } = yield* setup;
    yield* library.begin(making("t1", { name: named }), 1);
    yield* library.begin(making("t2", { name: named, duplicates: "again" }), 1);
    // The first delivers one file, the second two, which the first's name
    // clashes with only in part.
    const [one, two] = yield* Effect.all(
      [
        library.deliver("t1", pair(work, "t1").slice(0, 1), fetchedBy, 2, named),
        library.deliver("t2", pair(work, "t2"), fetchedBy, 2, named),
      ],
      { concurrency: 2 },
    );
    expect(stemsOf(one).length).toBe(1);
    expect(stemsOf(two).length).toBe(1);
    expect([...stemsOf(one), ...stemsOf(two)].sort()).toEqual(["Song [one]", "Song [one] (2)"]);
  }),
);

// Bug: a name taken after the group's stem was chosen numbered that one
// file alone; the stem itself is numbered, the files placed before it moved.
it.effect("a file's name taken during a delivery moves the whole group to a numbered stem", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* library.begin(making("t1", { name: named }), 1);
    const real = fileOps.link;
    fileOps.link = (from, dest) => {
      if (dest.endsWith("Song [one] 2.mp4")) fs.writeFileSync(dest, "someone else's");
      return real(from, dest);
    };
    const d = yield* library
      .deliver("t1", pair(work, "t1"), fetchedBy, 2, named)
      .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.link = real))));
    expect(d).toMatchObject({
      files: [
        { path: path.join(folder, "Band", "Song [one] (2).mp4"), renamed: true },
        { path: path.join(folder, "Band", "Song [one] (2) 2.mp4"), renamed: true },
      ],
    });
    expect(filesIn(path.join(folder, "Band"))).toEqual([
      "Song [one] (2) 2.mp4",
      "Song [one] (2).mp4",
      "Song [one] 2.mp4",
    ]);
    expect(fs.readFileSync(path.join(folder, "Band", "Song [one] 2.mp4"), "utf8")).toBe(
      "someone else's",
    );
  }),
);

// Bug: a delivery resumed after a crash forgot that its stored stem was
// shortened, and so its notice.
it.effect("a resumed delivery still says its name was shortened", () =>
  Effect.gen(function* () {
    const { library, making, work } = yield* setup;
    const long = renderName("{title} [{id}]", { title: "Ж".repeat(150), id: "one" });
    yield* library.begin(making("t1", { name: long }), 1);
    fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
    fs.writeFileSync(work("t1"), "fetched");
    const files = [{ output: "media", parts: ["picture", "sound:en"], from: work("t1") }];
    yield* crashing("link", "after", library.deliver("t1", files, fetchedBy, 2, long));
    const d = yield* library.deliver("t1", files, fetchedBy, 2, long);
    expect(d).toMatchObject({
      _tag: "delivered",
      shortened: expect.stringMatching(/^Ж+ \[one\]$/),
    });
  }),
);

// A whole path the volume refuses, though each of its names is short
// enough there, says nothing about the volume's names: the shortest name.
it.effect("a whole path refused as too long lowers no name limit", () =>
  Effect.gen(function* () {
    const { library, folder, making, usb, work } = yield* setup;
    const real = { link: fileOps.link, refuses: fileOps.refuses };
    fileOps.link = (from, dest) => {
      if (path.basename(dest) !== "one.mp4")
        throw Object.assign(new Error("too long"), { code: "ENAMETOOLONG" });
      return real.link(from, dest);
    };
    fileOps.refuses = () => false;
    const d = yield* Effect.gen(function* () {
      yield* library.begin(making("t1", { name: named }), 1);
      fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
      fs.writeFileSync(work("t1"), "fetched");
      return yield* library.deliver(
        "t1",
        [{ output: "media", parts: ["picture", "sound:en"], from: work("t1") }],
        fetchedBy,
        2,
        named,
      );
    }).pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, real))));
    expect(d).toMatchObject({ files: [{ path: path.join(folder, "one.mp4") }] });
    expect(usb.state.limit).toBeUndefined();
  }),
);

it.effect("begin fails path_too_long before making the folder when no name can fit", () =>
  Effect.gen(function* () {
    const { library, folder, making } = yield* setup;
    // Deeper than any OS's whole-path limit.
    const deep = path.join(folder, ...Array<string>(20).fill("d".repeat(250)));
    const too = yield* library.begin(making("t1", { folder: deep, name: named }), 1);
    expect(too).toMatchObject({ _tag: "failed", failure: { code: "path_too_long" } });
    expect(fs.existsSync(folder)).toBe(false);
    expect(yield* library.begin(making("t2", { name: named }), 1)).toMatchObject({
      _tag: "started",
    });
  }),
);

// The deepest folder below the library's where `begin` places `named`, by
// bisection over its length, whatever the OS; a split's chapter files go one
// folder below the stem, so it needs more room (`split`).
const deepestFit = ({ library, folder, making }: Effect.Success<typeof setup>, split: boolean) =>
  Effect.gen(function* () {
    const deepOf = (length: number) =>
      path.join(
        folder,
        ...Array.from({ length: Math.ceil(length / 250) }, (_, i) =>
          "d".repeat(Math.min(250, length - i * 250)),
        ),
      );
    let [fits, fails] = [10, 5000];
    for (let n = 0; fails - fits > 1; n++) {
      const task = `${split ? "s" : "p"}${n}`;
      const r = yield* library.begin(
        making(task, {
          item: { site: "fixture", id: task, link: "https://fixture.test/p" },
          folder: deepOf(Math.floor((fits + fails) / 2)),
          name: named,
          ...(split ? { split: true as const } : {}),
        }),
        1,
      );
      if (r._tag === "failed") fails = Math.floor((fits + fails) / 2);
      else fits = Math.floor((fits + fails) / 2);
    }
    return deepOf(fits);
  });

// A split result's chapter files go one folder below its stem, so a folder
// whose stem fits the path alone leaves the chapters no room: it fails before
// the fetch, not after the whole video was split.
it.effect(
  "begin fails path_too_long for a split whose chapter files can't fit below its stem",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const edge = yield* deepestFit(s, false);
      expect(
        yield* s.library.begin(s.making("t2", { folder: edge, name: named, split: true }), 1),
      ).toMatchObject({ _tag: "failed", failure: { code: "path_too_long" } });
    }),
);

// The file's data is on its drive before a link or rename makes it the
// library's, so a power cut after the delivery leaves no short file.
it.effect("deliver flushes each work file to its drive before it is linked or renamed", () =>
  Effect.gen(function* () {
    const { library, making, work } = yield* setup;
    const calls: Array<string> = [];
    const real = { sync: fileOps.sync, link: fileOps.link, rename: fileOps.rename };
    fileOps.sync = (file) => {
      calls.push(`sync ${path.basename(file)}`);
      return real.sync(file);
    };
    fileOps.link = (from, dest) => {
      calls.push(`link ${path.basename(dest)}`);
      return real.link(from, dest);
    };
    fileOps.rename = (from, dest) => {
      calls.push(`rename ${path.basename(dest)}`);
      return real.rename(from, dest);
    };
    yield* Effect.gen(function* () {
      yield* library.begin(making("t1"), 1);
      fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
      fs.writeFileSync(work("t1"), "fetched");
      yield* library.deliver(
        "t1",
        [{ output: "media", parts: ["picture", "sound:en"], from: work("t1") }],
        fetchedBy,
        2,
        named,
      );
    }).pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, real))));
    const synced = calls.indexOf("sync out.mp4");
    expect(synced).toBeGreaterThanOrEqual(0);
    expect(calls.findIndex((c) => /^(link|rename) /.test(c))).toBeGreaterThan(synced);
  }),
);

// The files of one result share one stem, its folders made, and a later
// delivery whose name clashes, case aside, takes a numbered stem for all.
it.effect("deliver names every file of a result by one stem, numbered past a clash", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    const files = (task: string) => {
      const w = path.dirname(work(task));
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "a.mp4"), "picture");
      fs.writeFileSync(path.join(w, "b.mp4"), "more");
      return [
        { output: "media", parts: ["picture"], from: path.join(w, "a.mp4") },
        { output: "media", parts: ["sound:en"], from: path.join(w, "b.mp4"), suffix: " 2" },
      ];
    };
    const fetched = { engine: "fixture", identity: "anonymous", formats: [] };
    yield* library.begin(making("t1", { name: named }), 1);
    const one = yield* library.deliver("t1", files("t1"), fetched, 2, named);
    expect(one).toMatchObject({
      _tag: "delivered",
      files: [
        { path: path.join(folder, "Band", "Song [one].mp4"), renamed: false },
        { path: path.join(folder, "Band", "Song [one] 2.mp4"), renamed: false },
      ],
    });
    fs.writeFileSync(path.join(folder, "Band", "SONG [ONE] (2) 2.MP4"), "the user's");
    yield* library.begin(making("t2", { name: named, duplicates: "again" }), 3);
    const two = yield* library.deliver("t2", files("t2"), fetched, 4, named);
    expect(two).toMatchObject({
      files: [
        { path: path.join(folder, "Band", "Song [one] (3).mp4"), renamed: true },
        { path: path.join(folder, "Band", "Song [one] (3) 2.mp4"), renamed: true },
      ],
    });
  }),
);

// A volume whose names are shorter than 255 bytes, as eCryptfs's are:
// delivery learns its limit and fits again, never failing on length.
it.effect("a name the volume refuses as too long lowers its limit and is fitted again", () =>
  Effect.gen(function* () {
    const { library, making, usb, work } = yield* setup;
    const real = { link: fileOps.link, refuses: fileOps.refuses };
    fileOps.link = (from, dest) => {
      if (Buffer.byteLength(path.basename(dest)) > 143)
        throw Object.assign(new Error("too long"), { code: "ENAMETOOLONG" });
      return real.link(from, dest);
    };
    fileOps.refuses = (_dir, name) => Buffer.byteLength(name) > 143;
    try {
      const long = renderName("{title} [{id}]", { title: "Ж".repeat(150), id: "one" });
      yield* library.begin(making("t1", { name: long }), 1);
      fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
      fs.writeFileSync(work("t1"), "fetched");
      const { a: d, hashes } = yield* counting(
        library.deliver(
          "t1",
          [{ output: "media", parts: ["picture", "sound:en"], from: work("t1") }],
          { engine: "fixture", identity: "anonymous", formats: [] },
          2,
          long,
        ),
      );
      if (d._tag !== "delivered") return expect.fail(d._tag);
      // However many names it tried, the file was hashed once.
      expect(hashes).toBe(1);
      expect(Buffer.byteLength(path.basename(d.files[0]!.path))).toBeLessThanOrEqual(143);
      expect(d.files[0]!.path).toContain("[one].mp4");
      expect(d.shortened).toBeDefined();
      expect(usb.state.limit).toBeLessThan(255);
    } finally {
      Object.assign(fileOps, real);
    }
  }),
);

// A remade file in the work folder beside the delivered one, and the
// record a rework's pass reports with it.
const remake = (dir: string, ext = "mp4", content = "remade with subtitles") => {
  const from = path.join(dir, "work", "t1", `media.${ext}`);
  fs.mkdirSync(path.dirname(from), { recursive: true });
  fs.writeFileSync(from, content);
  return { from, ext };
};
const reworked = { embedded: { subtitles: [], chapters: true, tags: true, cover: false } };
// Runs a replace until it hashes `file`, then cuts it short there, as a
// crash would: its journal written, nothing moved yet.  `once`: only a hash
// of `file` from when it holds, such as the remade file being in place.
const crashAtHash = (
  file: string,
  replace: Effect.Effect<unknown, unknown>,
  once: () => boolean = () => true,
) =>
  Effect.gen(function* () {
    const real = fileOps.hash;
    const entered = Promise.withResolvers<void>();
    fileOps.hash = (f) => {
      if (f !== file || !once()) return real(f);
      entered.resolve();
      return new Promise<string>(() => {});
    };
    const fiber = yield* Effect.forkChild(replace);
    yield* Effect.promise(() => entered.promise);
    yield* Fiber.interrupt(fiber);
    fileOps.hash = real;
  });

// Rework's replace is journaled with both hashes before the file moves, so
// a crash between the journal and the rename is finished at the next start.
it.effect("replaces a result's file in place, finishing one a crash cut short", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const old = d.files[0]!.path;
    const made = remake(dir);
    yield* crashAtHash(old, library.replace("t1", d.result, made, reworked));
    expect(fs.readFileSync(old, "utf8")).toBe("fetched");
    expect(yield* library.settleReplacing()).toEqual([
      { task: "t1", result: d.result, replaced: { _tag: "replaced", path: old } },
    ]);
    expect(fs.readFileSync(old, "utf8")).toBe("remade with subtitles");
    expect(fs.existsSync(made.from)).toBe(false);
    const r = yield* library.reworkable(d.result, "t1");
    expect(r).toMatchObject({ _tag: "ready", path: old, record: reworked });
  }),
);

// Bug: `replace` renamed over the delivered file without comparing it with
// the hash Library recorded, so a file the user changed after the rework
// was sent, or while a crash held its journal, was overwritten.
it.effect("refuses a replace when the file changed since the rework was sent", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const old = d.files[0]!.path;
    // The same size, so only the whole hash tells.
    fs.writeFileSync(old, "edited!");
    const made = remake(dir);
    expect(yield* library.replace("t1", d.result, made, reworked)).toEqual({
      _tag: "refused",
      why: "changed",
    });
    expect(fs.readFileSync(old, "utf8")).toBe("edited!");
    expect(fs.existsSync(made.from)).toBe(false);
    expect(yield* library.settleReplacing()).toEqual([]);
    // One a crash cut short is dropped at start alike.
    fs.writeFileSync(old, "fetched");
    const again = remake(dir);
    yield* crashAtHash(old, library.replace("t1", d.result, again, reworked));
    fs.writeFileSync(old, "edited!");
    expect(yield* library.settleReplacing()).toEqual([
      { task: "t1", result: d.result, replaced: { _tag: "refused", why: "changed" } },
    ]);
    expect(fs.readFileSync(old, "utf8")).toBe("edited!");
    expect(fs.existsSync(again.from)).toBe(false);
  }),
);

// Bug: an error while a replace moved its file left the journal, and the
// start's settle, which died on the same error, took the daemon down at
// every start.
it.effect("a replace that can't move its file leaves the delivered one and no journal", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const old = d.files[0]!.path;
    const made = remake(dir);
    yield* crashAtHash(old, library.replace("t1", d.result, made, reworked));
    const rename = fileOps.rename;
    // An error no OS tries again, as a failing disk gives.
    fileOps.rename = () => {
      throw Object.assign(new Error("EIO: i/o error, rename"), { code: "EIO" });
    };
    const settled = yield* library
      .settleReplacing()
      .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.rename = rename))));
    expect(settled).toMatchObject([
      { replaced: { _tag: "failed", failure: { code: "engine_error" } } },
    ]);
    expect(yield* library.settleReplacing()).toEqual([]);
    expect(fs.readFileSync(old, "utf8")).toBe("fetched");
    expect(fs.existsSync(made.from)).toBe(false);
    expect(yield* library.reworkable(d.result, "t1")).toMatchObject({ _tag: "ready" });
  }),
);

// Bug: a replace read the new file's time from its place after the
// rename, so a drive unplugged right then failed the replace with the file
// already moved, its records keeping the old hash: a later rework refused
// the file as changed.
it.effect("a replace whose drive goes just after its file moved records the new file", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir, usb } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const old = d.files[0]!.path;
    const made = remake(dir);
    const away = path.join(dir, "away.mp4");
    const rename = fileOps.rename;
    fileOps.rename = async (from, to) => {
      await rename(from, to);
      fs.renameSync(to, away);
      usb.state.mounted = false;
    };
    const r = yield* library
      .replace("t1", d.result, made, reworked)
      .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.rename = rename))));
    expect(r).toEqual({ _tag: "replaced", path: old });
    fs.renameSync(away, old);
    usb.state.mounted = true;
    expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
      _tag: "ready",
      record: reworked,
    });
  }),
);

// A rework that keeps its container replaces the file at its own path: a
// failure once the remade file is there leaves the journal, so the next
// start records that file, never leaving the old file's hash and record on
// it, which would read as changed by the user.
it.effect(
  "a same-container rework that fails after its file went in place ends replaced, and the next start finishes its records with the remade file",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, dir, trash, db } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const made = remake(dir);
      // A crash just after the remade file is renamed over the old one.
      const rename = fileOps.rename;
      const entered = Promise.withResolvers<void>();
      fileOps.rename = async (from, to) => {
        await rename(from, to);
        entered.resolve();
        return new Promise<never>(() => {});
      };
      const fiber = yield* Effect.forkChild(library.replace("t1", d.result, made, reworked));
      yield* Effect.promise(() => entered.promise);
      yield* Fiber.interrupt(fiber);
      fileOps.rename = rename;
      // The next start reads the file twice, for its hash and then for its
      // time; the drive fails the second read.
      let reads = 0;
      trash.unreadable = (f) => f === old && ++reads === 2;
      // Its rework ends as the journal will: the remade file in place.
      expect(yield* library.settleReplacing()).toEqual([
        { task: "t1", result: d.result, replaced: { _tag: "replaced", path: old } },
      ]);
      expect(fs.readFileSync(old, "utf8")).toBe("remade with subtitles");
      expect(yield* db.sql`SELECT result FROM library_replacing`).toEqual([{ result: d.result }]);
      expect(yield* library.settleReplacing()).toEqual([
        { task: "t1", result: d.result, replaced: { _tag: "replaced", path: old } },
      ]);
      expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
        _tag: "ready",
        path: old,
        record: reworked,
      });
    }),
);

// A delivery a quiet drive held up is Library's to finish, whatever became
// of its task: its record stays, and it tries again after a while.
it.effect("a delivery a quiet drive held up tries again on its own, and lands", () =>
  Effect.gen(function* () {
    const { library, folder, making, work, workIn } = yield* setup;
    yield* library.begin(making("t1"), 1);
    fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
    fs.writeFileSync(work("t1"), "fetched");
    const landed = yield* Queue.unbounded<string>();
    library.onLanded((l) =>
      Queue.offer(landed, Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed"),
    );
    yield* stuckAt("link", (answer) =>
      Effect.gen(function* () {
        yield* library.startDelivery("t1", 1, {
          to: "result",
          work: workIn("t1"),
          files: [{ output: "media", parts: ["picture", "sound:en"], from: "out.mp4" }],
          fetched: { engine: "fixture", identity: "anonymous", formats: [] },
          at: 2,
          name: titleOnly("One"),
          record: {},
        });
        expect(yield* Queue.take(landed)).toBe("offline");
        yield* answer();
      }),
    );
    yield* TestClock.adjust("30 seconds");
    expect(yield* Queue.take(landed)).toBe("delivered");
    expect(filesIn(folder)).toEqual(["One.mp4"]);
  }),
);

// Bug: a drive that answered again while the delivery it held up was still
// landing went unheard, so the delivery waited out its 30 s.
it.effect("a delivery a quiet drive held up tries again as soon as the drive answers", () =>
  Effect.gen(function* () {
    const { library, folder, making, work, workIn } = yield* setup;
    yield* library.begin(making("t1"), 1);
    fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
    fs.writeFileSync(work("t1"), "fetched");
    const landed = yield* Queue.unbounded<string>();
    yield* stuckAt("link", (answer) =>
      Effect.gen(function* () {
        // The drive answers while the outcome that it gave no answer is
        // still landing, before the delivery waits.
        library.onLanded((l) => {
          const tag = Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed";
          return Effect.andThen(
            tag === "offline" ? answer() : Effect.void,
            Queue.offer(landed, tag),
          );
        });
        yield* library.startDelivery("t1", 1, {
          to: "result",
          work: workIn("t1"),
          files: [{ output: "media", parts: ["picture", "sound:en"], from: "out.mp4" }],
          fetched: { engine: "fixture", identity: "anonymous", formats: [] },
          at: 2,
          name: titleOnly("One"),
          record: {},
        });
        expect(yield* Queue.take(landed)).toBe("offline");
        // No time passes: the drive answering is what lets it go.
        expect(yield* Queue.take(landed)).toBe("delivered");
      }),
    );
    expect(filesIn(folder)).toEqual(["One.mp4"]);
  }),
);

// Bug: the drive that held a delivery up answering woke both Library's own
// retry of it and the task's held step, which started it again; a second
// run started after the retry recorded the result found nothing being made
// and failed the task, which had been delivered.
it.effect(
  "a delivery started again while Library's own retry of it is landing starts no second run",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work, workIn } = yield* setup;
      yield* library.begin(making("t1"), 1);
      fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
      fs.writeFileSync(work("t1"), "fetched");
      const request = {
        to: "result",
        work: workIn("t1"),
        files: [{ output: "media", parts: ["picture", "sound:en"], from: "out.mp4" }],
        fetched: { engine: "fixture", identity: "anonymous", formats: [] },
        at: 2,
        name: titleOnly("One"),
        record: {},
      } as const;
      const landed = yield* Queue.unbounded<string>();
      // Whether Library carried a second run once the task's step started it.
      let startedAgain: boolean | undefined;
      library.onLanded((l) => {
        const tag = Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed";
        if (tag !== "delivered") return Queue.offer(landed, tag);
        return Effect.gen(function* () {
          yield* library.startDelivery("t1", 1, request);
          startedAgain = library.carrying("t1");
          yield* Queue.offer(landed, tag);
        });
      });
      yield* stuckAt("link", (answer) =>
        Effect.gen(function* () {
          yield* library.startDelivery("t1", 1, request);
          expect(yield* Queue.take(landed)).toBe("offline");
          yield* answer();
          expect(yield* Queue.take(landed)).toBe("delivered");
        }),
      );
      expect(startedAgain).toBe(false);
      expect(filesIn(folder)).toEqual(["One.mp4"]);
    }),
);

// A delivery whose work file is gone lands as missing; a start of the same
// epoch that its landing causes, as the task makes the file again and readies
// its delivery at once, runs and delivers, rather than being taken for the
// run whose outcome is landing.
it.effect("a delivery started again by its own missing outcome's landing runs and delivers", () =>
  Effect.gen(function* () {
    const { library, folder, making, work, workIn } = yield* setup;
    yield* library.begin(making("t1"), 1);
    fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
    const request = {
      to: "result",
      work: workIn("t1"),
      files: [{ output: "media", parts: ["picture", "sound:en"], from: "out.mp4" }],
      fetched: { engine: "fixture", identity: "anonymous", formats: [] },
      at: 2,
      name: titleOnly("One"),
      record: {},
    } as const;
    const landed = yield* Queue.unbounded<string>();
    library.onLanded((l) => {
      const tag = Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed";
      if (tag !== "missing") return Queue.offer(landed, tag);
      return Effect.gen(function* () {
        fs.writeFileSync(work("t1"), "fetched again");
        yield* library.startDelivery("t1", 1, request);
        yield* Queue.offer(landed, tag);
      });
    });
    yield* library.startDelivery("t1", 1, request);
    expect(yield* Queue.take(landed)).toBe("missing");
    expect(yield* Queue.take(landed)).toBe("delivered");
    expect(filesIn(folder)).toEqual(["One.mp4"]);
  }),
);

// Bug: a start for a new epoch, while an older epoch's record of a delivery a
// quiet drive held up was still there, took that record for its own and
// never journaled its request; its landing then deleted only its own epoch's
// record, so the older one stayed for Library to deliver again.
it.effect(
  "a delivery started for a new epoch replaces the older epoch's record of one held up",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, usb, work, workIn } = yield* setup;
      yield* library.begin(making("t1"), 1);
      fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
      fs.writeFileSync(work("t1"), "fetched");
      const request = {
        to: "result",
        work: workIn("t1"),
        files: [{ output: "media", parts: ["picture", "sound:en"], from: "out.mp4" }],
        fetched: { engine: "fixture", identity: "anonymous", formats: [] },
        at: 2,
        name: titleOnly("One"),
        record: {},
      } as const;
      const landed = yield* Queue.unbounded<string>();
      library.onLanded((l) =>
        Queue.offer(landed, `${Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed"} ${l.epoch}`),
      );
      // The first epoch's delivery is held up by its drive, which keeps its record.
      const away = `${folder}-away`;
      usb.state.mounted = false;
      fs.renameSync(folder, away);
      yield* library.startDelivery("t1", 1, request);
      expect(yield* Queue.take(landed)).toBe("offline 1");
      // The drive is back before Library's own retry looks, and the task,
      // started again for a new epoch, starts its delivery, which the drive
      // holds up again: Library's retry is of the new epoch's.  The mount
      // point the first delivery made on the disk beneath is in the drive's
      // way, as Windows holds a rename onto an existing folder.
      fs.rmSync(folder, { recursive: true, force: true });
      fs.renameSync(away, folder);
      usb.state.mounted = true;
      yield* stuckAt("link", (answer) =>
        Effect.gen(function* () {
          yield* library.startDelivery("t1", 2, request);
          expect(yield* Queue.take(landed)).toBe("offline 2");
          yield* answer();
          expect(yield* Queue.take(landed)).toBe("delivered 2");
        }),
      );
      expect(yield* library.delivering("t1")).toBe(false);
      expect(filesIn(folder)).toEqual(["One.mp4"]);
    }),
);

// A replace whose drive gives no answer keeps its journal: the remade file
// it moved is recorded once the drive answers, never dropped.
it.effect("a replace whose drive gives no answer is offline, and finished when it answers", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const old = d.files[0]!.path;
    yield* stuckAt("rename", (answer) =>
      Effect.gen(function* () {
        expect(yield* library.replace("t1", d.result, remake(dir), reworked)).toEqual({
          _tag: "offline",
        });
        yield* answer();
      }),
    );
    expect(yield* library.settleReplacing()).toEqual([
      { task: "t1", result: d.result, replaced: { _tag: "replaced", path: old } },
    ]);
    expect(fs.readFileSync(old, "utf8")).toBe("remade with subtitles");
    expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
      _tag: "ready",
      record: reworked,
    });
  }),
);

// Bug: `settleReplacing` read an unplugged volume's files as gone and
// dropped the journal.
it.effect("leaves a replace alone while its volume is unplugged, and finishes it after", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir, usb, folder } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const old = d.files[0]!.path;
    // The work folder beside the file, on its volume.
    const from = path.join(folder, ".arroxy-t1", "media.mp4");
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, "remade with subtitles");
    void dir;
    yield* crashAtHash(old, library.replace("t1", d.result, { from, ext: "mp4" }, reworked));
    usb.state.mounted = false;
    expect(yield* library.settleReplacing()).toEqual([
      { task: "t1", result: d.result, replaced: { _tag: "offline" } },
    ]);
    usb.state.mounted = true;
    expect(yield* library.settleReplacing()).toEqual([
      { task: "t1", result: d.result, replaced: { _tag: "replaced", path: old } },
    ]);
    expect(fs.readFileSync(old, "utf8")).toBe("remade with subtitles");
  }),
);

// Bug: a replace whose drive went after it read the volume, as it read the
// delivered file or its remade one, took the file for gone: it was refused
// as not found, or dropped as lost and the pass made again.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["before the delivered file is read", "same", "mp4"],
  ["after the delivered file is read", "same", "mp4"],
  ["after the delivered file is read", "other", "mkv"],
] as const)(
  "holds a replace for its drive when it goes %s, in the %s container, and finishes it after",
  ([when, , ext]) =>
    Effect.gen(function* () {
      const { library, making, deliver, usb, folder } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const from = path.join(folder, ".arroxy-t1", `media.${ext}`);
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "remade with subtitles");
      // Journaled, nothing moved yet.
      yield* crashAtHash(old, library.replace("t1", d.result, { from, ext }, reworked));
      const unplug = () => {
        fs.renameSync(folder, `${folder}.away`);
        usb.state.mounted = false;
      };
      const real = fileOps.hash;
      if (when === "before the delivered file is read") usb.afterFresh.push(unplug);
      else
        fileOps.hash = async (f, alive, digest) => {
          const hash = await real(f, alive, digest);
          if (f === old) {
            fileOps.hash = real;
            unplug();
          }
          return hash;
        };
      const first = yield* Effect.ensuring(
        library.settleReplacing(),
        Effect.sync(() => void (fileOps.hash = real)),
      );
      expect(first).toEqual([{ task: "t1", result: d.result, replaced: { _tag: "offline" } }]);
      fs.renameSync(`${folder}.away`, folder);
      usb.state.mounted = true;
      const dest = path.join(folder, `One.${ext}`);
      expect(yield* library.settleReplacing()).toEqual([
        { task: "t1", result: d.result, replaced: { _tag: "replaced", path: dest } },
      ]);
      expect(fs.readFileSync(dest, "utf8")).toBe("remade with subtitles");
      expect(fs.existsSync(from)).toBe(false);
    }),
);

// Bug: a replace whose drive went just after it read the volume, as it hashed
// the remade file, failed with the error Node gave for the missing file, which
// reads as a defect, rather than offline.
it.effect(
  "a replace whose drive goes as its remade file is hashed is offline, journaling nothing",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, usb, folder } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const from = path.join(folder, ".arroxy-t1", "media.mp4");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "remade with subtitles");
      usb.afterFresh.push(() => {
        fs.renameSync(folder, `${folder}.away`);
        usb.state.mounted = false;
      });
      expect(yield* library.replace("t1", d.result, { from, ext: "mp4" }, reworked)).toEqual({
        _tag: "offline",
      });
      fs.renameSync(`${folder}.away`, folder);
      usb.state.mounted = true;
      expect(yield* library.settleReplacing()).toEqual([]);
      expect(fs.readFileSync(old, "utf8")).toBe("fetched");
    }),
);

// A file missing from a drive that is still there is gone: holding for the
// drive would hold the replace for good.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["the delivered file", { _tag: "refused", why: "not_found" }],
  ["the remade file", { _tag: "lost" }],
] as const)(
  "a replace ends, never held for its drive, when %s is gone from a drive still there",
  ([gone, ended]) =>
    Effect.gen(function* () {
      const { library, making, deliver, folder } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const from = path.join(folder, ".arroxy-t1", "media.mp4");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "remade with subtitles");
      yield* crashAtHash(old, library.replace("t1", d.result, { from, ext: "mp4" }, reworked));
      fs.rmSync(gone === "the delivered file" ? old : from);
      expect(yield* library.settleReplacing()).toEqual([
        { task: "t1", result: d.result, replaced: ended },
      ]);
    }),
);

// Bug: a replace journaled the remade file's path from where its caller read
// the work folder, which just after a drive came back elsewhere was the old
// mount point, so the journal named a file that isn't there.  The remade file
// is named by its path within the volume, and found where it is mounted now.
it.effect("replaces with the remade file found where its volume is mounted now", () =>
  Effect.gen(function* () {
    const { library, making, deliver, usb, folder } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const moved = `${folder}-1`;
    fs.renameSync(folder, moved);
    usb.state.at = moved;
    const within = path.join(".arroxy-t1", "media.mp4");
    const fresh = path.join(moved, within);
    fs.mkdirSync(path.dirname(fresh), { recursive: true });
    fs.writeFileSync(fresh, "remade with subtitles");
    // The old mount point still holds a file of that name with other
    // content, as a stale read would find.
    const stale = path.join(folder, within);
    fs.mkdirSync(path.dirname(stale), { recursive: true });
    fs.writeFileSync(stale, "stale");
    expect(
      yield* library.raw.replace(
        "t1",
        d.result,
        { volume: "mount:usb", within, ext: "mp4" },
        reworked,
      ),
    ).toEqual({ _tag: "replaced", path: path.join(moved, "One.mp4") });
    expect(fs.readFileSync(path.join(moved, "One.mp4"), "utf8")).toBe("remade with subtitles");
    expect(fs.existsSync(fresh)).toBe(false);
    expect(fs.readFileSync(stale, "utf8")).toBe("stale");
  }),
);

// Bug: the journal outlived its rework, so a rework cancelled while its
// drive was unplugged replaced the user's file once the drive came back.
it.effect(
  "a rework that ended drops its replace waiting on an unplugged drive, unless it had",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, usb, folder } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const from = path.join(folder, ".arroxy-t1", "media.mp4");
      const journaled = (content: string) =>
        Effect.gen(function* () {
          fs.mkdirSync(path.dirname(from), { recursive: true });
          fs.writeFileSync(from, content);
          yield* crashAtHash(old, library.replace("t1", d.result, { from, ext: "mp4" }, reworked));
        });
      yield* journaled("remade, then cancelled");
      usb.state.mounted = false;
      yield* library.abandon("t1");
      expect(yield* library.settleReplacing()).toEqual([]);
      usb.state.mounted = true;
      expect(yield* library.settleReplacing()).toEqual([]);
      expect(fs.readFileSync(old, "utf8")).toBe("fetched");
      expect(fs.existsSync(from)).toBe(false);
      // Live, a later rework of the result replaces it with its own file.
      yield* journaled("remade, then cancelled");
      usb.state.mounted = false;
      yield* library.abandon("t1");
      usb.state.mounted = true;
      fs.writeFileSync(from, "remade again");
      expect(yield* library.replace("t1", d.result, { from, ext: "mp4" }, reworked)).toEqual({
        _tag: "replaced",
        path: old,
      });
      expect(fs.readFileSync(old, "utf8")).toBe("remade again");
      // A crash had already put the remade file in place: its records follow.
      yield* journaled("remade before the crash");
      fs.renameSync(from, old);
      usb.state.mounted = false;
      yield* library.abandon("t1");
      usb.state.mounted = true;
      expect(yield* library.settleReplacing()).toEqual([]);
      expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
        _tag: "ready",
        record: reworked,
      });
    }),
);

// A cancelled rework's replace, still journaled on an unplugged drive,
// never lets a later rework of the same result past it while the drive is
// away, and never holds one back once it is back.
it.effect("a later rework waits for a cancelled one's replace while its drive is unplugged", () =>
  Effect.gen(function* () {
    const { library, making, deliver, usb, folder } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const old = d.files[0]!.path;
    const from = path.join(folder, ".arroxy-t1", "media.mp4");
    const next = path.join(folder, ".arroxy-t1", "media again.mp4");
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, "remade, then cancelled");
    yield* crashAtHash(old, library.replace("t1", d.result, { from, ext: "mp4" }, reworked));
    usb.state.mounted = false;
    yield* library.abandon("t1");
    // Bug: one whose drive came back just after Library found the
    // cancelled journal offline went on past it, writing its own journal
    // over the cancelled one's.  It waits for the drive, as past a live one.
    let looks = 0;
    Object.defineProperty(usb.state, "mounted", {
      get: () => looks++ > 0,
      set: () => {},
      configurable: true,
    });
    fs.writeFileSync(next, "remade while unplugged");
    const waits = yield* library.replace("t1", d.result, { from: next, ext: "mp4" }, reworked);
    Object.defineProperty(usb.state, "mounted", {
      value: true,
      writable: true,
      configurable: true,
    });
    expect(waits).toEqual({ _tag: "offline" });
    expect(fs.readFileSync(old, "utf8")).toBe("fetched");
    // Back, it goes past one whose remade file can't be removed yet, as one
    // another program holds open on Windows, which a folder plays here.
    fs.rmSync(from);
    fs.mkdirSync(path.join(from, "held"), { recursive: true });
    fs.writeFileSync(next, "remade past the held one");
    expect(yield* library.replace("t1", d.result, { from: next, ext: "mp4" }, reworked)).toEqual({
      _tag: "replaced",
      path: old,
    });
    expect(fs.readFileSync(old, "utf8")).toBe("remade past the held one");
  }),
);

it.effect(
  "sends the old file to the trash on a container change, keeping it if refused, and deleting it where the drive has no trash",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, dir, folder, trash } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const one = yield* library.replace("t1", d.result, remake(dir, "mkv"), reworked);
      expect(one).toEqual({ _tag: "replaced", path: path.join(folder, "One.mkv") });
      expect(filesIn(folder)).toEqual(["One.mkv"]);
      expect(filesIn(trash.at)).toEqual(["One.mp4"]);
      // The trash refuses: the old file stays where it was, beside the new one.
      trash.refuses = true;
      const two = yield* library.replace("t1", d.result, remake(dir, "webm"), reworked);
      expect(two).toEqual({
        _tag: "replaced",
        path: path.join(folder, "One.webm"),
        kept: path.join(folder, "One.mkv"),
      });
      expect(filesIn(folder)).toEqual(["One.mkv", "One.webm"]);
      expect(yield* library.reworkable(d.result, "t1")).toMatchObject({
        path: path.join(folder, "One.webm"),
      });
      // No trash on the drive: the old file, still as Arroxy wrote it, goes for good.
      trash.refuses = false;
      trash.none = true;
      const three = yield* library.replace("t1", d.result, remake(dir, "avi"), reworked);
      expect(three).toEqual({ _tag: "replaced", path: path.join(folder, "One.avi") });
      expect(filesIn(folder)).toEqual(["One.avi", "One.mkv"]);
      expect(filesIn(trash.at)).toEqual(["One.mp4"]);
    }),
);

it.effect("changes the container on a drive without hard links, never replacing a file", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir, folder, trash } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    fs.writeFileSync(path.join(folder, "one.MKV"), "the user's");
    const r = yield* noLinks(library.replace("t1", d.result, remake(dir, "mkv"), reworked));
    expect(r).toEqual({ _tag: "replaced", path: path.join(folder, "One (2).mkv") });
    expect(fs.readFileSync(path.join(folder, "one.MKV"), "utf8")).toBe("the user's");
    expect(fs.readFileSync(path.join(folder, "One (2).mkv"), "utf8")).toBe("remade with subtitles");
    expect(filesIn(trash.at)).toEqual(["One.mp4"]);
  }),
);

// Bug: `reworkable` hashed the whole file on every send, a dry run's too.
it.effect("tells a changed file by its size and time, hashing nothing, for its own task", () =>
  Effect.gen(function* () {
    const { library, making, deliver } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const file = d.files[0]!.path;
    const { a, hashes } = yield* counting(library.reworkable(d.result, "t1"));
    expect(a).toMatchObject({ _tag: "ready", path: file });
    expect(hashes).toBe(0);
    expect(yield* library.reworkable(d.result, "t2")).toEqual({
      _tag: "refused",
      why: "other_task",
    });
    fs.utimesSync(file, new Date(2020, 0, 1), new Date(2020, 0, 1));
    expect(yield* library.reworkable(d.result, "t1")).toEqual({ _tag: "refused", why: "changed" });
  }),
);

// An extra whose drive gives no answer is not made for now, its move
// journaled; the next delivery of it finds it at its name.  Whether the
// call that met it was on its folder or on its file in the hidden work
// folder, the reason names its folder.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["while it is moved", "link"],
  ["when it is read in its work folder", "hash"],
] as const)(
  "an extra whose drive gives no answer %s is not made, its folder offline, and the next try keeps its name",
  ([, op]) =>
    Effect.gen(function* () {
      const { library, making, deliver, folder } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const w = path.join(folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "a.srt"), "en");
      const extra = [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "a.srt"), tag: "en" },
      ];
      yield* stuckAt(op, (answer) =>
        Effect.gen(function* () {
          expect(yield* library.deliverBeside("t1", d.result, extra)).toMatchObject({
            files: [],
            notMade: [
              {
                from: path.join(w, "a.srt"),
                reason: { code: "folder_offline", params: { path: folder } },
              },
            ],
          });
          yield* answer();
        }),
      );
      expect(yield* library.deliverBeside("t1", d.result, extra)).toMatchObject({
        files: [{ path: path.join(folder, "One.en.srt"), renamed: false }],
      });
      expect(filesIn(folder)).toEqual([".arroxy-t1", "One.en.srt", "One.mp4"]);
    }),
);

// An extra delivered beside a result after a remade file took a numbered
// name: later files pair with the media's name as it is now.
// Bug: `deliverBeside` named them by the stem recorded at delivery.
it.effect("delivers an extra beside the media's current name, its tag cut to fit", () =>
  Effect.gen(function* () {
    const { library, making, deliver, dir, folder } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    fs.writeFileSync(path.join(folder, "One.mkv"), "the user's");
    yield* library.replace("t1", d.result, remake(dir, "mkv"), reworked);
    const w = path.join(folder, ".arroxy-t1");
    fs.mkdirSync(w, { recursive: true });
    fs.writeFileSync(path.join(w, "a.srt"), "en");
    fs.writeFileSync(path.join(w, "b.srt"), "long");
    const long = `en-x-${"a".repeat(30)}`;
    const beside = yield* library.deliverBeside("t1", d.result, [
      { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "a.srt"), tag: "en" },
      { output: "subtitles", parts: [`subtitle:${long}`], from: path.join(w, "b.srt"), tag: long },
    ]);
    expect(beside).toMatchObject({
      _tag: "delivered",
      files: [
        { path: path.join(folder, "One (2).en.srt") },
        { path: path.join(folder, "One (2).en (2).srt") },
      ],
    });
  }),
);

// Bug: a later extra's name the volume refused killed the delivery, and
// with it the task.
it.effect("an extra whose name the volume refuses beside a result is not made, the rest go", () =>
  Effect.gen(function* () {
    const { library, making, deliver, folder } = yield* setup;
    yield* library.begin(making("t1"), 1);
    const d = yield* deliver("t1");
    const w = path.join(folder, ".arroxy-t1");
    fs.mkdirSync(w, { recursive: true });
    fs.writeFileSync(path.join(w, "a.srt"), "en");
    fs.writeFileSync(path.join(w, "d.txt"), "about");
    const real = { link: fileOps.link, refuses: fileOps.refuses };
    fileOps.link = (from, dest) => {
      if (dest.endsWith(".srt"))
        throw Object.assign(new Error("too long"), { code: "ENAMETOOLONG" });
      return real.link(from, dest);
    };
    const beside = yield* library
      .deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "a.srt"), tag: "en" },
        {
          output: "description",
          parts: [],
          from: path.join(w, "d.txt"),
          suffix: ".description",
          ext: "txt",
        },
      ])
      .pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, real))));
    expect(beside).toEqual({
      _tag: "delivered",
      result: d.result,
      files: [
        { output: "description", path: path.join(folder, "One.description.txt"), renamed: false },
      ],
      notMade: [
        {
          from: path.join(w, "a.srt"),
          reason: { code: "path_too_long", params: { path: folder } },
        },
      ],
    });
  }),
);

// Bug: an extra made in a work folder on another volume than its result
// failed its move beside it with EXDEV, which killed the task.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["its placeholder goes with its reservation", false],
  ["even when the OS won't remove its placeholder, which stays", true],
] as const)(
  "an extra that can't cross to its result's volume is not made, with the error: %s",
  ([, stuck]) =>
    Effect.gen(function* () {
      const { library, making, deliver, folder } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const w = path.join(folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "a.srt"), "en");
      const rename = fileOps.rename;
      fileOps.rename = () => {
        throw Object.assign(new Error("cross-device link"), { code: "EXDEV" });
      };
      const placeholder = path.join(folder, "One.en.srt");
      const move = noLinks(
        library.deliverBeside("t1", d.result, [
          { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "a.srt"), tag: "en" },
        ]),
      );
      const beside = yield* (stuck ? unremovable(placeholder, move) : move).pipe(
        Effect.ensuring(Effect.sync(() => void (fileOps.rename = rename))),
      );
      expect(beside).toMatchObject({
        files: [],
        notMade: [{ reason: { code: "engine_error", params: { engine: "arroxy" } } }],
      });
      expect(filesIn(folder)).toEqual(
        stuck ? [".arroxy-t1", "One.en.srt", "One.mp4"] : [".arroxy-t1", "One.mp4"],
      );
    }),
);

// ---- A list's folder and its `.m3u` (ARCHITECTURE.md, Lists, "Library
// keeps every list a task found"; library.ts, "A list's folder, its own
// files and its `.m3u`").

const five = { site: "fixture", id: "five" };
const other = { site: "fixture", id: "other" };
// A list Library recorded, with one item entry per id, places 1, 2, …;
// `durations` in ms, as listings give them.
const listed = (
  library: Effect.Success<typeof setup>["library"],
  list: { readonly site: string; readonly id: string },
  title: string,
  ids: ReadonlyArray<string>,
  durations: ReadonlyArray<number | undefined> = [],
) =>
  Effect.gen(function* () {
    yield* library.noteList(
      list,
      { link: `https://fixture.test/list/${list.id}`, kind: "playlist", newestFirst: false, title },
      1,
    );
    yield* library.noteEntries(
      list,
      ids.map((id, i) => ({
        leadsTo: { site: "fixture", id },
        isList: false,
        position: i + 1,
        title: `Title ${id}`,
        ...(durations[i] === undefined ? {} : { duration: durations[i] }),
      })),
      1,
      { id: `listing of ${list.id}`, fromTop: true },
    );
  });
// An entry's making: its item, the list it lands under, its folder's levels
// rendered as the planner renders `{list}`, and the list whose playlist it joins.
const entryOf = (
  making: (task: string, m?: Partial<Making>) => Making,
  task: string,
  id: string,
  list: { readonly site: string; readonly id: string },
  shownAs: string,
  more: Partial<Making> = {},
) =>
  making(task, {
    item: { site: "fixture", id, link: `https://fixture.test/item/${id}` },
    catalog: { title: `Title ${id}` },
    name: titleOnly(`Title ${id}`),
    lists: {
      origin: [list],
      under: { list, name: [{ text: shownAs, field: "list", state: "present" }] },
      playlist: { list },
    },
    ...more,
  });
const deliverEntry = (
  library: Effect.Success<typeof setup>["library"],
  work: (task: string) => string,
  task: string,
  id: string,
  name = titleOnly(`Title ${id}`),
) =>
  Effect.gen(function* () {
    const from = work(task);
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, `media of ${id}`);
    return yield* library.deliver(
      task,
      [{ output: "media", parts: ["picture", "sound:en"], from }],
      fetchedBy,
      2,
      name,
    );
  });

it.effect(
  "an entry lands under its list's folder, placed once, kept across a rename and a re-add",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* listed(library, five, "Five", ["a", "b"]);
      yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
      expect(yield* deliverEntry(library, work, "t1", "a")).toMatchObject({
        files: [{ path: path.join(folder, "Five", "Title a.mp4") }],
      });
      // The list renamed at its site: its next entry keeps the folder.
      yield* library.begin(entryOf(making, "t2", "b", five, "Renamed"), 1);
      expect(yield* deliverEntry(library, work, "t2", "b")).toMatchObject({
        files: [{ path: path.join(folder, "Five", "Title b.mp4") }],
      });
      // A re-add a year later, downloading again.
      yield* library.begin(
        entryOf(making, "t3", "a", five, "Renamed", { duplicates: "again", epoch: 1 }),
        3,
      );
      expect(yield* deliverEntry(library, work, "t3", "a")).toMatchObject({
        files: [{ path: path.join(folder, "Five", "Title a (2).mp4") }],
      });
    }),
);

it.effect("an entry's delivery records the library type its lists were first delivered under", () =>
  Effect.gen(function* () {
    const { library, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a", "b"]);
    expect(yield* library.listType(five)).toBeUndefined();
    yield* library.begin(entryOf(making, "t1", "a", five, "Five", { libraryType: "music" }), 1);
    yield* deliverEntry(library, work, "t1", "a");
    yield* library.begin(entryOf(making, "t2", "b", five, "Five", { libraryType: "courses" }), 1);
    yield* deliverEntry(library, work, "t2", "b");
    expect(yield* library.listType(five)).toBe("music");
  }),
);

it.effect("a list keeps a folder per library type, each placed by its first entry", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a"]);
    yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
    yield* deliverEntry(library, work, "t1", "a");
    yield* library.begin(
      entryOf(making, "t2", "a", five, "Renamed", { libraryType: "courses", duplicates: "again" }),
      2,
    );
    expect(yield* deliverEntry(library, work, "t2", "a")).toMatchObject({
      files: [{ path: path.join(folder, "Renamed", "Title a.mp4") }],
    });
  }),
);

it.effect("under another folder choice the list is placed anew", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a"]);
    yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
    yield* deliverEntry(library, work, "t1", "a");
    const elsewhere = path.join(folder, "elsewhere");
    yield* library.begin(
      entryOf(making, "t2", "a", five, "Renamed", { folder: elsewhere, duplicates: "again" }),
      2,
    );
    expect(yield* deliverEntry(library, work, "t2", "a")).toMatchObject({
      files: [{ path: path.join(elsewhere, "Renamed", "Title a.mp4") }],
    });
    // Its first folder stays the list's under the first folder choice.
    expect(
      yield* library.placeOf({
        folder,
        libraryType: "general",
        under: { list: five, name: titleOnly("Again") },
      }),
    ).toEqual({
      _tag: "fits",
      where: folder,
      dir: path.join(folder, "Five"),
      shown: [{ text: "Five" }],
    });
  }),
);

// Extended M3U as RFC 8216 defines its tags: `#EXTM3U` first (4.3.1.1),
// then per entry `#EXTINF:<duration in seconds>,<title>` (4.3.2.1) and its
// path, which players and media servers (VLC, Kodi, Jellyfin) read from
// the playlist's folder.  A length the listing didn't give is -1, the
// classic extended M3U's convention (Winamp's), not the RFC's.
const m3u = (...entries: ReadonlyArray<readonly [number, string, string]>) =>
  ["#EXTM3U", ...entries.flatMap(([s, title, file]) => [`#EXTINF:${s},${title}`, file]), ""].join(
    "\n",
  );

it.effect(
  "a list's .m3u lists its entries' files in number order, rewritten as each result is recorded, and written again where it was once deleted",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* listed(library, five, "Five", ["a", "b", "c"], [61_000, undefined, 3_400]);
      const playlist = path.join(folder, "Five", "Five.m3u");
      // The second entry first: the playlist holds only what the library has.
      yield* library.begin(entryOf(making, "t2", "b", five, "Five"), 1);
      yield* deliverEntry(library, work, "t2", "b");
      expect(fs.readFileSync(playlist, "utf8")).toBe(m3u([-1, "Title b", "Title b.mp4"]));
      yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
      yield* deliverEntry(library, work, "t1", "a");
      expect(fs.readFileSync(playlist, "utf8")).toBe(
        m3u([61, "Title a", "Title a.mp4"], [-1, "Title b", "Title b.mp4"]),
      );
      // Gone from the folder: written again where it was by the next result.
      fs.rmSync(playlist);
      yield* library.begin(entryOf(making, "t3", "c", five, "Five"), 1);
      yield* deliverEntry(library, work, "t3", "c");
      expect(fs.readFileSync(playlist, "utf8")).toBe(
        m3u(
          [61, "Title a", "Title a.mp4"],
          [-1, "Title b", "Title b.mp4"],
          [3, "Title c", "Title c.mp4"],
        ),
      );
    }),
);

// A list's own file's move cut short by a crash, the link made: the op
// does its work and never answers, and the delivery is interrupted there.
// What a crash leaves is put back (the source the interrupted cleanup
// removed), the start's sweep runs, and the next try (`next`) finds the
// file where it reached, once, with nothing of Arroxy's left beside it.
const cutAfterLink = <A, E>(
  body: Effect.Effect<A, E>,
  skip: number,
  next: Effect.Effect<unknown, unknown>,
  library: Effect.Success<typeof setup>["library"],
) =>
  Effect.gen(function* () {
    const real = fileOps.link;
    const reached = Promise.withResolvers<{ from: string; text: string }>();
    let calls = 0;
    fileOps.link = async (from: string, dest: string) => {
      if (++calls <= skip) return real(from, dest);
      const text = fs.readFileSync(from, "utf8");
      await real(from, dest);
      reached.resolve({ from, text });
      return new Promise(() => {});
    };
    const cut = yield* Effect.forkChild(body);
    const left = yield* Effect.promise(() => reached.promise);
    yield* Fiber.interrupt(cut);
    fileOps.link = real;
    if (!fs.existsSync(left.from)) fs.writeFileSync(left.from, left.text);
    yield* library.settleOrphans;
    yield* next;
  });

it.effect(
  "a crash during a list's playlist's move has it once, where it reached, at the next try",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* listed(library, five, "Five", ["a"]);
      yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
      // The media's move takes the first link; the playlist's, the next.  The
      // next try begins again, as Tasks does before each delivery, and finds
      // its own result.
      yield* cutAfterLink(
        deliverEntry(library, work, "t1", "a"),
        1,
        Effect.map(library.begin(entryOf(making, "t1", "a", five, "Five"), 2), (b) =>
          expect(b._tag).toBe("had"),
        ),
        library,
      );
      expect(filesIn(path.join(folder, "Five"))).toEqual(["Five.m3u", "Title a.mp4"]);
      expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe(
        m3u([-1, "Title a", "Title a.mp4"]),
      );
    }),
);

// A playlist's rewrite is marked with the result it lists, so a write
// the file system refused, or one its drive was unplugged for, is made at
// the next start, with no new result.
it.effect(
  "a list's .m3u left unwritten by a refused write or an offline drive is written at the next start",
  () =>
    Effect.gen(function* () {
      const { library, restart, folder, making, work, usb } = yield* setup;
      yield* listed(library, five, "Five", ["a", "b"]);
      const playlist = path.join(folder, "Five", "Five.m3u");
      yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
      const real = { createNew: fileOps.createNew, link: fileOps.link };
      fileOps.createNew = (p, text) =>
        p.endsWith(".m3u")
          ? Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES", syscall: "open" }))
          : real.createNew(p, text);
      yield* deliverEntry(library, work, "t1", "a").pipe(
        Effect.ensuring(Effect.sync(() => (fileOps.createNew = real.createNew))),
      );
      expect(filesIn(path.join(folder, "Five"))).toEqual(["Title a.mp4"]);
      yield* restart().writeDuePlaylists;
      expect(filesIn(path.join(folder, "Five"))).toEqual(["Five.m3u", "Title a.mp4"]);
      expect(fs.readFileSync(playlist, "utf8")).toBe(m3u([-1, "Title a", "Title a.mp4"]));
      // The drive goes as the next result's playlist is written: nothing
      // of it reads while the drive is away.
      yield* library.begin(entryOf(making, "t2", "b", five, "Five"), 1);
      fileOps.createNew = (p, text) => {
        if (!p.endsWith(".m3u")) return real.createNew(p, text);
        usb.state.mounted = false;
        // Hand-written, modeled on Node's EIO from open.
        return Promise.reject(Object.assign(new Error("EIO"), { code: "EIO", syscall: "open" }));
      };
      yield* deliverEntry(library, work, "t2", "b").pipe(
        Effect.ensuring(Effect.sync(() => (fileOps.createNew = real.createNew))),
      );
      expect(fs.readFileSync(playlist, "utf8")).toBe(m3u([-1, "Title a", "Title a.mp4"]));
      // Due while the drive is away: a start writes nothing, and keeps it due.
      yield* restart().writeDuePlaylists;
      expect(fs.readFileSync(playlist, "utf8")).toBe(m3u([-1, "Title a", "Title a.mp4"]));
      usb.state.mounted = true;
      yield* restart().writeDuePlaylists;
      expect(fs.readFileSync(playlist, "utf8")).toBe(
        m3u([-1, "Title a", "Title a.mp4"], [-1, "Title b", "Title b.mp4"]),
      );
    }),
);

// A result recorded while its list's playlist is being written is
// in the next write: the write clears only the marks it read.
it.effect("a result recorded while its list's .m3u is written is in it", () =>
  Effect.gen(function* () {
    const { library, folder, making, work, heard } = yield* setup;
    yield* listed(library, five, "Five", ["a", "b"]);
    yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
    yield* library.begin(entryOf(making, "t2", "b", five, "Five"), 1);
    const real = fileOps.createNew;
    const held = Promise.withResolvers<void>();
    const writing = Promise.withResolvers<void>();
    let writes = 0;
    fileOps.createNew = async (p, text) => {
      if (p.endsWith(".m3u") && ++writes === 1) {
        writing.resolve();
        await held.promise;
      }
      return real(p, text);
    };
    const first = yield* Effect.forkChild(deliverEntry(library, work, "t1", "a"));
    yield* Effect.promise(() => writing.promise);
    // Recorded while a's write runs, which its result's key says, its own
    // write then waiting for the list.
    heard.on = (k) => {
      if (k.startsWith("making:")) held.resolve();
    };
    const second = yield* Effect.forkChild(deliverEntry(library, work, "t2", "b"));
    yield* Fiber.join(first).pipe(Effect.ensuring(Effect.sync(() => (fileOps.createNew = real))));
    yield* Fiber.join(second);
    expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe(
      m3u([-1, "Title a", "Title a.mp4"], [-1, "Title b", "Title b.mp4"]),
    );
  }),
);

// Each list's playlists have a lock of their own, so a list whose
// rewrite is slow, as on a share, holds up no other list's delivery.
it.effect("a delivery waits for its own list's .m3u, never another list's", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a"]);
    yield* listed(library, other, "Other", ["b"]);
    yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
    yield* library.begin(entryOf(making, "t2", "b", other, "Other"), 1);
    const real = fileOps.createNew;
    const slow = Promise.withResolvers<void>();
    const writing = Promise.withResolvers<void>();
    fileOps.createNew = async (p, text) => {
      if (p.startsWith(path.join(folder, "Five")) && p.endsWith(".m3u")) {
        writing.resolve();
        await slow.promise;
      }
      return real(p, text);
    };
    const first = yield* Effect.forkChild(deliverEntry(library, work, "t1", "a"));
    yield* Effect.promise(() => writing.promise);
    yield* deliverEntry(library, work, "t2", "b").pipe(
      Effect.ensuring(
        Effect.sync(() => {
          fileOps.createNew = real;
          slow.resolve();
        }),
      ),
    );
    expect(fs.readFileSync(path.join(folder, "Other", "Other.m3u"), "utf8")).toBe(
      m3u([-1, "Title b", "Title b.mp4"]),
    );
    yield* Fiber.join(first);
    expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe(
      m3u([-1, "Title a", "Title a.mp4"]),
    );
  }),
);

it.effect("a list's .m3u holds a duplicate's file, wherever it is", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a"]);
    yield* listed(library, other, "Other", ["a"]);
    yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
    yield* deliverEntry(library, work, "t1", "a");
    // The same item as an entry of another list: had, its file listed there.
    expect(yield* library.begin(entryOf(making, "t2", "a", other, "Other"), 2)).toMatchObject({
      _tag: "had",
    });
    expect(fs.readFileSync(path.join(folder, "Other", "Other.m3u"), "utf8")).toBe(
      m3u([-1, "Title a", "../Five/Title a.mp4"]),
    );
  }),
);

it.effect("a list's second kind gets a playlist of its own, its kind in the name", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a"]);
    yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
    yield* deliverEntry(library, work, "t1", "a");
    yield* library.begin(entryOf(making, "t2", "a", five, "Five", { kind: "audio" }), 2);
    yield* deliverEntry(library, work, "t2", "a");
    expect(filesIn(path.join(folder, "Five"))).toEqual([
      "Five (audio).m3u",
      "Five.m3u",
      "Title a (2).mp4",
      "Title a.mp4",
    ]);
    expect(fs.readFileSync(path.join(folder, "Five", "Five (audio).m3u"), "utf8")).toBe(
      m3u([-1, "Title a", "Title a (2).mp4"]),
    );
    expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe(
      m3u([-1, "Title a", "Title a.mp4"]),
    );
  }),
);

// Which kind is the list's second is decided when each is first
// marked, so a first kind whose write waited keeps the plain name.
it.effect(
  "a list's first kind keeps the plain name though its playlist is written after the second's",
  () =>
    Effect.gen(function* () {
      const { library, restart, folder, making, work } = yield* setup;
      yield* listed(library, five, "Five", ["a"]);
      const real = fileOps.link;
      fileOps.link = (from, dest) =>
        path.basename(dest) === "Five.m3u"
          ? Promise.reject(Object.assign(new Error("EACCES"), { code: "EACCES", syscall: "link" }))
          : real(from, dest);
      yield* Effect.gen(function* () {
        yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
        yield* deliverEntry(library, work, "t1", "a");
        yield* library.begin(entryOf(making, "t2", "a", five, "Five", { kind: "audio" }), 2);
        yield* deliverEntry(library, work, "t2", "a");
      }).pipe(Effect.ensuring(Effect.sync(() => (fileOps.link = real))));
      yield* restart().writeDuePlaylists;
      expect(filesIn(path.join(folder, "Five"))).toEqual([
        "Five (audio).m3u",
        "Five.m3u",
        "Title a (2).mp4",
        "Title a.mp4",
      ]);
    }),
);

// A playlist name the volume refuses as too long teaches Library the
// volume's limit, as a delivery's does, and the next write fits a shorter
// one; a list whose every numbered name is someone else's file fails no
// delivery.
it.effect(
  "a list's .m3u name the volume refuses is fitted shorter at the next write, and one with no free name fails no delivery",
  () =>
    Effect.gen(function* () {
      const { library, restart, folder, making, work, usb } = yield* setup;
      // Short enough for a whole path on Windows, long enough for a volume
      // that takes 80 bytes a name.
      const long = "L".repeat(78);
      yield* listed(library, five, long, ["a"]);
      const real = { link: fileOps.link, refuses: fileOps.refuses };
      fileOps.link = (from, dest) => {
        if (Buffer.byteLength(path.basename(dest)) > 80)
          throw Object.assign(new Error("too long"), { code: "ENAMETOOLONG" });
        return real.link(from, dest);
      };
      fileOps.refuses = (_dir, name) => Buffer.byteLength(name) > 80;
      const m3us = () => filesIn(path.join(folder, long)).filter((f) => f.endsWith(".m3u"));
      yield* Effect.gen(function* () {
        yield* library.begin(entryOf(making, "t1", "a", five, long), 1);
        yield* deliverEntry(library, work, "t1", "a");
        expect(m3us()).toEqual([]);
        expect(usb.state.limit).toBeLessThan(82);
        yield* restart().writeDuePlaylists;
      }).pipe(Effect.ensuring(Effect.sync(() => Object.assign(fileOps, real))));
      expect(m3us()).toHaveLength(1);
      expect(Buffer.byteLength(m3us()[0]!)).toBeLessThanOrEqual(usb.state.limit!);
      // Every numbered name of another list's playlist is the user's file.
      yield* listed(library, other, "Other", ["b"]);
      const otherDir = path.join(folder, "Other");
      fs.mkdirSync(otherDir, { recursive: true });
      const theirs = Array.from({ length: 32 }, (_, i) =>
        i === 0 ? "Other.m3u" : `Other (${i + 1}).m3u`,
      );
      for (const f of theirs) fs.writeFileSync(path.join(otherDir, f), "theirs");
      yield* library.begin(entryOf(making, "t2", "b", other, "Other"), 1);
      yield* deliverEntry(library, work, "t2", "b");
      expect(
        filesIn(otherDir)
          .filter((f) => f.endsWith(".m3u"))
          .sort(),
      ).toEqual([...theirs].sort());
    }),
);

it.effect("never replaces a playlist the user changed, nor a file it didn't write", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a", "b"]);
    // A file of the user's where the playlist would go.
    fs.mkdirSync(path.join(folder, "Five"), { recursive: true });
    fs.writeFileSync(path.join(folder, "Five", "Five.m3u"), "mine");
    yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
    yield* deliverEntry(library, work, "t1", "a");
    expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe("mine");
    const ours = path.join(folder, "Five", "Five (2).m3u");
    expect(fs.readFileSync(ours, "utf8")).toBe(m3u([-1, "Title a", "Title a.mp4"]));
    // The user edits the one Arroxy wrote: the next result leaves it be.
    fs.writeFileSync(ours, "edited");
    yield* library.begin(entryOf(making, "t2", "b", five, "Five"), 1);
    yield* deliverEntry(library, work, "t2", "b");
    expect(fs.readFileSync(ours, "utf8")).toBe("edited");
    expect(fs.readFileSync(path.join(folder, "Five", "Five (3).m3u"), "utf8")).toBe(
      m3u([-1, "Title a", "Title a.mp4"], [-1, "Title b", "Title b.mp4"]),
    );
  }),
);

it.effect(
  "a result recorded outside a list rewrites every playlist with an entry leading to it",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* listed(library, five, "Five", ["a", "b"]);
      yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
      yield* deliverEntry(library, work, "t1", "a");
      // b added alone, as a plain link: no list of its own, still five's entry.
      yield* library.begin(
        making("t2", {
          item: { site: "fixture", id: "b", link: "https://fixture.test/item/b" },
          name: titleOnly("Title b"),
        }),
        2,
      );
      yield* deliverEntry(library, work, "t2", "b");
      expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe(
        m3u([-1, "Title a", "Title a.mp4"], [-1, "Title b", "../Title b.mp4"]),
      );
    }),
);

it.effect("a list that fills no level of its type has its .m3u in the folder choice", () =>
  Effect.gen(function* () {
    const { library, folder, making, work } = yield* setup;
    yield* listed(library, five, "Five", ["a"]);
    const name = [{ text: "Artist" }, { text: "/" }, ...titleOnly("Title a")];
    yield* library.begin(
      making("t1", {
        item: { site: "fixture", id: "a", link: "https://fixture.test/item/a" },
        name,
        lists: { origin: [five], playlist: { list: five } },
      }),
      1,
    );
    yield* deliverEntry(library, work, "t1", "a", name);
    expect(fs.readFileSync(path.join(folder, "Five.m3u"), "utf8")).toBe(
      m3u([-1, "Title a", "Artist/Title a.mp4"]),
    );
  }),
);

// A list's own files (ARCHITECTURE.md, Library types, "A list's own
// files"; Library's `deliver`, "Delivery never replaces a file it didn't
// write").
const show = { site: "fixture", id: "show" };
it.effect(
  "a list's own files go into the folder it keeps, marked as from the list's link, rewritten in place by a later walk, never over the user's",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work, trash } = yield* setup;
      yield* listed(library, show, "Show", ["a"]);
      // An entry placed the show's folder first, under its first title.
      yield* library.begin(entryOf(making, "t1", "a", show, "Show"), 1);
      yield* deliverEntry(library, work, "t1", "a");
      const where = {
        list: show,
        libraryType: "general",
        folder,
        under: titleOnly("Renamed"),
        link: "https://fixture.test/show",
      };
      expect(yield* library.beginList(where, 2)).toMatchObject({
        _tag: "ready",
        dir: path.join(folder, "Show"),
      });
      // Media's files, named as Media names them; each delivered under
      // its own name with the extension of the file made.
      const made = (file: string, name: string, text: string) => {
        const from = path.join(path.dirname(work("list")), file);
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.writeFileSync(from, text);
        return { output: "list_files", parts: [], from, name };
      };
      // A poster of the user's is already there.
      fs.writeFileSync(path.join(folder, "Show", "poster.jpg"), "mine");
      expect(
        yield* library.deliverToList("list", where, [
          made("tvshow.nfo", "tvshow", "one"),
          made("thumbnail.jpg", "poster", "p"),
        ]),
      ).toEqual({
        _tag: "delivered",
        files: [
          {
            output: "list_files",
            path: path.join(folder, "Show", "tvshow.nfo"),
            renamed: false,
          },
          {
            output: "list_files",
            path: path.join(folder, "Show", "poster (2).jpg"),
            renamed: true,
          },
        ],
      });
      // Each is marked as downloaded from the list's own link.
      expect(trash.marked.filter(([, link]) => link === where.link)).toEqual([
        [path.join(folder, "Show", "tvshow.nfo"), where.link],
        [path.join(folder, "Show", "poster (2).jpg"), where.link],
      ]);
      // A later walk's NFO replaces the one Arroxy wrote; one the user
      // edited stays, the new one beside it.
      yield* library.deliverToList("list", where, [made("tvshow.nfo", "tvshow", "two")]);
      expect(fs.readFileSync(path.join(folder, "Show", "tvshow.nfo"), "utf8")).toBe("two");
      fs.writeFileSync(path.join(folder, "Show", "tvshow.nfo"), "edited");
      yield* library.deliverToList("list", where, [made("tvshow.nfo", "tvshow", "three")]);
      expect(fs.readFileSync(path.join(folder, "Show", "tvshow.nfo"), "utf8")).toBe("edited");
      expect(fs.readFileSync(path.join(folder, "Show", "tvshow (2).nfo"), "utf8")).toBe("three");
      expect(fs.readFileSync(path.join(folder, "Show", "poster.jpg"), "utf8")).toBe("mine");
    }),
);

it.effect(
  "a crash during a list's own file's move has it once, where it reached, at the next try",
  () =>
    Effect.gen(function* () {
      const { library, folder, work } = yield* setup;
      yield* listed(library, show, "Show", ["a"]);
      const where = { list: show, libraryType: "general", folder, under: titleOnly("Show") };
      yield* library.beginList(where, 1);
      const from = path.join(path.dirname(work("list")), "tvshow.nfo");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "<tvshow/>");
      const nfo = [{ output: "list_files", parts: [], from, name: "tvshow" }];
      yield* cutAfterLink(
        library.deliverToList("list", where, nfo),
        0,
        Effect.map(library.deliverToList("list", where, nfo), (d) =>
          expect(d).toMatchObject({
            _tag: "delivered",
            files: [{ path: path.join(folder, "Show", "tvshow.nfo") }],
          }),
        ),
        library,
      );
      expect(filesIn(path.join(folder, "Show"))).toEqual(["tvshow.nfo"]);
    }),
);

// Bug: a list's own file read in its hidden work folder from a drive that
// gave no answer named that work folder in its reason, not the folder the
// list keeps.
it.effect(
  "a list's own file whose drive gives no answer when it is read is not made, the list's folder offline",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* listed(library, show, "Show", ["a"]);
      yield* library.begin(entryOf(making, "t1", "a", show, "Show"), 1);
      yield* deliverEntry(library, work, "t1", "a");
      const where = { list: show, libraryType: "general", folder, under: titleOnly("Show") };
      const from = path.join(folder, ".arroxy-list", "tvshow.nfo");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "nfo");
      yield* stuckAt("hash", (answer) =>
        Effect.gen(function* () {
          expect(
            yield* library.deliverToList("list", where, [
              { output: "list_files", parts: [], from, name: "tvshow" },
            ]),
          ).toMatchObject({
            files: [],
            notMade: [
              {
                from,
                reason: { code: "folder_offline", params: { path: path.join(folder, "Show") } },
              },
            ],
          });
          yield* answer();
        }),
      );
      expect(fs.existsSync(path.join(folder, "Show", "tvshow.nfo"))).toBe(false);
    }),
);

// ARCHITECTURE.md, Library types, "A list's own files": an offline folder
// never stops a subscription's checks, so its files end as not made at once.
it.effect("a list's own files whose drive is unplugged are not made, the folder offline", () =>
  Effect.gen(function* () {
    const { library, folder, making, work, usb } = yield* setup;
    yield* listed(library, show, "Show", ["a"]);
    yield* library.begin(entryOf(making, "t1", "a", show, "Show"), 1);
    yield* deliverEntry(library, work, "t1", "a");
    const where = { list: show, libraryType: "general", folder, under: titleOnly("Show") };
    const from = path.join(path.dirname(work("list")), "tvshow.nfo");
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, "nfo");
    usb.state.mounted = false;
    expect(
      yield* library.deliverToList("list", where, [
        { output: "list_files", parts: [], from, name: "tvshow" },
      ]),
    ).toEqual({
      _tag: "delivered",
      files: [],
      notMade: [
        { from, reason: { code: "folder_offline", params: { path: path.join(folder, "Show") } } },
      ],
    });
    expect(fs.existsSync(path.join(folder, "Show", "tvshow.nfo"))).toBe(false);
  }),
);

// ---- A result split into chapters.
// Chapter files in the task's work folder, each with its chapter and its
// length as it arrived, and the whole file when `whole`.
const deliverSplit = (
  library: Effect.Success<typeof setup>["library"],
  work: (task: string) => string,
  task: string,
  titles: ReadonlyArray<string>,
  whole: boolean,
  name = titleOnly("One"),
) =>
  Effect.gen(function* () {
    const dir = path.dirname(work(task));
    fs.mkdirSync(dir, { recursive: true });
    const parts = ["picture", "sound:en"];
    const chapters = titles.map((title, i) => {
      const from = path.join(dir, `chapter.${i + 1}.mp4`);
      fs.writeFileSync(from, `chapter ${i + 1}`);
      return {
        output: "media",
        parts,
        from,
        ext: "mp4",
        chapter: { number: i + 1, of: titles.length, title },
        arrived: { duration: 60 + i },
      };
    });
    if (whole) fs.writeFileSync(work(task), "whole");
    return yield* library.deliver(
      task,
      [...chapters, ...(whole ? [{ output: "media", parts, from: work(task) }] : [])],
      fetchedBy,
      2,
      name,
      {
        split: { chapters: titles.map((title, i) => ({ number: i + 1, title })), whole },
      },
    );
  });

it.effect(
  "a split result's chapters land in a folder named after its stem, named by number and title, the whole file beside it a copy whose loss leaves the result present",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliverSplit(library, work, "t1", ["Intro", "A/B", ""], true);
      if (d._tag !== "delivered") throw new Error(d._tag);
      expect(d.files.map((f) => path.relative(folder, f.path)).toSorted()).toEqual([
        "One.mp4",
        path.join("One", "01 - Intro.mp4"),
        path.join("One", "02 - A_B.mp4"),
        path.join("One", "03.mp4"),
      ]);
      const item = { site: "fixture", id: "one" };
      fs.rmSync(path.join(folder, "One.mp4"));
      expect(yield* library.state(item, "video")).toMatchObject({ state: "present" });
      fs.rmSync(path.join(folder, "One", "02 - A_B.mp4"));
      expect(yield* library.state(item, "video")).toMatchObject({ state: "not_found" });
      // Rework remakes one file in place, which a split result has none of.
      expect(yield* library.reworkable(d.result, "t1")).toEqual({
        _tag: "refused",
        why: "split",
      });
    }),
);

// The room `begin` kept below a split's stem bounds each chapter's title too,
// so a long one is cut to the whole path instead of every name being refused.
it.effect("a split result's long chapter titles are cut to the room the whole path leaves", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const edge = yield* deepestFit(s, true);
    yield* s.library.begin(s.making("t1", { folder: edge, name: titleOnly("One") }), 1);
    const d = yield* deliverSplit(
      s.library,
      s.work,
      "t1",
      ["t".repeat(200), "u".repeat(200)],
      false,
    );
    if (d._tag !== "delivered") throw new Error(d._tag);
    expect(d.files.map((f) => path.basename(path.dirname(f.path)))).toEqual(["One", "One"]);
    expect(d.files.map((f) => path.basename(f.path).slice(0, 5))).toEqual(["01 - ", "02 - "]);
    expect(d.shortened).toBeUndefined();
  }),
);

it.effect(
  "a chapters' folder another item's files are in moves the split result to the next numbered stem",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      fs.mkdirSync(path.join(folder, "One"), { recursive: true });
      fs.writeFileSync(path.join(folder, "One", "01 - Other.mp4"), "another item's");
      yield* library.begin(making("t1"), 1);
      const d = yield* deliverSplit(library, work, "t1", ["Intro", "Outro"], false);
      if (d._tag !== "delivered") throw new Error(d._tag);
      expect(d.files.map((f) => path.relative(folder, f.path)).toSorted()).toEqual([
        path.join("One (2)", "01 - Intro.mp4"),
        path.join("One (2)", "02 - Outro.mp4"),
      ]);
    }),
);

it.effect(
  "a list's .m3u lists a split entry's chapters in order, each with its title and length",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* listed(library, five, "Five", ["a"], [121_000]);
      yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
      yield* deliverSplit(library, work, "t1", ["Intro", "Outro"], true, titleOnly("Title a"));
      expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe(
        m3u([60, "Intro", "Title a/01 - Intro.mp4"], [61, "Outro", "Title a/02 - Outro.mp4"]),
      );
    }),
);

it.effect(
  "a split result never shares its stem with another item's files beside its chapters' folder, and an OS's own file in that folder never moves it",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      fs.mkdirSync(path.join(folder, "One"), { recursive: true });
      fs.writeFileSync(path.join(folder, "One", ".DS_Store"), "Finder's");
      fs.writeFileSync(path.join(folder, "Two.mp4"), "another item's");
      yield* library.begin(making("t1"), 1);
      const one = yield* deliverSplit(library, work, "t1", ["Intro", "Outro"], false);
      if (one._tag !== "delivered") throw new Error(one._tag);
      expect(path.relative(folder, path.dirname(one.files[0]!.path))).toBe("One");
      yield* library.begin(
        making("t2", { item: { site: "fixture", id: "two", link: "https://fixture.test/two" } }),
        1,
      );
      const two = yield* deliverSplit(
        library,
        work,
        "t2",
        ["Intro", "Outro"],
        false,
        titleOnly("Two"),
      );
      if (two._tag !== "delivered") throw new Error(two._tag);
      expect(path.relative(folder, path.dirname(two.files[0]!.path))).toBe("Two (2)");
    }),
);

// Bug: a split result's record read its state from every media file, its
// whole-file copy included, so it read not found while its chapters were
// there and its item's state said present.
it.effect(
  "a split result's record reads its state from its chapters, present while they are there and its whole-file copy is gone",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliverSplit(library, work, "t1", ["A", "B"], true);
      if (d._tag !== "delivered") throw new Error(d._tag);
      fs.rmSync(path.join(folder, "One.mp4"));
      expect(yield* library.state({ site: "fixture", id: "one" }, "video")).toMatchObject({
        state: "present",
      });
      expect((yield* library.resultRecord(d.result))!["state"]).toBe("present");
      fs.rmSync(path.join(folder, "One", "02 - B.mp4"));
      expect((yield* library.resultRecord(d.result))!["state"]).toBe("not_found");
    }),
);
