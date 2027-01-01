import * as fs from "node:fs";
import nodeFs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { Deferred, Effect, Exit, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { folderOffline, makeHost, pathOps } from "../src/host.ts";
import { LostBytes, Offline, fileOps, makeFiles } from "../src/files.ts";
import { type Change, itemKeyOf } from "../src/hub.ts";
import type { Micros } from "../src/time.ts";
import { fixedMounts } from "./mounts.ts";
import { siteKeys } from "./rules.ts";
import { manualTimers } from "./timers.ts";
import {
  type Delivered,
  type ItemKey,
  type Library,
  type ListTarget,
  type Making,
  type ResultKey,
  type ResultWhere,
  type WorkFile,
  madeByArroxy,
  mayHaveMadeProgramIn,
  makeLibrary,
} from "../src/library.ts";
import { titleOnly } from "../src/names.ts";
import { renderName } from "../src/planner.ts";
import { openFresh } from "./fresh.ts";

// Volumes as Host records them: everything under `usb` is on one volume,
// mounted at `state.at`, which a test unplugs or mounts elsewhere, where a
// folder under `usb` follows it.
// `looked`: the files Library looked at, asking whether each is there or
// reading its size and time.
const usbVolumes = (usb: string) => {
  const state = {
    mounted: true,
    share: false,
    // Host wouldn't know the volume again (`Host.forgotten`).
    forgotten: false,
    at: usb,
    limit: undefined as number | undefined,
    // A link outside the volume to a folder on it.
    link: undefined as { readonly from: string; readonly to: string } | undefined,
  };
  const looked: Array<string> = [];
  const afterFresh: Array<() => void> = [];
  // Run before the next look at a file.
  const beforeLook: Array<() => void> = [];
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
  // Every other path is on the root volume: the drive the volume's folder
  // is on, `/` but on Windows, where a path joined under `/` loses its drive.
  const root = path.parse(usb).root;
  // Any other volume is one never seen here, last known as `Old`.
  const neverMounted = (within: string, since: number) => {
    const at = path.join(root, "Old", within);
    return { _tag: "offline", path: at, hold: folderOffline(at, since) } as const;
  };
  const volumes = {
    follow,
    volumeOf: (given: string) => {
      const { link } = state;
      const p =
        link !== undefined && `${given}${path.sep}`.startsWith(link.from + path.sep)
          ? path.join(link.to, path.relative(link.from, given))
          : given;
      return Effect.succeed({
        key: on(p) ? "mount:usb" : "mount:/",
        mount: on(p) ? state.at : root,
        within: on(p) ? p.slice(state.at.length + 1) : path.relative(root, p),
        ...(state.limit === undefined ? {} : { nameLimit: state.limit }),
      });
    },
    // A fresh read that finds the volume mounted runs the next of
    // `afterFresh` once it has answered, as a drive that goes right after.
    mountOf: (key: string, fresh?: boolean) =>
      Effect.sync(() => {
        if (key === "mount:/") return root;
        if (key !== "mount:usb" || !state.mounted) return undefined;
        const at = state.at;
        if (fresh === true) afterFresh.shift()?.();
        return at;
      }),
    forgotten: Effect.sync(() => (state.forgotten ? ["mount:usb"] : [])),
    // As Host's `at`: the path where the volume is mounted, else the hold of
    // its path under the last mount point, with the drive's name.
    at: (key: string, within: string, since: number) =>
      Effect.succeed(
        key === "mount:/"
          ? ({ _tag: "mounted", path: path.join(root, within) } as const)
          : key !== "mount:usb"
            ? neverMounted(within, since)
            : state.mounted
              ? ({ _tag: "mounted", path: path.join(state.at, within) } as const)
              : ({
                  _tag: "offline",
                  path: path.join(state.at, within),
                  hold: folderOffline(path.join(state.at, within), since),
                  drive: "USB",
                } as const),
      ),
    present: (file: string) =>
      Effect.suspend(() => {
        looked.push(file);
        beforeLook.shift()?.();
        return Effect.map(Effect.result(files.access(file)), (r) =>
          r._tag === "Failure" ? ("offline" as const) : r.success ? "present" : "absent",
        );
      }),
    onShare: (p: string) => Effect.sync(() => state.share && on(p)),
    lowerNameLimit: (_key: string, bytes: number) =>
      Effect.sync(() => void (state.limit = Math.min(state.limit ?? 255, bytes))),
  };
  return { state, volumes, files, looked, away, afterFresh, beforeLook };
};

// A Library on a real database in a temp data folder, its migration run,
// with the keys Host emits recorded; the media folder is on a volume of its
// own, which a test may unplug.
// `unwatched`: Host watches no folder, as on Windows, on Linux and on a share.
const setupOn = (o: { readonly unwatched?: true } = {}) =>
  Effect.gen(function* () {
    const dir = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-library-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const db = yield* openFresh(dir);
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
    // Host takes a drive for silent after 5 s of real time, which a call on a
    // loaded machine may take, and then nothing looks at its file again: here
    // only a test that fires Host's timers makes a drive silent (`manualTimers`).
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const real = pathOps.timer;
        pathOps.timer = () => () => undefined;
        return real;
      }),
      (real) => Effect.sync(() => void (pathOps.timer = real)),
    );
    // A home and a Recycle Bin of its own, so no test touches the real
    // trash, which a test may make refuse.
    const home = path.join(dir, "home");
    const bin = path.join(home, "Recycle Bin");
    const recycle = async (file: string) => {
      fs.mkdirSync(bin, { recursive: true });
      fs.renameSync(file, path.join(bin, path.basename(file)));
      return "trashed" as const;
    };
    const host = makeHost(record, undefined, {
      home,
      recycle,
      // Else each look at the bin starts PowerShell.
      binLimit: async () => Number.MAX_SAFE_INTEGER,
      mounts: fixedMounts,
    });
    // `refuses`: every file, or only the one at this path.
    const trash = {
      refuses: false as boolean | string,
      // Runs as each file goes to the trash, as a drive unplugged then.
      during: (): void => undefined,
      // A crash as the file named goes to the trash: it never returns.
      hang: undefined as undefined | ((file: string) => boolean),
      // The drive has no trash, as a network share on Windows hasn't.
      none: false as boolean | string,
      // The drive refuses to read the size and time of every file, or of
      // each one the predicate picks, as a share's passing error does,
      // while it still deletes.
      unreadable: false as boolean | ((file: string) => boolean),
      // Each file marked as downloaded: where it was then, its identity,
      // which a move keeps, and the link it came from.
      marked: [] as Array<{ at: string; file: number; link: string }>,
      // The drive has no place for that mark.
      markless: false,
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
    // Each read of a file's size and time is a look (`usb.looked`), which
    // `looks.stat` may hold up or answer otherwise.
    const looks = {
      stat: (file: string, read: (file: string) => ReturnType<typeof viaHost.stat>) => read(file),
    };
    const stat = (file: string) =>
      Effect.suspend(() => {
        usb.looked.push(file);
        usb.beforeLook.shift()?.();
        return looks.stat(file, readStat);
      });
    const readStat = (file: string) =>
      !(typeof trash.unreadable === "function" ? trash.unreadable(file) : trash.unreadable)
        ? viaHost.stat(file)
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
        from?: string,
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
          from,
        ),
    });
    const hasNone = (file: string) => trash.none === true || trash.none === file;
    // The folder the Flatpak's sandbox doesn't share, once a test names one.
    const sandbox: { unshared?: string } = {};
    const state =
      (look: typeof host.folderState): typeof host.folderState =>
      (at, ...rest) =>
        sandbox.unshared !== undefined && `${at}${path.sep}`.startsWith(sandbox.unshared + path.sep)
          ? Effect.succeed({ _tag: "failed", path: at, state: "not_shared" })
          : look(at, ...rest);
    // A Library on the database, as each start of the daemon makes one.
    const restart = () => bridged(makeOn());
    const makeOn = () =>
      makeLibrary(
        db.sql,
        {
          ...host,
          ...usb.volumes,
          volumeNamed: usb.volumes.volumeOf,
          ensureFolder: state(host.ensureFolder),
          folderState: state(host.folderState),
          trash: (file) =>
            Effect.suspend(() => {
              trash.during();
              if (trash.hang?.(file) === true) return Effect.never;
              return trash.refuses === true || trash.refuses === file
                ? Effect.fail(new Error("the trash refused it"))
                : hasNone(file)
                  ? Effect.succeed("no_trash" as const)
                  : host.trash(file);
            }),
          trashLook: () => (file) => Effect.sync(() => (hasNone(file) ? "no_trash" : "takes")),
          markDownloaded: (paths, link) =>
            Effect.sync(() =>
              paths.map((at) => {
                trash.marked.push({ at, file: fs.statSync(at).ino, link });
                return trash.markless ? "refused" : "kept";
              }),
            ),
          // As Media reads a file's tags: here `tag:<site>/<id>` in its
          // contents; each file read goes on `tagged`, after `tagging.on`.
          keyOf: (file) =>
            Effect.sync(() => {
              tagging.on?.(file);
              tagged.push(file);
              const m = /tag:([^/\s]+)\/(\S+)/.exec(fs.readFileSync(file, "utf8"));
              return m === null ? undefined : { site: m[1]!, id: m[2]! };
            }),
          watchFolders:
            o.unwatched === true
              ? undefined
              : (folders, tell) =>
                  Effect.sync(() => {
                    watches.folders.push(folders);
                    watches.tell = tell;
                    watches.armed.shift()?.();
                    return {
                      watched: folders.filter((f) => fs.existsSync(f)),
                      close: () => void watches.closed++,
                    };
                  }),
          files: {
            ...viaHost,
            stat,
            // A stat, as Host's is.
            exists: (file: string) => Effect.map(stat(file), (st) => st !== undefined),
            entries: (folder: string) =>
              Effect.suspend(() => {
                lists.push(folder);
                return Effect.tap(viaHost.entries(folder), () =>
                  Effect.sync(() => listed.on?.(folder)),
                );
              }),
          },
        },
        record,
        (c) => Effect.sync(() => published.on?.(c)),
        siteKeys,
        process.platform,
        Effect.sync(() => lookIn.folders),
        () => (lists) =>
          Effect.sync(() => {
            holds.asked.push(lists);
            return holds.items;
          }),
      );
    // The look-in folders the user added, and each folder Library listed.
    const lookIn = { folders: [] as ReadonlyArray<string> };
    const tagged: Array<string> = [];
    const tagging: { on?: (file: string) => void } = {};
    const lists: Array<string> = [];
    // `listed.on`: told each folder once Library has listed it.
    const listed: { on?: (folder: string) => void } = {};
    // The folder watch: each set of folders Library watched, `tell` as the
    // OS tells of paths that changed there, and `armed` run as each set is
    // watched.
    const watches = {
      folders: [] as Array<ReadonlyArray<string>>,
      closed: 0,
      tell: (_paths: ReadonlyArray<string>): void => undefined,
      armed: [] as Array<() => void>,
    };
    // `published.on`: told each change Library logs.
    const published: { on?: (c: Change) => void } = {};
    // The items every list holds, as Entries resolves them, and the lists
    // Library asked it about.
    const holds: { items: ReadonlyArray<ItemKey>; asked: Array<ReadonlyArray<ItemKey>> } = {
      items: [],
      asked: [],
    };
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
      within: path.relative(path.parse(dir).root, path.dirname(work(task))),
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
          { container: "mp4" },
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
      host,
      restart,
      folder,
      tagged,
      tagging,
      listed,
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
      looks,
      published,
      sandbox,
      watches,
      lookIn,
      lists,
      holds,
    };
  });
const setup = setupOn();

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
    // One of the keys it waits on wakes it.
    expect(held.hold.keys.filter((k) => keys.includes(k))).not.toEqual([]);
    expect(
      yield* library.begin(making("t3", { kind: "audio", parts: ["sound:en"] }), 1),
    ).toMatchObject({ _tag: "started" });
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
// A drive without hard links, answering as FAT32 and exFAT do on Windows.
const noLinks = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const real = fileOps.link;
      fileOps.link = () => {
        throw Object.assign(new Error("no links here"), { code: "EISDIR" });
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

it.effect("a work file gone with no move finished is reported missing, to be made again", () =>
  Effect.gen(function* () {
    const { library, making, attempt, work } = yield* setup;
    yield* library.begin(making("t1"), 1);
    yield* crashing("link", "before", attempt("t1"));
    fs.rmSync(work("t1"));
    expect(yield* attempt("t1", "One", "")).toEqual({ _tag: "missing", from: work("t1") });
  }),
);

// Bug: the next try flushed the file again, which succeeds after a flush that
// failed, on Linux at least, though the bytes that one lost are gone.
it.effect(
  "a work file its drive says after minutes it couldn't write is never delivered but goes, to be made again",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, attempt, work } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const timers = manualTimers();
      const real = fileOps.sync;
      const began = Promise.withResolvers<void>();
      const written = Promise.withResolvers<never>();
      const tick = Effect.promise(() => new Promise((r) => setImmediate(r)));
      fileOps.sync = () => (began.resolve(), written.promise);
      try {
        const first = yield* Effect.forkChild(attempt("t1"));
        yield* Effect.promise(() => began.promise);
        yield* tick;
        timers.pass(10 * 60_000);
        expect(yield* Fiber.join(first)).toMatchObject({ _tag: "offline" });
        fileOps.sync = real;
        const { dev, ino } = fs.statSync(work("t1"), { bigint: true });
        written.reject(new LostBytes(new Error("EIO: i/o error, fsync"), `${dev}:${ino}`));
        yield* tick;
        expect(yield* attempt("t1", "One", "")).toMatchObject({
          _tag: "missing",
          from: work("t1"),
        });
        expect(fs.existsSync(work("t1"))).toBe(false);
        expect(fs.existsSync(path.join(folder, "One.mp4"))).toBe(false);
      } finally {
        fileOps.sync = real;
        timers.restore();
      }
    }),
);

// Windows flushes no folder.
describe.skipIf(process.platform === "win32")("a finished file's name", () => {
  // Runs `body` while the drive answers each flush of `folder` by `answer`.
  const flushing = <A, E>(folder: string, answer: () => void, body: Effect.Effect<A, E>) =>
    Effect.suspend(() => {
      const real = fs.promises.open;
      const handle = { sync: async () => answer(), close: async () => {} };
      fs.promises.open = ((at: string, ...how: [string]) =>
        at === folder ? Promise.resolve(handle) : real(at, ...how)) as typeof real;
      return Effect.ensuring(
        body,
        Effect.sync(() => void (fs.promises.open = real)),
      );
    });
  const saying = (code: string) => () => {
    throw Object.assign(new Error(code), { code });
  };

  // Bug: a file was finished while its new name was in memory alone, so a
  // drive that broke or was pulled out seconds later had lost it.
  it.effect(
    "is on its drive before the download is finished, and a drive that breaks then never leaves it finished",
    () =>
      Effect.gen(function* () {
        const { library, folder, making, attempt, db } = yield* setup;
        const finished = () => db.sql`SELECT 1 FROM library_results`;
        yield* library.begin(making("t1"), 1);
        const broke = yield* Effect.exit(flushing(folder, saying("EIO"), attempt("t1")));
        expect(Exit.isSuccess(broke)).toBe(false);
        expect(yield* finished()).toEqual([]);
        const named: Array<ReadonlyArray<string>> = [];
        const above: Array<ReadonlyArray<string>> = [];
        const again = yield* attempt("t1", "One", "").pipe(
          (body) => flushing(folder, () => void named.push(filesIn(folder)), body),
          // The folder is new too, so its own name goes to the drive with the file's.
          (body) => flushing(path.dirname(folder), () => void above.push(filesIn(folder)), body),
        );
        expect(again).toMatchObject({ _tag: "delivered" });
        expect(named).toEqual([["One.mp4"]]);
        expect(above).toEqual([["One.mp4"]]);
        expect(filesIn(folder)).toEqual(["One.mp4"]);
      }),
  );

  // As FAT leaves a file renamed right before its drive is pulled out: the first
  // of two went back to the work folder, and the drive took no more.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
  it.effect.each([
    ["back in the work folder", "out.mp4"],
    ["still in the person's folder", "second.mp4"],
  ] as const)(
    "that a breaking drive may have lost never finishes a file the drive then left empty, %s, which is made again",
    ([, emptied]) =>
      Effect.gen(function* () {
        const { library, folder, making, db, work } = yield* setup;
        const from = work("t1");
        const second = path.join(path.dirname(from), "second.mp4");
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.writeFileSync(from, "fetched");
        fs.writeFileSync(second, "fetched too");
        const both = library.deliver(
          "t1",
          [
            { output: "media", parts: ["picture"], from },
            { output: "media", parts: ["sound:en"], from: second, suffix: " 2" },
          ],
          { engine: "fixture", identity: "anonymous", formats: [] },
          2,
          titleOnly("One"),
          { container: "mp4" },
        );
        yield* library.begin(making("t1"), 1);
        yield* db.sql`CREATE TEMP TRIGGER cut BEFORE DELETE ON library_making_files
          BEGIN SELECT RAISE(ABORT, 'cut'); END`;
        yield* Effect.exit(flushing(folder, saying("EIO"), both));
        yield* db.sql`DROP TRIGGER cut`;
        expect(filesIn(folder)).toEqual(["One 2.mp4"]);
        fs.truncateSync(emptied === "out.mp4" ? from : path.join(folder, "One 2.mp4"));
        expect(yield* both).toEqual({
          _tag: "missing",
          from: emptied === "out.mp4" ? from : second,
        });
      }),
  );

  // It may be the person's own, and what is in the work folder goes with it.
  it.effect(
    "that a breaking drive may have lost never takes away a file that was there before",
    () =>
      Effect.gen(function* () {
        const { library, folder, making, restart, work } = yield* setup;
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, "One.mp4"), "fetched");
        yield* library.begin(making("t1"), 1);
        fs.mkdirSync(path.dirname(work("t1")), { recursive: true });
        fs.writeFileSync(work("t1"), "fetched");
        const restarted = restart();
        for (const core of [library, library, restarted, restarted]) {
          const tried = core.deliver(
            "t1",
            [{ output: "media", parts: ["picture"], from: work("t1") }],
            { engine: "fixture", identity: "anonymous", formats: [] },
            2,
            titleOnly("One"),
            { container: "mp4" },
          );
          const broke = yield* Effect.exit(flushing(folder, saying("EIO"), tried));
          expect(Exit.isSuccess(broke)).toBe(false);
          expect(filesIn(folder)).toEqual(["One.mp4"]);
        }
      }),
  );

  it.effect(
    "that a breaking drive may have lost never takes away a file put there since the last try",
    () =>
      Effect.gen(function* () {
        const { library, folder, making, attempt, db } = yield* setup;
        yield* library.begin(making("t1"), 1);
        // As on Linux, where the drive fails the move back's flush too.
        yield* db.sql`CREATE TEMP TRIGGER cut BEFORE DELETE ON library_making_files
          BEGIN SELECT RAISE(ABORT, 'cut'); END`;
        yield* Effect.exit(flushing(folder, saying("EIO"), attempt("t1")));
        yield* db.sql`DROP TRIGGER cut`;
        expect(filesIn(folder)).toEqual([]);
        fs.writeFileSync(path.join(folder, "One.mp4"), "fetched");
        yield* Effect.exit(flushing(folder, saying("EIO"), attempt("t1", "One", "")));
        expect(filesIn(folder)).toEqual(["One.mp4"]);
      }),
  );

  it.effect(
    "that a breaking drive may have lost never takes away a file that was there before, also once another of its download is made again",
    () =>
      Effect.gen(function* () {
        const { folder, making, restart, db } = yield* setup;
        const library = restart();
        const landed = yield* Queue.unbounded<string>();
        library.onLanded((l) =>
          Queue.offer(landed, Exit.isSuccess(l.exit) ? l.exit.value._tag : "failed"),
        );
        const work = path.join(folder, ".arroxy-t1");
        const make = (name: string, text: string) => {
          fs.mkdirSync(work, { recursive: true });
          fs.writeFileSync(path.join(work, name), text);
        };
        yield* library.begin(making("t1"), 1);
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(path.join(folder, "One.mp4"), "theirs too");
        make("out.mp4", "theirs too");
        make("second.mp4", "fetched");
        const tried = Effect.gen(function* () {
          yield* library.startDelivery("t1", 1, {
            to: "result",
            work: { volume: "mount:usb", within: ".arroxy-t1" },
            files: [
              { output: "media", parts: ["picture"], from: "out.mp4" },
              { output: "media", parts: ["sound:en"], from: "second.mp4", suffix: " 2" },
            ],
            fetched: { engine: "fixture", identity: "anonymous", formats: [] },
            at: 2,
            name: titleOnly("One"),
            record: { container: "mp4" },
          });
          return yield* Queue.take(landed);
        });
        // The drive leaves the second empty as it goes back to the work folder.
        yield* db.sql`CREATE TEMP TRIGGER cut BEFORE DELETE ON library_making_files
          BEGIN SELECT RAISE(ABORT, 'cut'); END`;
        expect(yield* flushing(folder, saying("EIO"), tried)).toBe("drive_error");
        yield* db.sql`DROP TRIGGER cut`;
        fs.truncateSync(path.join(work, "second.mp4"));
        expect(yield* tried).toBe("missing");
        make("second.mp4", "fetched");
        expect(yield* flushing(folder, saying("EIO"), tried)).toBe("drive_error");
        expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("theirs too");
      }),
  );

  // As some network shares answer.
  it.effect("that its folder can't flush still finishes the download", () =>
    Effect.gen(function* () {
      const { library, folder, making, attempt } = yield* setup;
      yield* library.begin(making("t1"), 1);
      expect(yield* flushing(folder, saying("EINVAL"), attempt("t1"))).toMatchObject({
        _tag: "delivered",
      });
    }),
  );

  it.effect(
    "that a breaking drive may have lost leaves a remade file's old one beside it, out of the trash",
    () =>
      Effect.gen(function* () {
        const { library, folder, making, deliver } = yield* setup;
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        const from = path.join(folder, ".arroxy-t1", "media.mp4");
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.writeFileSync(from, "remade");
        const beside = path.join(folder, "One (2).mp4");
        expect(
          yield* flushing(
            folder,
            saying("EIO"),
            library.replace("t1", d.result, { from, ext: "mp4" }, { container: "mp4" }),
          ),
        ).toMatchObject({ _tag: "replaced", kept: beside });
        expect(fs.readFileSync(beside, "utf8")).toBe("fetched");
        expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("remade");
      }),
  );

  // Linux alone flushes a file again under a new name.
  describe.runIf(process.platform === "linux")("on Linux", () => {
    it.effect(
      "that a breaking drive may have lost for the old file a remake sets aside leaves that file under its own name",
      () =>
        Effect.gen(function* () {
          const { library, folder, making, deliver } = yield* setup;
          yield* library.begin(making("t1"), 1);
          const d = yield* deliver("t1");
          const from = path.join(folder, ".arroxy-t1", "media.mp4");
          fs.mkdirSync(path.dirname(from), { recursive: true });
          fs.writeFileSync(from, "remade");
          expect(
            yield* flushing(
              path.join(folder, "One (2).mp4"),
              saying("EIO"),
              library.replace("t1", d.result, { from, ext: "mp4" }, { container: "mp4" }),
            ),
          ).toMatchObject({ _tag: "failed" });
          expect(fs.existsSync(path.join(folder, "One (2).mp4"))).toBe(false);
          expect(fs.readFileSync(path.join(folder, "One.mp4"), "utf8")).toBe("fetched");
        }),
    );
  });

  it.effect(
    "that a breaking drive may have lost reports an extra not made, never failing its download",
    () =>
      Effect.gen(function* () {
        const { library, folder, making, deliver } = yield* setup;
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        const from = path.join(folder, ".arroxy-t1", "a.srt");
        fs.mkdirSync(path.dirname(from), { recursive: true });
        fs.writeFileSync(from, "en");
        const extra = [{ output: "subtitles", parts: ["subtitle:en"], from, tag: "en" }];
        expect(
          yield* flushing(folder, saying("EIO"), library.deliverBeside("t1", d.result, extra)),
        ).toMatchObject({ files: [], notMade: [{ from, reason: { code: "engine_error" } }] });
      }),
  );
});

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
        record: { container: "mp4" },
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

it.effect(
  "a transcript's file cut short once it had its name, before its result recorded it, goes at the next start or as it is saved again: no second copy",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      yield* library.recordTranscript(
        d.result,
        {
          _tag: "made",
          source: "uploaded",
          language: "en",
          inSpokenLanguage: true,
          madeBy: {},
          lines: [{ at: 0, end: 1000, text: "a fox said this" }],
        },
        5 as never,
      );
      const save = library.saveTranscript(d.result, "srt", undefined);
      const both = ["One.en.srt", "One.mp4"];
      // Stopped with the file at its name and nothing of it recorded.
      const cutShort = Effect.gen(function* () {
        const link = fileOps.link;
        const landed = Promise.withResolvers<void>();
        fileOps.link = async (from, dest) => {
          await link(from, dest);
          landed.resolve();
          await new Promise(() => {});
        };
        const stopped = yield* Effect.forkChild(save);
        yield* Effect.promise(() => landed.promise);
        fileOps.link = link;
        yield* Fiber.interrupt(stopped);
        expect(filesIn(folder)).toEqual(both);
      });
      yield* cutShort;
      yield* library.settleOrphans;
      expect(filesIn(folder)).toEqual(["One.mp4"]);
      yield* cutShort;
      expect(yield* save).toMatchObject({ _tag: "saved", path: path.join(folder, both[0]!) });
      expect(filesIn(folder)).toEqual(both);
      yield* library.settleOrphans;
      expect(filesIn(folder)).toEqual(both);
    }),
);

it.effect(
  "a transcript changes its result's record, and removing the result forgets its transcripts and why it had none: its record lists none, search no longer finds it, the index agrees, and one made after is dropped",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, db } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      yield* library.begin(making("t2", { item: { site: "fixture", id: "two", link: "x" } }), 1);
      const kept = yield* deliver("t2", "Two");
      const said = (text: string) => ({
        _tag: "made" as const,
        source: "uploaded" as const,
        language: "en",
        inSpokenLanguage: true,
        madeBy: {},
        lines: [{ at: 0, end: 1000, text }],
      });
      yield* library.begin(making("t3", { item: { site: "fixture", id: "three", link: "y" } }), 1);
      const none = yield* deliver("t3", "Three");
      const revision = (yield* library.resultRecord(d.result))!["revision"];
      yield* library.recordTranscript(d.result, said("a fox said this"), 5 as never);
      yield* library.recordTranscript(kept.result, said("the fox stays"), 5 as never);
      yield* library.recordTranscript(
        none.result,
        { _tag: "missing", reason: "no_captions" },
        5 as never,
      );
      // A transcript is a change to the result's record.
      expect(yield* library.resultRecord(d.result)).toMatchObject({
        transcripts: [{ source: "uploaded" }],
      });
      expect((yield* library.resultRecord(d.result))!["revision"]).not.toBe(revision);
      expect(yield* library.resultRecord(none.result)).toMatchObject({
        transcriptChecked: { reason: "no_captions" },
      });
      expect((yield* library.selectResults({ text: "fox" })).toSorted()).toEqual(
        [d.result, kept.result].toSorted(),
      );
      yield* library.removeResult(d.result, undefined, "remove", 10);
      yield* library.removeResult(none.result, undefined, "remove", 10);
      expect((yield* library.resultRecord(d.result))!["transcripts"]).toEqual([]);
      expect(yield* library.resultRecord(none.result)).not.toHaveProperty("transcriptChecked");
      expect(yield* library.selectResults({ text: "fox" })).toEqual([kept.result]);
      // What is said can be asked for alone, a name left out.
      expect(yield* library.selectResults({ text: "two" })).toEqual([kept.result]);
      expect(yield* library.selectResults({ text: "two", textIn: ["transcript"] })).toEqual([]);
      expect(yield* library.selectResults({ text: "fox", textIn: ["transcript"] })).toEqual([
        kept.result,
      ]);
      // One made after the removal, as a late caption step would, is dropped.
      expect(yield* library.recordTranscript(d.result, said("a fox again"), 6 as never)).toBe(
        false,
      );
      expect((yield* library.resultRecord(d.result))!["transcripts"]).toEqual([]);
      yield* db.sql`INSERT INTO library_text (library_text, rank) VALUES ('integrity-check', 1)`;
      const left = yield* db.sql`SELECT 1 FROM library_transcripts WHERE result = ${d.result}`;
      expect(left).toEqual([]);
    }),
);

it.effect(
  "in a folder with a tool of the user's own, only a file whose last ending is harmless keeps its name, any other gets .download after it, and each is known as Arroxy's, renamed too, as is a folder Arroxy saved what may be a program in",
  () =>
    Effect.gen(function* () {
      const { library, host, folder, making, work, usb, db } = yield* setup;
      yield* host.useSettings({ ownTools: { ffmpeg: path.join(folder, "ffmpeg") } });
      yield* library.begin(making("t1"), 1);
      const w = path.dirname(work("t1"));
      fs.mkdirSync(w, { recursive: true });
      const saved: Readonly<Record<string, string>> = {
        MP4: "MP4",
        "tar.gz": "tar.gz",
        "mp4.exe": "mp4.exe.download",
        "exe.": "exe..download",
        unheard: "unheard.download",
        lnk: "lnk.download",
      };
      const files = Object.keys(saved).map((ext, n) => {
        const from = path.join(w, `${n}.part`);
        fs.writeFileSync(from, `file ${n}`);
        return { output: "media", parts: ["picture", "sound:en"], from, ext, tag: `${n}` };
      });
      const d = yield* library.deliver(
        "t1",
        files,
        { engine: "fixture", identity: "anonymous", formats: [] },
        2,
        titleOnly("One"),
        { container: "mp4" },
      );
      if (d._tag !== "delivered") return yield* Effect.die(d);
      expect(d.files.map((f) => path.basename(f.path))).toEqual(
        Object.values(saved).map((ending, n) => `One.${n}.${ending}`),
      );
      const made = (file: string) =>
        Effect.gen(function* () {
          const v = yield* usb.volumes.volumeOf(path.dirname(file));
          const within = path.join(v.within, path.basename(file));
          const { size, id } = (yield* host.files.stat(file))!;
          return yield* madeByArroxy(db.sql, { volume: v.key, within, size, id });
        });
      const renamed = path.join(folder, "yt-dlp");
      for (const { path: file } of d.files) {
        expect(yield* made(file)).toBe(true);
        fs.renameSync(file, renamed);
        expect(yield* made(renamed)).toBe(true);
      }
      const users = path.join(folder, "gallery-dl");
      fs.writeFileSync(users, "the user's own");
      expect(yield* made(users)).toBe(false);
      // As one saved before its folder had a tool in it kept its name.
      const programIn = (dir: string) =>
        Effect.gen(function* () {
          const v = yield* usb.volumes.volumeOf(dir);
          return yield* mayHaveMadeProgramIn(db.sql, { volume: v.key, within: v.within });
        });
      expect(yield* programIn(folder)).toBe(false);
      yield* db.sql`UPDATE library_files
        SET path = ${path.join("tools", "bin", "helper.exe")} WHERE path LIKE '%.exe.download'`;
      for (const [dir, has] of [
        [folder, true],
        [path.join(folder, "tools"), true],
        [path.join(folder, "tools", "bin"), true],
        [path.join(folder, "tools", "b"), false],
        [path.join(folder, "films"), false],
      ] as const)
        expect(yield* programIn(dir), dir).toBe(has);
    }),
);

/** A result of its video and its subtitles beside it, and both files. */
const withSubtitles = ({
  library,
  folder,
  making,
  deliver,
}: Pick<Effect.Success<typeof setup>, "library" | "folder" | "making" | "deliver">) =>
  Effect.gen(function* () {
    yield* library.begin(making("t1"), 1);
    const { result } = yield* deliver("t1");
    const w = path.join(folder, ".arroxy-t1");
    fs.mkdirSync(w, { recursive: true });
    fs.writeFileSync(path.join(w, "en.srt"), "en");
    yield* library.deliverBeside("t1", result, [
      { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
    ]);
    return {
      result,
      media: path.join(folder, "One.mp4"),
      subs: path.join(folder, "One.en.srt"),
    };
  });

// Windows' Recycle Bin takes nothing from a network share, say, nor a file
// larger than it holds, and a file deleted there can't be brought back.
it.effect(
  "removing a result with files the trash wouldn't take touches none and names those, until the person's yes names every one: then they go for good and the others to the trash",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, trash } = yield* setup;
      const { result, media, subs } = yield* withSubtitles({ library, folder, making, deliver });
      trash.none = media;
      const remove = (how: "look" | "remove", ...agreed: ReadonlyArray<string>) =>
        library.removeResult(result, undefined, how, 10, { agreed });
      const asks = { _tag: "refused", files: [{ path: media, why: "no_trash" }] };
      expect(yield* remove("look")).toMatchObject(asks);
      expect(yield* remove("remove")).toMatchObject(asks);
      // Turned off for the other file too since the person was asked.
      trash.none = true;
      const both = [media, subs].map((file) => ({ path: file, why: "no_trash" }));
      expect(yield* remove("remove", media)).toMatchObject({ _tag: "refused", files: both });
      // One the trash refuses keeps the others, each named.
      Object.assign(trash, { none: media, refuses: subs });
      expect(yield* remove("remove", media)).toMatchObject({
        _tag: "refused",
        files: [
          { path: subs, why: "refused" },
          { path: media, why: "no_trash" },
        ],
      });
      trash.refuses = false;
      expect([fs.existsSync(media), fs.existsSync(subs)]).toEqual([true, true]);
      expect(yield* library.resultRecord(result)).toMatchObject({ state: "present" });
      expect(yield* remove("remove", media)).toMatchObject({ _tag: "removed" });
      expect([fs.existsSync(media), fs.existsSync(subs)]).toEqual([false, false]);
      expect(fs.readdirSync(trash.at)).toEqual([path.basename(subs)]);
      expect(yield* library.resultRecord(result)).toMatchObject({ state: "deleted" });
    }),
);

// A setting may change between the look and the trash's own check.
it.effect("a drive whose trash is turned off as a removal runs still deletes nothing unasked", () =>
  Effect.gen(function* () {
    const { library, folder, making, deliver, trash } = yield* setup;
    const { result, media } = yield* withSubtitles({ library, folder, making, deliver });
    trash.during = () => void (trash.none = true);
    expect(yield* library.removeResult(result, undefined, "remove", 10)).toMatchObject({
      _tag: "refused",
      files: [{ why: "no_trash" }, { why: "no_trash" }],
    });
    expect(fs.existsSync(media)).toBe(true);
  }),
);

// The yes was to the file Arroxy made: one the user changed since stays,
// named, and nothing is deleted.
it.effect(
  "a file changed in size or modified time, or that can't be read, never goes for good with its result's others: the person isn't asked, and their yes to it deletes none",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, trash } = yield* setup;
      const { result, media, subs } = yield* withSubtitles({ library, folder, making, deliver });
      const made = fs.statSync(media);
      trash.none = true;
      const remove = (how: "look" | "remove", ...agreed: ReadonlyArray<string>) =>
        library.removeResult(result, undefined, how, 10, { agreed });
      const forGood = remove("remove", media, subs);
      const refusedFor = Effect.gen(function* () {
        for (const how of [remove("look"), forGood])
          expect(yield* how).toMatchObject({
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
      // A size and time the drive won't read are never taken as unchanged.
      fs.writeFileSync(media, "fetched");
      fs.utimesSync(media, made.atime, made.mtime);
      trash.unreadable = true;
      expect(yield* forGood).toMatchObject({
        _tag: "refused",
        files: [
          { path: media, why: "changed" },
          { path: subs, why: "changed" },
        ],
      });
      expect([fs.existsSync(media), fs.existsSync(subs)]).toEqual([true, true]);
    }),
);

// Each file delivered from the internet is marked so, with its
// item's link, as a browser marks its downloads, so the OS warns before
// running a program from it; one from the user's own disk isn't.  Marked
// before it takes its name, so none can be opened there unmarked.
it.effect(
  "marks each delivered file as downloaded from its item's link before it takes its name, says when the drive kept no mark, and marks none of a file from disk",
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
      const link = "https://fixture.test/one";
      const names = [path.join(folder, "One.mp4"), path.join(folder, "One.en.srt")];
      expect(trash.marked).toEqual(
        names.map((n) => ({ at: expect.any(String), file: fs.statSync(n).ino, link })),
      );
      expect(names).not.toContain(trash.marked[0]!.at);
      expect(names).not.toContain(trash.marked[1]!.at);
      expect(d.unmarked).toBeUndefined();
      trash.markless = true;
      yield* library.begin(making("t3", { item: { site: "fixture", id: "three", link } }), 1);
      expect((yield* deliver("t3", "Three")).unmarked).toBe(true);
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
      yield* crashAtTrash(
        trash,
        old,
        library.replace("t1", d.result, { from, ext: "mkv" }, reworked),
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

// A crash can lose a replace's answer once its file is in place.  Told it
// was lost, its rework would run again on the remade file, and cut a video
// twice.
it.effect(
  "a replace asked again with its remade file gone answers replaced while the result is what it made, changed once another remake followed, and lost only while the result is as it was",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, folder } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const hashNow = Effect.map(library.reworkable(d.result, "t1"), (r) =>
        r._tag === "ready" ? r.hash : expect.fail(r._tag),
      );
      const remade = path.join(folder, "One.mkv");
      const from = path.join(folder, ".arroxy-t1", "media.mkv");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      const made = { from, ext: "mkv" };
      const delivered = yield* hashNow;
      const first = library.replace("t1", d.result, made, reworked, delivered);
      expect(yield* first).toEqual({ _tag: "lost" });
      fs.writeFileSync(from, "remade");
      expect(yield* first).toEqual({ _tag: "replaced", path: remade });
      expect(yield* first).toEqual({ _tag: "replaced", path: remade });
      fs.writeFileSync(from, "remade by another");
      yield* library.replace("t1", d.result, made, {}, yield* hashNow);
      expect(yield* first).toEqual({ _tag: "refused", why: "changed" });
      expect(fs.readFileSync(remade, "utf8")).toBe("remade by another");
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

it.effect(
  "a copy an action made records the result it came from and the choices set, and is found by its source, while the source records nothing",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const source = yield* deliver("t1");
      const from = { results: [source.result], set: { "section.range": "1:05-2:00" } };
      yield* library.begin(making("t2", { partCopy: true, from }), 2);
      const copy = yield* deliver("t2", "One part");
      expect(yield* library.resultRecord(copy.result)).toMatchObject({
        from: { results: [{ _tag: "result", id: source.result }], set: from.set },
      });
      expect(yield* library.resultRecord(source.result)).not.toHaveProperty("from");
      expect(yield* library.pageResults({ from: [source.result as never] }, undefined, 10)).toEqual(
        { keys: [copy.result], total: 1 },
      );
    }),
);

// Clients show an offline result as "On <drive>, not connected".
it.effect(
  "an offline result's files name the drive they wait for, as Host names it, and a mounted one's none",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, usb } = yield* setupOn();
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const media = Effect.suspend(() => library.resultRecord(d.result)).pipe(
        Effect.map((r) => (r!["files"] as ReadonlyArray<Rec>)[0]),
      );
      expect(yield* media).not.toHaveProperty("drive");
      usb.state.mounted = false;
      expect(yield* media).toMatchObject({ state: "offline", drive: "USB" });
      usb.state.mounted = true;
      expect(yield* media).not.toHaveProperty("drive");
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

it.effect(
  "a file whose name's folders, or whose list's folder, would be one the computer starts things from at sign-in goes to the folder chosen instead",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      const chosen = path.join(folder, "Library");
      const name = [{ text: "LaunchAgents/" }, { text: "One" }];
      yield* library.begin(making("t1", { folder: chosen, name }), 1);
      const alone = yield* deliverEntry(library, work, "t1", "one", name);
      expect(alone).toMatchObject({ files: [{ path: path.join(chosen, "One.mp4") }] });

      yield* listed(library, five, "LaunchAgents", ["two"]);
      const entry = entryOf(making, "t2", "two", five, "LaunchAgents", { folder: chosen });
      yield* library.begin(entry, 3);
      const listing = yield* deliverEntry(library, work, "t2", "two");
      expect(listing).toMatchObject({ files: [{ path: path.join(chosen, "Title two.mp4") }] });
      expect(fs.existsSync(path.join(chosen, "LaunchAgents"))).toBe(false);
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
const reworked = {
  container: "mp4",
  embedded: { subtitles: [], chapters: true, tags: true, cover: false },
};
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

// The same, as the old file is sent to the trash, which is after the remade
// file is in place when its container changed.
const crashAtTrash = (
  trash: { hang: undefined | ((file: string) => boolean) },
  file: string,
  replace: Effect.Effect<unknown, unknown>,
) =>
  Effect.gen(function* () {
    const entered = Promise.withResolvers<void>();
    trash.hang = (f) => {
      if (f !== file) return false;
      entered.resolve();
      return true;
    };
    const fiber = yield* Effect.forkChild(replace);
    yield* Effect.promise(() => entered.promise);
    yield* Fiber.interrupt(fiber);
    trash.hang = undefined;
  });

// The same, as the remade file is renamed to a result's name: the old file
// then lies aside, under a name the journal holds.
const crashAtPlace = (file: string, replace: Effect.Effect<unknown, unknown>) =>
  Effect.gen(function* () {
    const real = fileOps.rename;
    const entered = Promise.withResolvers<void>();
    fileOps.rename = (from, to) => {
      if (to !== file) return real(from, to);
      entered.resolve();
      return new Promise<void>(() => {});
    };
    const fiber = yield* Effect.forkChild(replace);
    yield* Effect.promise(() => entered.promise);
    yield* Fiber.interrupt(fiber);
    fileOps.rename = real;
  });

// A replace finishes only its own task's journal.  Another task's, cut
// short as by its drive leaving, is that task's outcome to report.
it.effect(
  "a replace that finds another task's replace of its result unfinished answers offline while its drive is away and else a hold woken once that one lands, leaves that one's outcome to its task, and is then refused changed",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, folder, dir, usb, keys } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const read = yield* library.reworkable(d.result, undefined);
      if (read._tag !== "ready") return yield* Effect.die("not ready");
      const remade = path.join(dir, "work", "t2", "media.mkv");
      fs.mkdirSync(path.dirname(remade), { recursive: true });
      fs.writeFileSync(remade, "remade by the remake");
      const byRemake = library.replace(
        "t2",
        d.result,
        { from: remade, ext: "mkv" },
        reworked,
        read.hash,
      );
      yield* crashAtHash(old, byRemake);
      const rework = library.replace("t1", d.result, remake(dir), reworked, read.hash);
      usb.state.mounted = false;
      expect(yield* rework).toEqual({ _tag: "offline" });
      usb.state.mounted = true;
      const held = yield* rework;
      if (held._tag !== "hold") return yield* Effect.die("not held");
      expect(held).toMatchObject({
        _tag: "hold",
        hold: { code: "replace_unfinished", params: {} },
      });
      expect(fs.readFileSync(old, "utf8")).toBe("fetched");
      keys.length = 0;
      const mkv = path.join(folder, "One.mkv");
      expect(yield* byRemake).toMatchObject({ _tag: "replaced", path: mkv });
      expect(keys).toEqual(expect.arrayContaining([...held.hold.keys]));
      expect(held.hold.keys.length).toBeGreaterThan(0);
      expect(yield* rework).toEqual({ _tag: "refused", why: "changed" });
      expect(fs.readFileSync(mkv, "utf8")).toBe("remade by the remake");
    }),
);

// Two replaces of one result that overlap: one has checked the record and
// is hashing its remade file when the other journals and starts to carry.
it.effect(
  "of two replaces of one result that overlap, the one that journals first lands and the other is refused changed",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, folder, dir } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const read = yield* library.reworkable(d.result, undefined);
      if (read._tag !== "ready") return yield* Effect.die("not ready");
      const later = path.join(dir, "work", "t2", "media.mkv");
      fs.mkdirSync(path.dirname(later), { recursive: true });
      fs.writeFileSync(later, "remade by the remake");
      // Each hash of `file` waits, once, until `go`.
      const gate = (file: string) => ({
        file,
        entered: Promise.withResolvers<void>(),
        go: Promise.withResolvers<void>(),
        used: false,
      });
      const atLater = gate(later);
      const atOld = gate(old);
      const real = fileOps.hash;
      fileOps.hash = async (f, ...rest) => {
        for (const g of [atLater, atOld])
          if (f === g.file && !g.used) {
            g.used = true;
            g.entered.resolve();
            await g.go.promise;
          }
        return real(f, ...rest);
      };
      yield* Effect.addFinalizer(() => Effect.sync(() => void (fileOps.hash = real)));
      const b = yield* Effect.forkChild(
        library.replace("t2", d.result, { from: later, ext: "mkv" }, reworked, read.hash),
      );
      yield* Effect.promise(() => atLater.entered.promise);
      const a = yield* Effect.forkChild(
        library.replace("t1", d.result, remake(dir), reworked, read.hash),
      );
      // The first carries its journal, at the old file's hash, when the other goes on.
      yield* Effect.promise(() => atOld.entered.promise);
      atLater.go.resolve();
      atOld.go.resolve();
      const first = yield* Fiber.join(a);
      const other = yield* Fiber.join(b);
      expect(first).toEqual({ _tag: "replaced", path: old });
      expect(other).toEqual({ _tag: "refused", why: "changed" });
      expect(fs.readdirSync(folder)).toEqual(["One.mp4"]);
      expect(fs.readFileSync(old, "utf8")).toBe("remade with subtitles");
    }),
);

// A same-container replace puts the old file aside before the remade one
// takes its name, so a crash between the two moves loses neither: the next
// start finishes the move, or puts the old file back when the rework was
// cancelled, and the old file goes to the trash only once the new one is in
// place; one the trash refuses stays beside it.
it.effect(
  "a replace cut short with the old file aside finishes it, or puts the old file back once cancelled, and keeps the old file the trash refuses",
  () =>
    Effect.gen(function* () {
      for (const how of ["forward", "cancelled", "refused"] as const) {
        const { library, making, deliver, folder, dir, trash } = yield* setup;
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        const old = d.files[0]!.path;
        const aside = path.join(folder, "One (2).mp4");
        const made = remake(dir);
        yield* crashAtPlace(old, library.replace("t1", d.result, made, reworked));
        expect([fs.existsSync(old), fs.readFileSync(aside, "utf8")]).toEqual([false, "fetched"]);
        if (how === "cancelled") yield* library.abandonWrites("t1");
        if (how === "refused") trash.refuses = aside;
        yield* library.settleReplacing();
        expect(fs.readFileSync(old, "utf8")).toBe(
          how === "cancelled" ? "fetched" : "remade with subtitles",
        );
        expect(fs.existsSync(aside)).toBe(how === "refused");
        expect(fs.existsSync(made.from)).toBe(false);
        expect(yield* library.reworkable(d.result, "t1")).toMatchObject(
          how === "cancelled"
            ? { _tag: "ready", path: old }
            : { _tag: "ready", path: old, record: reworked },
        );
      }
    }),
);

// Bug: where another program had held the remade file as its pass flushed it, as
// Windows lets one, it took the old one's name with no flush, and after a power cut
// though it no longer held what was made.  The drive's answers are hand-written:
// Node's EIO from fsync, and what `fileOps.sync` makes of a file it may not open.
it.effect(
  "a remade file that isn't whole on its drive never takes the old file's place, nor after a crash or a power cut: it goes, to be made again, and the old file stays; one another program holds takes it with the old file kept beside it, unless it was whole before",
  () =>
    Effect.gen(function* () {
      for (const [what, ext, crashed] of [
        ["lost", "mp4", false],
        ["lost", "mkv", false],
        ["lost", "mp4", true],
        ["damaged", "mp4", true],
        ["damaged", "mkv", true],
        ["held", "mp4", false],
        ["held", "mkv", false],
        ["held once whole", "mp4", false],
      ] as const) {
        const { library, making, deliver, folder, dir } = yield* setup;
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        const old = d.files[0]!.path;
        const made = remake(dir, ext);
        const replaced = library.replace("t1", d.result, made, { ...reworked, container: ext });
        if (crashed)
          yield* ext === "mp4" ? crashAtPlace(old, replaced) : crashAtHash(old, replaced);
        if (what === "damaged")
          fs.writeFileSync(made.from, Buffer.alloc(fs.statSync(made.from).size));
        const real = { ...fileOps };
        // Windows waits for a program to let go.
        fileOps.pause = () => Promise.resolve();
        fileOps.sync = (file) =>
          what === "held" || (what === "held once whole" && file !== made.from)
            ? Promise.resolve("refused")
            : what === "lost" && file === made.from
              ? Promise.reject(new LostBytes(new Error("EIO: i/o error, fsync"), undefined))
              : real.sync(file);
        const ended = yield* (
          crashed
            ? Effect.map(library.settleReplacing(), (all) => all.map((r) => r.replaced))
            : Effect.map(replaced, (r) => [r])
        ).pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, real))));
        const texts = Object.fromEntries(
          fs.readdirSync(folder).map((f) => [f, fs.readFileSync(path.join(folder, f), "utf8")]),
        );
        const beside = ext === "mp4" ? "One (2).mp4" : "One.mp4";
        const at = { _tag: "replaced", path: path.join(folder, `One.${ext}`) };
        const now = { [`One.${ext}`]: "remade with subtitles" };
        expect({ what, ext, crashed, ended, texts }).toEqual({
          what,
          ext,
          crashed,
          ...(what === "held"
            ? {
                ended: [{ ...at, kept: path.join(folder, beside) }],
                texts: { ...now, [beside]: "fetched" },
              }
            : what === "held once whole"
              ? { ended: [at], texts: now }
              : { ended: [{ _tag: "lost" }], texts: { "One.mp4": "fetched" } }),
        });
        expect(fs.existsSync(made.from)).toBe(false);
      }
    }),
);

// A flush can take minutes, in which a person may change the old file: before it was
// checked, or after, where another program held the new file at the first flush and a
// later one takes long.
it.effect(
  "a file its person changes while its remake is put on the drive never goes to the trash",
  () =>
    Effect.gen(function* () {
      for (const [ext, at] of [
        ["mp4", "first"],
        ["mkv", "second"],
        ["mp4", "last"],
        ["mkv", "last"],
      ] as const) {
        const { library, making, deliver, folder, dir } = yield* setup;
        yield* library.begin(making("t1"), 1);
        const d = yield* deliver("t1");
        const old = d.files[0]!.path;
        const made = remake(dir, ext);
        const aside = ext === "mp4" ? path.join(folder, "One (2).mp4") : old;
        const real = { ...fileOps };
        fileOps.pause = () => Promise.resolve();
        let checked = false;
        fileOps.hash = (file, ...rest) => {
          if (file === old) checked = true;
          return real.hash(file, ...rest);
        };
        fileOps.sync = (file) => {
          const now = file !== made.from ? "last" : checked ? "second" : "first";
          if (now === at) fs.writeFileSync(at === "last" ? aside : old, "edited since");
          return now === at || now === "last" ? real.sync(file) : Promise.resolve("refused");
        };
        const ended = yield* library
          .replace("t1", d.result, made, { ...reworked, container: ext })
          .pipe(Effect.ensuring(Effect.sync(() => void Object.assign(fileOps, real))));
        const kept = at === "first" ? old : aside;
        expect({ ext, at, ended, text: fs.readFileSync(kept, "utf8") }).toEqual({
          ext,
          at,
          ended:
            at === "first"
              ? { _tag: "refused", why: "changed" }
              : { _tag: "replaced", path: path.join(folder, `One.${ext}`), kept },
          text: "edited since",
        });
      }
    }),
);

// The remade file's rename onto the old name failing, as an antivirus or a
// permission can make it, leaves the old file where it was: it was only
// aside meanwhile.
it.effect(
  "a same-container replace whose rename of the remade file fails puts the old file back",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, dir } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const old = d.files[0]!.path;
      const made = remake(dir);
      const rename = fileOps.rename;
      fileOps.rename = (from, to) => {
        if (to === old && from === made.from)
          throw Object.assign(new Error("EPERM: operation not permitted, rename"), {
            code: "EPERM",
          });
        return rename(from, to);
      };
      const r = yield* library
        .replace("t1", d.result, made, reworked)
        .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.rename = rename))));
      expect(r).toMatchObject({ _tag: "failed" });
      expect(fs.readFileSync(old, "utf8")).toBe("fetched");
      expect(fs.readdirSync(path.dirname(old))).toEqual(["One.mp4"]);
      expect(yield* library.reworkable(d.result, "t1")).toMatchObject({ _tag: "ready", path: old });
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

// As one an earlier version saved there, or a delivery it had begun.
it.effect(
  "an extra of a result in a folder the computer starts things from is not made, with that reason, and nothing is written there",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, folder, db } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const starts = path.join(folder, "Library", "LaunchAgents");
      fs.mkdirSync(starts, { recursive: true });
      yield* db.sql`UPDATE library_results SET stem = replace(stem, 'One', 'Library/LaunchAgents/One')`;
      const from = path.join(folder, ".arroxy-t1", "a.srt");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, "en");
      const extra = { output: "subtitles", parts: ["subtitle:en"], from, tag: "en" };
      expect(yield* library.deliverBeside("t1", d.result, [extra])).toMatchObject({
        files: [],
        notMade: [{ from, reason: { code: "folder_starts_things", params: { path: starts } } }],
      });
      expect(fs.readdirSync(starts)).toEqual([]);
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

it.effect("a list listed again for another language shows its entries' titles in that one", () =>
  Effect.gen(function* () {
    const { library } = yield* setup;
    yield* listed(library, five, "Five", []);
    const titleOnceListed = (title: string, englishTitle?: string) =>
      Effect.gen(function* () {
        const row = {
          leadsTo: { site: "fixture", id: "a" },
          isList: false,
          position: 1,
          title,
          ...(englishTitle === undefined ? {} : { englishTitle }),
          catalog: { title: "A review" },
        };
        const listing = { id: `for ${title}`, fromTop: true };
        const [entry] = yield* library.noteEntries(five, [row], 1, listing);
        return (yield* library.entry(entry!.id))?.title;
      });
    expect(yield* titleOnceListed("A review")).toBe("A review");
    expect(yield* titleOnceListed("Огляд", "A review")).toBe("Огляд");
    expect(yield* titleOnceListed("Test", "A review")).toBe("Test");
    expect(yield* titleOnceListed("A review")).toBe("A review");
  }),
);

// Bug: a video's own title, which its look-up found, took the place of the one its list gives it.
it.effect(
  "a list's .m3u names each video as the list first did, whatever title its look-up found and whatever language the list was listed for since",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work } = yield* setup;
      const named = [
        ["a", "First", "Перший"],
        ["b", "Second", undefined],
      ] as const;
      const list = (language: "en" | "uk") =>
        library.noteEntries(
          five,
          named.map(([id, title, translated], i) => ({
            leadsTo: { site: "fixture", id },
            isList: false,
            position: i + 1,
            ...(language === "uk" && translated !== undefined
              ? { title: translated, englishTitle: title }
              : { title }),
          })),
          1,
          { id: `for ${language}`, fromTop: true },
        );
      const made = (id: string) =>
        Effect.gen(function* () {
          yield* library.begin(entryOf(making, `t-${id}`, id, five, "Five"), 1);
          yield* deliverEntry(library, work, `t-${id}`, id);
          return fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8");
        });
      yield* listed(library, five, "Five", []);
      const entries = yield* list("en");
      for (const e of entries)
        yield* library.fillEntry(e.id, { title: "Its own", catalog: { title: "Its own" } });
      const titles = Effect.forEach(entries, (e) =>
        Effect.map(library.entry(e.id), (kept) => kept?.title),
      );
      expect(yield* made("a")).toBe(m3u([-1, "First", "Title a.mp4"]));
      yield* list("uk");
      expect(yield* titles).toEqual(["Перший", "Second"]);
      expect(yield* made("b")).toBe(
        m3u([-1, "First", "Title a.mp4"], [-1, "Second", "Title b.mp4"]),
      );
      yield* list("en");
      expect(yield* titles).toEqual(["First", "Second"]);
    }),
);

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

// Extended M3U as RFC 8216 defines its tags: `#EXTM3U` first (4.3.1.1),
// then per entry `#EXTINF:<duration in seconds>,<title>` (4.3.2.1) and its
// path, which players and media servers (VLC, Kodi, Jellyfin) read from
// the playlist's folder.  A length the listing didn't give is -1, the
// classic extended M3U's convention (Winamp's), not the RFC's.
const m3u = (...entries: ReadonlyArray<readonly [number, string, string]>) =>
  ["#EXTM3U", ...entries.flatMap(([s, title, file]) => [`#EXTINF:${s},${title}`, file]), ""].join(
    "\n",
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

// A folder outside the volume that is a link to one on it, what it held moved
// there, as a Videos folder moved to a second drive.
const linkedFolder = (
  s: Effect.Success<typeof setup>,
  from: string = path.join(s.dir, "Videos"),
) => {
  const link = { from, to: path.join(s.folder, "Real") };
  if (fs.existsSync(link.from)) moveTo(link.from, link.to);
  else fs.mkdirSync(link.to, { recursive: true });
  fs.symlinkSync(link.to, link.from, "junction");
  s.usb.state.link = link;
  return link;
};
// Bug: a .m3u written there led from the link's own folder out to the drive,
// so a player found no entry.
it.effect(
  "a list whose folder is a link to another drive has a .m3u that names its files beside it, those saved before the folder moved there too",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const videos = path.join(s.dir, "Videos");
      yield* listed(s.library, five, "Five", ["a", "b"]);
      const deliver = (task: string, id: string) =>
        Effect.andThen(
          s.library.begin(entryOf(s.making, task, id, five, "Five", { folder: videos }), 1),
          deliverEntry(s.library, s.work, task, id),
        );
      yield* deliver("t1", "a");
      linkedFolder(s);
      yield* deliver("t2", "b");
      expect(fs.readFileSync(path.join(videos, "Five", "Five.m3u"), "utf8")).toBe(
        m3u([-1, "Title a", "Title a.mp4"], [-1, "Title b", "Title b.mp4"]),
      );
    }),
);

// Bug: it went on naming the old file, which was in the trash.
it.effect(
  "a list's .m3u names an entry's file by its new name once another container replaces it",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work, dir } = yield* setup;
      yield* listed(library, five, "Five", ["a"]);
      yield* library.begin(entryOf(making, "t1", "a", five, "Five"), 1);
      const d = yield* deliverEntry(library, work, "t1", "a");
      if (d._tag !== "delivered") return expect.fail(d._tag);
      yield* library.replace("t1", d.result, remake(dir, "mkv"), reworked);
      expect(filesIn(path.join(folder, "Five"))).toEqual(["Five.m3u", "Title a.mkv"]);
      expect(fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8")).toBe(
        m3u([-1, "Title a", "Title a.mkv"]),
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

// Bug: each write's copy had a name of its own, so one left by a Pause, or by a
// core that ended, stayed in the person's folder for good, seen on Windows.
it.effect(
  "a Pause or a crash as a list's .m3u is made leaves no copy of it in the list's folder once it is written again",
  () =>
    Effect.gen(function* () {
      const { library, restart, folder, making, work } = yield* setup;
      yield* listed(library, five, "Five", ["a", "b"]);
      const real = fileOps.createNew;
      const reached = yield* Queue.unbounded<() => unknown>();
      // The write stops where it makes its file: `make` makes it there.
      const heldAt = (task: string, id: string) =>
        Effect.gen(function* () {
          yield* library.begin(entryOf(making, task, id, five, "Five"), 1);
          fileOps.createNew = (p, text) =>
            p.endsWith(".m3u")
              ? new Promise<never>(() => Queue.offerUnsafe(reached, () => real(p, text)))
              : real(p, text);
          const video = yield* Effect.forkChild(deliverEntry(library, work, task, id));
          const make = yield* Queue.take(reached);
          fileOps.createNew = real;
          return { video, make: Effect.promise(async () => void (await make())) };
        });
      const inList = () => filesIn(path.join(folder, "Five"));
      yield* Effect.gen(function* () {
        // Paused, and the system makes the file all the same.
        const paused = yield* heldAt("t1", "a");
        yield* Fiber.interrupt(paused.video);
        yield* paused.make;
        expect(inList()).toHaveLength(2);
        yield* restart().writeDuePlaylists;
        expect(inList()).toEqual(["Five.m3u", "Title a.mp4"]);
        // Killed once it was made: nothing of that core runs after.
        const killed = yield* heldAt("t2", "b");
        yield* killed.make;
        expect(inList()).toHaveLength(4);
        yield* restart().writeDuePlaylists;
        expect(inList()).toEqual(["Five.m3u", "Title a.mp4", "Title b.mp4"]);
      }).pipe(Effect.ensuring(Effect.sync(() => (fileOps.createNew = real))));
    }),
);

// Bug: with a large list downloading, each video stayed on "Moving to its
// folder" through the writes of all those that finished before it.
it.effect(
  "a list's video is done once a .m3u naming it is written, whatever finishes after it, and the next one waiting makes a write that was interrupted or refused",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work, heard } = yield* setup;
      const ids = ["a", "b", "c", "d", "e"];
      yield* listed(library, five, "Five", ids);
      for (const id of ids) yield* library.begin(entryOf(making, id, id, five, "Five"), 1);
      const read = () => fs.readFileSync(path.join(folder, "Five", "Five.m3u"), "utf8");
      const upTo = (n: number) =>
        m3u(...ids.slice(0, n).map((id) => [-1, `Title ${id}`, `Title ${id}.mp4`] as const));
      // Each write of the playlist stops where it makes its file, until let go.
      // Host's clock stands still, which gives up on a drive that doesn't answer.
      const timers = manualTimers();
      const real = fileOps.createNew;
      const writes = yield* Queue.unbounded<(refused?: "refused") => void>();
      fileOps.createNew = async (p, text) => {
        const as = p.endsWith(".m3u")
          ? await new Promise((go) => void Queue.offerUnsafe(writes, go))
          : undefined;
        if (as === "refused")
          throw Object.assign(new Error("EACCES"), { code: "EACCES", syscall: "open" });
        return real(p, text);
      };
      const recorded = yield* Queue.unbounded<string>();
      heard.on = (key) => void Queue.offerUnsafe(recorded, key);
      const finish = (id: string) =>
        Effect.gen(function* () {
          yield* Queue.clear(recorded);
          const video = yield* Effect.forkChild(deliverEntry(library, work, id, id));
          while (!(yield* Queue.take(recorded)).endsWith(id));
          return video;
        });
      yield* Effect.gen(function* () {
        const a = yield* finish("a");
        yield* Queue.take(writes);
        const b = yield* finish("b");
        const c = yield* finish("c");
        const d = yield* finish("d");
        // a's write is cut short, and b's, the next, refused: c makes one,
        // which names d too.
        yield* Fiber.interrupt(a);
        (yield* Queue.take(writes))("refused");
        const third = yield* Queue.take(writes);
        const e = yield* finish("e");
        third();
        // e's write is held: none of the others waits for it.
        const fourth = yield* Queue.take(writes);
        expect([b, c, d].map((video) => video.pollUnsafe()?._tag)).toEqual([
          "Success",
          "Success",
          "Success",
        ]);
        expect(read()).toBe(upTo(4));
        fourth();
        yield* Fiber.join(e);
        expect(read()).toBe(upTo(5));
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            fileOps.createNew = real;
            timers.restore();
          }),
        ),
      );
    }),
);

it.effect(
  "a video whose folder isn't there is kept by its removal, and its folder said to be gone only where Arroxy may look, never where the Flatpak's sandbox doesn't share it",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, deliver, sandbox } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const { result } = yield* deliver("t1");
      fs.rmSync(folder, { recursive: true });
      const why = (word: string) => ({ _tag: "refused", files: [{ why: word }] });
      expect(yield* library.removeResult(result, undefined, "remove", 10)).toMatchObject(
        why("folder_gone"),
      );
      sandbox.unshared = folder;
      expect(yield* library.removeResult(result, undefined, "remove", 10)).toMatchObject(
        why("unseen"),
      );
    }),
);

// Bug: in the Flatpak, a list first downloaded into a folder its sandbox
// doesn't share had its .m3u written there, in memory, for good.
it.effect(
  "a list's .m3u goes to the folder the list downloads into now, never to one the Flatpak's sandbox doesn't share",
  () =>
    Effect.gen(function* () {
      const { library, folder, dir, making, work, sandbox } = yield* setup;
      yield* listed(library, five, "Five", ["a", "b"]);
      const sound = { kind: "audio", parts: ["sound:en"] } as const;
      for (const [task, more] of [
        ["t1", {}],
        ["t2", sound],
      ] as const) {
        yield* library.begin(entryOf(making, task, "a", five, "Five", more), 1);
        yield* deliverEntry(library, work, task, "a");
      }
      fs.rmSync(folder, { recursive: true });
      fs.mkdirSync(folder);
      sandbox.unshared = folder;
      const now = path.join(dir, "shared");
      yield* library.begin(entryOf(making, "t3", "b", five, "Five", { folder: now }), 1);
      yield* deliverEntry(library, work, "t3", "b");
      expect(filesIn(folder)).toEqual([]);
      expect(filesIn(path.join(now, "Five"))).toEqual(["Five.m3u", "Title b.mp4"]);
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
      expect(trash.marked.filter((m) => m.link === where.link).map((m) => m.file)).toEqual(
        ["tvshow.nfo", "poster (2).jpg"].map((n) => fs.statSync(path.join(folder, "Show", n)).ino),
      );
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

// Bug: a file pointed at was taken for the first chapter unless it had another's name.
it.effect(
  "a file pointed at for a download split into chapters is taken for the chapter whose contents it holds, whatever its name, and never put in another's place",
  () =>
    Effect.gen(function* () {
      const { library, folder, making, work, db } = yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliverSplit(library, work, "t1", ["One", "Two", "Three"], true);
      if (d._tag !== "delivered") return yield* Effect.die(d._tag);
      const at = (name: string) => path.join(folder, name);
      const [one, two, three, whole] = d.files.map((f) => f.path) as [
        string,
        string,
        string,
        string,
      ];
      const places = Effect.map(
        db.sql<{ path: string }>`
          SELECT path FROM library_files WHERE result = ${d.result} ORDER BY rowid`,
        (rows) => rows.map((r) => path.basename(r.path)),
      );
      const start = [one, two, three, whole].map((p) => path.basename(p));
      const pick = (name: string) => library.locate(d.result, at(name), false);
      const taken = { files: [{ _tag: "not_located", why: "taken" }] };
      expect(yield* places).toEqual(start);
      // The first missing, and a copy of the second, which is there, pointed at.
      fs.renameSync(one, at("first.mp4"));
      fs.copyFileSync(two, at("copy.mp4"));
      expect(yield* pick("copy.mp4")).toMatchObject(taken);
      expect(yield* places).toEqual(start);
      // The third and the whole file missing too.
      fs.renameSync(three, at("third.mp4"));
      fs.renameSync(whole, at("all of it.mp4"));
      yield* pick("third.mp4");
      yield* pick("all of it.mp4");
      yield* pick("first.mp4");
      expect(yield* places).toEqual(["first.mp4", start[1], "third.mp4", "all of it.mp4"]);
      // None missing, and one put right.
      fs.copyFileSync(at("third.mp4"), at("the third.mp4"));
      yield* pick("the third.mp4");
      expect(yield* places).toEqual(["first.mp4", start[1], "the third.mp4", "all of it.mp4"]);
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
  "results counted by a key come one group per value, newest first by their newest result, each narrowing its set to exactly its results; a result missing the value is in none, and a search narrows first",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver } = yield* setup;
      const item = (id: string) => ({ site: "fixture", id, link: `https://fixture.test/${id}` });
      yield* library.begin(making("t1", { catalog: { title: "One", artist: "Ann" } }), 1);
      const one = yield* deliver("t1");
      yield* library.begin(
        making("t2", { item: item("two"), catalog: { title: "Two", artist: "Ann" } }),
        1,
      );
      const two = yield* deliver("t2", "Two");
      yield* library.begin(
        making("t3", { item: item("three"), catalog: { title: "Three" }, libraryType: "music" }),
        1,
      );
      const three = yield* deliver("t3", "Three");
      fs.rmSync(one.files[0]!.path);
      yield* library.check([one.result]);
      yield* library.markGone(item("two"), item("two").link, 1 as Micros);
      const counted = (where: ResultWhere, by: ReadonlyArray<ResultKey>) =>
        Effect.map(library.groupResults(where, by), (gs) =>
          gs.map((g) => ({ key: g.key, count: g.count, newest: g.newest.result })),
        );
      expect(yield* counted({}, ["libraryType"])).toEqual([
        { key: { libraryType: "music" }, count: 1, newest: three.result },
        { key: { libraryType: "general" }, count: 2, newest: two.result },
      ]);
      expect(yield* counted({}, ["catalog.artist"])).toEqual([
        { key: { "catalog.artist": "Ann" }, count: 2, newest: two.result },
      ]);
      expect(yield* counted({}, ["state", "gone"])).toEqual([
        { key: { state: "present", gone: false }, count: 1, newest: three.result },
        { key: { state: "present", gone: true }, count: 1, newest: two.result },
        { key: { state: "not_found", gone: false }, count: 1, newest: one.result },
      ]);
      expect(yield* counted({}, [])).toEqual([{ key: {}, count: 3, newest: three.result }]);
      expect(yield* counted({ text: "two" }, ["libraryType"])).toEqual([
        { key: { libraryType: "general" }, count: 1, newest: two.result },
      ]);
      for (const [where, by] of [
        [{}, ["libraryType", "catalog.artist"]],
        [{}, ["state", "kind", "site", "gone"]],
        [{ text: "o" }, ["libraryType"]],
      ] as const)
        for (const g of yield* library.groupResults(where, by)) {
          const page = yield* library.pageResults(g.where, undefined, 10);
          expect(page, JSON.stringify(g.key)).toMatchObject({ total: g.count });
          // A search's page puts what its text names first, not the newest.
          if (where.text === undefined)
            expect(page !== "not_a_page" && page.keys[0]).toBe(g.newest.result);
        }
      expect((yield* library.groupResults({}, ["site"]))[0]!.newest).toMatchObject({
        item: { site: "fixture", id: "three" },
      });
    }),
);

// What a library screen browses: each library type's levels, one a call.
it.effect(
  "results counted by levels come one group per value of the first level of their type their where has not fixed, a missing value a group of its own, each group's where finding exactly its results and leading to the next level",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver } = yield* setup;
      let n = 0;
      const made = (libraryType: string, catalog: Making["catalog"], site = "fixture") => {
        n += 1;
        const item = { site, id: `i${n}`, link: `https://${site}.test/i${n}` };
        return Effect.andThen(
          library.begin(making(`t${n}`, { item, catalog, libraryType }), 1),
          deliver(`t${n}`, `R${n}`),
        );
      };
      const a1 = yield* made("music", { title: "a", artist: "Ann", album: "One" });
      const a2 = yield* made("music", { title: "b", artist: "Ann", album: "Two" });
      const b = yield* made("music", { title: "c", artist: "Bob" });
      const none = yield* made("music", { title: "d" });
      yield* made("films", { title: "f" });
      const s1 = yield* made("shows", { title: "e1", show: "X", season: 1 });
      const s2 = yield* made("shows", { title: "e2", show: "X", year: 2019 });
      const s3 = yield* made("shows", { title: "e3", show: "X" });
      const s4 = yield* made("shows", { title: "e4", show: "Y", season: 2019 });
      const s5 = yield* made("shows", { title: "e5", show: "Y", year: 2019 });
      const s6 = yield* made("shows", { title: "e6", show: "Y", season: 1, year: 2019 });
      const course = yield* made("courses", { title: "c1", uploader: "Uma" });
      const seen = (where: ResultWhere) =>
        Effect.map(library.groupResults(where, ["levels"]), (gs) =>
          gs.map((g) => ({
            level: g.levels && `${g.levels.libraryType}/${g.levels.levels[0]!.level}`,
            value: g.levels?.levels[0]!.value,
            count: g.count,
            newest: g.newest.result,
          })),
        );
      expect(yield* seen({ libraryType: ["music"] })).toEqual([
        { level: "music/artist", value: null, count: 1, newest: none.result },
        { level: "music/artist", value: "Bob", count: 1, newest: b.result },
        { level: "music/artist", value: "Ann", count: 2, newest: a2.result },
      ]);
      // Films are listed directly, and a set of several types is a group
      // of each type's own level.
      expect(yield* seen({ libraryType: ["films"] })).toEqual([]);
      expect(yield* seen({ libraryType: ["films", "courses"] })).toEqual([
        { level: "courses/course", value: "Uma", count: 1, newest: course.result },
      ]);
      expect(yield* seen({ libraryType: ["shows"], catalog: { show: "Y" } })).toEqual([
        { level: "shows/season", value: 1, count: 1, newest: s6.result },
        { level: "shows/season", value: 2019, count: 1, newest: s5.result },
        { level: "shows/season", value: 2019, count: 1, newest: s4.result },
      ]);
      const reach = (where: ResultWhere) =>
        Effect.map(library.pageResults(where, undefined, 50), (p) =>
          p === "not_a_page" ? p : p.keys.toSorted(),
        );
      // Each group's where finds exactly what it counted, whichever field
      // gave the value: the groups of a set share none of its results.
      for (const where of [
        {},
        { libraryType: ["music"] },
        { libraryType: ["shows"] },
        { libraryType: ["shows"], catalog: { show: "X" } },
        { libraryType: ["shows"], catalog: { show: "Y" } },
        { libraryType: ["music"], catalog: { artist: "Ann" } },
        { libraryType: ["music"], catalog: { artist: "Bob" } },
        { libraryType: ["music"], catalog: { artist: null } },
      ] as ReadonlyArray<ResultWhere>) {
        const found: Array<string> = [];
        const inSet = yield* reach(where);
        for (const g of yield* library.groupResults(where, ["levels"])) {
          const ids = yield* reach(g.where);
          expect(ids, JSON.stringify([where, g.levels])).toHaveLength(g.count);
          expect(ids).toContain(g.newest.result);
          found.push(...ids);
        }
        expect(new Set(found).size, JSON.stringify(where)).toBe(found.length);
        expect(found.every((id) => inSet.includes(id))).toBe(true);
      }
      expect(yield* reach({ catalog: { artist: null }, libraryType: ["music"] })).toEqual([
        none.result,
      ]);
      expect(yield* reach({ catalog: { season: null, year: 2019 } })).toEqual(
        [s2.result, s5.result].toSorted(),
      );
      expect(yield* seen({ libraryType: ["music"], catalog: { artist: "Ann" } })).toEqual([
        { level: "music/album", value: "Two", count: 1, newest: a2.result },
        { level: "music/album", value: "One", count: 1, newest: a1.result },
      ]);
      expect(yield* seen({ libraryType: ["music"], catalog: { artist: "Bob" } })).toEqual([
        { level: "music/album", value: null, count: 1, newest: b.result },
      ]);
      // Under the shows, a season, else the year, else none; a year is not
      // a season of the same number.
      expect(yield* seen({ libraryType: ["shows"], catalog: { show: "X" } })).toEqual([
        { level: "shows/season", value: null, count: 1, newest: s3.result },
        { level: "shows/season", value: 2019, count: 1, newest: s2.result },
        { level: "shows/season", value: 1, count: 1, newest: s1.result },
      ]);
      // The last level fixed, nothing is left to group.
      expect(
        yield* seen({ libraryType: ["music"], catalog: { artist: "Ann", album: "One" } }),
      ).toEqual([]);
      // Another key stays beside the level.
      const both = yield* library.groupResults({ libraryType: ["music"] }, ["state", "levels"]);
      expect(both.map((g) => [g.key, g.levels?.levels[0]!.value])).toEqual([
        [{ state: "present" }, null],
        [{ state: "present" }, "Bob"],
        [{ state: "present" }, "Ann"],
      ]);
    }),
);

// Bug: until the next start, Library checked no file on a drive that held
// none when it started, as every drive at a person's first start.
it.effect(
  "a file deleted after the first download since a new start, or the first to a drive, is found gone by the watch",
  () =>
    Effect.gen(function* () {
      const { library, making, deliver, published, watches } = yield* setup;
      const armed = Promise.withResolvers<void>();
      watches.armed.push(armed.resolve);
      yield* Effect.forkChild(library.runChecks);
      yield* Effect.promise(() => armed.promise);
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      const gone = Promise.withResolvers<void>();
      published.on = (c) => {
        if (c.type === "result" && c.key === d.result) gone.resolve();
      };
      fs.rmSync(d.files[0]!.path);
      watches.tell([d.files[0]!.path]);
      yield* Effect.promise(() => gone.promise);
      expect((yield* library.resultRecord(d.result))!["state"]).toBe("not_found");
    }),
);

// A task's folder is watched before its first file lands there.
it.effect(
  "Library watches again when a task begins in a folder it doesn't watch, and not for one under a folder it watches",
  () =>
    Effect.gen(function* () {
      const { library, restart, dir, folder, making, deliver, published, watches, looks } =
        yield* setup;
      yield* library.begin(making("t1"), 1);
      const d = yield* deliver("t1");
      // The start's pass has read the file.
      const passed = Promise.withResolvers<void>();
      looks.stat = (file, stat) => Effect.tap(stat(file), () => Effect.sync(passed.resolve));
      const started = restart();
      const first = Promise.withResolvers<void>();
      const again = Promise.withResolvers<void>();
      watches.armed.push(first.resolve, again.resolve);
      yield* Effect.forkChild(started.runChecks);
      yield* Effect.promise(() => Promise.all([first.promise, passed.promise]));
      const two = { site: "fixture", id: "two", link: "https://fixture.test/two" };
      const three = { site: "fixture", id: "three", link: "https://fixture.test/three" };
      yield* started.begin(making("t2", { item: two, folder: path.join(folder, "Shows") }), 1);
      // Once the watch's next path is checked, a watch again the begin
      // asked for would have come before it.
      const checked = Promise.withResolvers<void>();
      published.on = (c) => {
        if (c.type === "result" && c.key === d.result) checked.resolve();
      };
      fs.rmSync(d.files[0]!.path);
      watches.tell([d.files[0]!.path]);
      yield* Effect.promise(() => checked.promise);
      expect(watches.folders).toEqual([[folder]]);
      const elsewhere = path.join(dir, "elsewhere");
      yield* started.begin(making("t3", { item: three, folder: elsewhere }), 1);
      yield* Effect.promise(() => again.promise);
      expect(watches.folders).toEqual([[folder], [elsewhere, folder]]);
      expect(watches.closed).toBe(1);
    }),
);

// ---- Relocating a moved file (ARCHITECTURE.md, Library, "A missing media
// file is searched for").

type Rec = { readonly [k: string]: any };
// A fresh Library with its fiber running, as each start of the core makes
// one, and `until`: `result`'s record once it passes `ok`, read again at
// each change Library tells of it.
const startedOn = (s: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    const changes = yield* Queue.unbounded<string>();
    s.published.on = (c) => {
      if (c.type === "result") Queue.offerUnsafe(changes, c.key);
    };
    const lib = s.restart();
    yield* Effect.forkChild(lib.runChecks);
    const until = (result: string, ok: (r: Rec) => boolean) =>
      Effect.gen(function* () {
        for (;;) {
          const r = (yield* lib.resultRecord(result)) as Rec;
          if (ok(r)) return r;
          while ((yield* Queue.take(changes)) !== result);
        }
      });
    return { lib, until };
  });
const pathOf = (r: Rec) => r["files"][0]["path"] as string;
const two = { site: "fixture", id: "two", link: "https://fixture.test/two" };
// Contents large enough for a search to match: a file under 1 KiB never is.
const big = (word: string) => word.repeat(Math.ceil(2048 / word.length));
const moveTo = (from: string, to: string) => {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  fs.renameSync(from, to);
};

// Bug: the watch named it by the link, its record by where it lies, and one
// in a folder already watched was watched by neither, so it showed as there
// until its next check.
it.effect(
  "a file deleted in a folder that is a link to another drive is found gone by the watch, also where the link is in a folder watched before",
  () =>
    Effect.gen(function* () {
      for (const other of ["Elsewhere", "Movies"]) {
        const s = yield* setup;
        const around = path.join(s.dir, other);
        fs.mkdirSync(path.join(s.dir, "Movies"));
        const { from } = linkedFolder(s, path.join(s.dir, "Movies", "Videos"));
        // As macOS tells of a file: by each folder watched that leads to where
        // it lies, following no link under it.
        const lose = (file: string) => {
          const lies = fs.realpathSync(file);
          fs.rmSync(file);
          for (const w of s.watches.folders.at(-1)!) {
            const within = path.relative(fs.realpathSync(w), lies);
            if (!within.startsWith("..")) s.watches.tell([path.join(w, within)]);
          }
        };
        const told = new Set<string>();
        const ends = new Map<string, () => void>();
        s.published.on = (c) => {
          if (c.type !== "result") return;
          told.add(c.key);
          ends.get(c.key)?.();
        };
        const loseAndHear = (d: { result: string; files: ReadonlyArray<{ path: string }> }) =>
          Effect.promise(() => {
            const gone = new Promise<void>((resolve) => ends.set(d.result, resolve));
            lose(d.files[0]!.path);
            return gone;
          });
        const armed = [Promise.withResolvers<void>(), Promise.withResolvers<void>()] as const;
        s.watches.armed.push(armed[0].resolve, armed[1].resolve);
        yield* Effect.forkChild(s.library.runChecks);
        yield* Effect.promise(() => armed[0].promise);
        yield* s.library.begin(s.making("t1", { item: two, folder: around }), 1);
        yield* Effect.promise(() => armed[1].promise);
        const others: Array<Effect.Success<ReturnType<typeof s.deliver>>> = [];
        for (const id of ["a", "b", "c"]) {
          const item = { site: "fixture", id, link: `https://fixture.test/${id}` };
          yield* s.library.begin(s.making(id, { item, folder: around }), 1);
          others.push(yield* s.deliver(id, id, big(id)));
        }
        yield* s.library.begin(s.making("t2", { folder: from }), 1);
        const linked = yield* s.deliver("t2", "One", big("one"));
        // What is told is taken in turn: once the first's file is known gone, a
        // watch the begin asked for is set, and once the last's is, all told
        // with the second's was looked for.
        yield* loseAndHear(others[0]!);
        told.clear();
        lose(path.join(from, "One.mp4"));
        yield* loseAndHear(others[1]!);
        yield* loseAndHear(others[2]!);
        expect(told).toContain(linked.result);
      }
    }),
);

// Bug: what the watch told while the first search walked the folder was
// dropped, so a file the walk had passed by then stayed not found until the
// next start.
it.effect("a file moved while the first search still walks its folder is found", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    yield* s.library.begin(s.making("t1"), 1);
    const one = yield* s.deliver("t1", "One", big("one"));
    yield* s.library.begin(s.making("t2", { item: two }), 1);
    const other = yield* s.deliver("t2", "Two", big("two"));
    // Missing at the start, so the first search has one to walk for.
    const away = path.join(s.dir, "away.mp4");
    moveTo(other.files[0]!.path, away);
    // The walk, which has listed the folder, is held at a file in it.
    const held = path.join(s.folder, "held.txt");
    fs.writeFileSync(held, "x");
    const reached = Promise.withResolvers<void>();
    const goOn = Promise.withResolvers<void>();
    s.looks.stat = (file, stat) =>
      Effect.andThen(
        file === held ? Effect.promise(() => (reached.resolve(), goOn.promise)) : Effect.void,
        stat(file),
      );
    const watched = Promise.withResolvers<void>();
    s.watches.armed.push(watched.resolve);
    const { until } = yield* startedOn(s);
    yield* Effect.promise(() => Promise.all([reached.promise, watched.promise]));
    const to = path.join(s.folder, "Moved", "Mine.mp4");
    moveTo(one.files[0]!.path, to);
    s.watches.tell([one.files[0]!.path, to]);
    // Back and told of after it: once it is found, the move was dealt with.
    moveTo(away, other.files[0]!.path);
    s.watches.tell([other.files[0]!.path]);
    yield* until(other.result, (r) => r["state"] === "present");
    goOn.resolve();
    const found = yield* until(
      one.result,
      (r) => r["state"] === "present" && pathOf(r) !== one.files[0]!.path,
    );
    expect(pathOf(found)).toBe(to);
  }),
);

// Four downloads where Host watches no folder, the first deleted and missed,
// so the first search has read their folder.
const unwatched = Effect.gen(function* () {
  const s = yield* setupOn({ unwatched: true });
  const made: Array<{ readonly result: string; readonly at: string }> = [];
  for (const id of ["Gone", "One", "Two", "Three"]) {
    const item = { site: "fixture", id, link: `https://fixture.test/${id}` };
    yield* s.library.begin(s.making(id, { item }), 1);
    const d = yield* s.deliver(id, id, big(id));
    made.push({ result: d.result, at: d.files[0]!.path });
  }
  const read = Promise.withResolvers<void>();
  s.listed.on = (f) => (f === s.folder ? read.resolve() : undefined);
  const started = yield* startedOn(s);
  const [gone, one, two, three] = made;
  fs.rmSync(gone!.at);
  yield* started.lib.mainFile(gone!.result);
  yield* Effect.promise(() => read.promise);
  yield* TestClock.adjust("1 minute");
  return { ...s, ...started, gone: gone!, one: one!, two: two!, three: three! };
});

// Bug: a folder was read once a start, so where no watch tells of a move a
// file moved after that stayed not found until Find it, the next start or the
// drive's next mount.
it.effect(
  "where no watch covers its folder, a file moved after the first search is found by itself, and so are a renamed folder's, by one look at the names",
  () =>
    Effect.gen(function* () {
      const { folder, lib, until, lists, usb, one, two, three } = yield* unwatched;
      const foundAt = (d: typeof one, to: string) =>
        Effect.gen(function* () {
          yield* lib.mainFile(d.result);
          const r = yield* until(d.result, (r) => r["state"] === "present" && pathOf(r) !== d.at);
          expect(pathOf(r)).toBe(to);
        });
      const mine = path.join(folder, "Mine", "Renamed.mp4");
      moveTo(one.at, mine);
      yield* foundAt(one, mine);
      yield* TestClock.adjust("1 hour");
      const looks = lists.filter((f) => f === folder).length;
      const [second, third] = [two, three].map((d) =>
        path.join(folder, "Set", path.basename(d.at)),
      );
      moveTo(two.at, second!);
      moveTo(three.at, third!);
      yield* foundAt(two, second!);
      expect(usb.looked).not.toContain(third);
      yield* foundAt(three, third!);
      expect(lists.filter((f) => f === folder).length - looks).toBe(1);
    }),
);

it.effect(
  "a file moved during the rest after a look is found by the next, though Find it on another read the folders meanwhile, and so is one moved again after Find it found it",
  () =>
    Effect.gen(function* () {
      const { folder, lib, until, gone, one, two } = yield* unwatched;
      moveTo(one.at, path.join(folder, "Mine.mp4"));
      yield* lib.mainFile(one.result);
      yield* until(one.result, (r) => r["state"] === "present");
      yield* TestClock.adjust("1 second");
      const other = path.join(folder, "Other.mp4");
      moveTo(two.at, other);
      yield* lib.mainFile(two.result);
      yield* TestClock.adjust("1 second");
      expect((yield* lib.resultRecord(two.result)) as Rec).toMatchObject({ state: "not_found" });
      expect(yield* lib.locate(gone.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located", why: "not_found" }],
      });
      yield* TestClock.adjust("1 hour");
      expect(pathOf(yield* until(two.result, (r) => r["state"] === "present"))).toBe(other);
      // Missing again during the next rest, Find it on it, and once more.
      for (const name of ["Third.mp4", "Fourth.mp4"]) {
        yield* TestClock.adjust("1 second");
        const from = pathOf((yield* lib.resultRecord(two.result)) as Rec);
        moveTo(from, path.join(folder, name));
        yield* lib.mainFile(two.result);
        if (name === "Third.mp4") yield* lib.locate(two.result, undefined, false);
      }
      yield* TestClock.adjust("1 hour");
      yield* until(two.result, (r) => pathOf(r) === path.join(folder, "Fourth.mp4"));
    }),
);

// Bug: Remove would then trash the copy, a file of the person's own.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { when: "before", how: "gives no answer" },
  { when: "after", how: "gives no answer" },
  { when: "before", how: "answers with an error", at: "its folder" },
  { when: "after", how: "answers with an error", at: "the file" },
] as const)(
  "a copy on another drive is never taken for a file gone missing $when the start whose own drive $how, which is found there once it reads again",
  ({ when, how, ...row }) =>
    Effect.gen(function* () {
      const s = yield* setupOn({ unwatched: true });
      const backup = path.join(s.dir, "Backup");
      fs.mkdirSync(backup);
      s.lookIn.folders = [backup];
      const made: Array<{ readonly result: string; readonly at: string }> = [];
      for (const id of ["One", "Two"]) {
        const item = { site: "fixture", id, link: `https://fixture.test/${id}` };
        yield* s.library.begin(s.making(id, { item }), 1);
        const d = yield* s.deliver(id, id, big(id));
        made.push({ result: d.result, at: d.files[0]!.path });
      }
      const [one, two] = made;
      fs.copyFileSync(one!.at, path.join(backup, "One.mp4"));
      const mine = path.join(s.folder, "Mine.mp4");
      moveTo(one!.at, mine);
      // Its folder can't be read, though each file in it can be asked for; or
      // the file can't, though its name can be read.
      const unread = "at" in row && row.at === "the file" ? mine : s.folder;
      let silent = true;
      const asked = Promise.withResolvers<void>();
      s.looks.stat = (file, stat) =>
        silent && file === unread
          ? Effect.andThen(
              Effect.sync(() => asked.resolve()),
              Effect.fail(
                how === "gives no answer"
                  ? new Offline({ path: file })
                  : Object.assign(new Error(`EIO: i/o error, stat '${file}'`), { code: "EIO" }),
              ),
            )
          : stat(file);
      if (when === "before") yield* s.library.mainFile(one!.result);
      const { lib, until } = yield* startedOn(s);
      yield* lib.mainFile(one!.result);
      yield* Effect.promise(() => asked.promise);
      yield* TestClock.adjust("1 minute");
      expect(yield* lib.locate(two!.result, undefined, false)).toMatchObject({ files: [] });
      expect((yield* lib.resultRecord(one!.result)) as Rec).toMatchObject({ state: "not_found" });
      silent = false;
      // An error of the drive's own is asked about again by itself, where a
      // drive that gave no answer waits for the next thing to tell of one.
      if (how === "gives no answer") {
        fs.rmSync(two!.at);
        yield* lib.mainFile(two!.result);
      }
      yield* TestClock.adjust("1 hour");
      expect(pathOf(yield* until(one!.result, (r) => r["state"] === "present"))).toBe(mine);
    }),
);

it.effect("Find it doesn't wait for a look under way, which goes on once it has answered", () =>
  Effect.gen(function* () {
    const { folder, looks, lib, until, one, two } = yield* unwatched;
    const held = Promise.withResolvers<void>();
    const [mine, other] = ["Mine.mp4", "Other.mp4"].map((n) => path.join(folder, n));
    moveTo(one.at, mine!);
    // The look's first read of the new name gets no answer.
    let reads = 0;
    looks.stat = (file, stat) =>
      file === mine && reads++ === 0
        ? Effect.andThen(
            Effect.sync(() => held.resolve()),
            Effect.never,
          )
        : stat(file);
    yield* lib.mainFile(one.result);
    yield* Effect.promise(() => held.promise);
    moveTo(two.at, other!);
    expect(yield* lib.locate(two.result, undefined, false)).toMatchObject({
      files: [{ _tag: "relocated", to: other }],
    });
    yield* TestClock.adjust("1 hour");
    yield* until(one.result, (r) => r["state"] === "present");
  }),
);

// A film of the person's own, moved to a share whose server gave it the number of
// a download's deleted file, would go to the trash with that download.
it.effect(
  "a file with other contents that has a missing download's file ID on a network share is offered for it, never taken, also where a link leads to the share",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      s.usb.state.share = true;
      const { from, to } = linkedFolder(s);
      s.lookIn.folders = [from];
      yield* s.library.begin(s.making("t1", { folder: path.join(s.folder, "Old") }), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      yield* s.db.sql`UPDATE library_files SET seen = ${(Date.now() + 1000) * 1000}`;
      fs.appendFileSync(d.files[0]!.path, " another film");
      moveTo(d.files[0]!.path, path.join(to, "Mine.mp4"));
      expect(yield* s.library.locate(d.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located", candidates: [path.join(from, "Mine.mp4")] }],
      });
    }),
);

// A drive that keeps no time a file was made can't tell a retag from a
// new file given the deleted one's ID, so there it is only a candidate.
it.effect(
  "a file retagged in place and then renamed is relocated by its file ID as changed, which rework refuses",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      // As a check at this time records it.
      yield* s.db.sql`UPDATE library_files SET seen = ${Date.now() * 1000}`;
      fs.appendFileSync(d.files[0]!.path, " with tags");
      const to = path.join(path.dirname(d.files[0]!.path), "Tagged.mp4");
      moveTo(d.files[0]!.path, to);
      const located = yield* s.library.locate(d.result, undefined, false);
      if (fs.statSync(to).birthtimeMs === 0) {
        expect(located).toMatchObject({ files: [{ _tag: "not_located", candidates: [to] }] });
        return;
      }
      expect(located).toMatchObject({ files: [{ _tag: "relocated", to, by: "id" }] });
      expect((yield* s.library.resultRecord(d.result))!["files"][0]).toMatchObject({
        changed: true,
      });
      expect(yield* s.library.reworkable(d.result, "t1")).toEqual({
        _tag: "refused",
        why: "changed",
      });
    }),
);

it.effect(
  "a file retagged and saved anew elsewhere is relocated by Arroxy's key for its item in its tags as changed, which rework refuses, reading the tags only of files of its kind changed since Arroxy last saw it; a pick of such a file says so too",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const elsewhere = path.join(s.dir, "Elsewhere");
      s.lookIn.folders = [elsewhere];
      fs.mkdirSync(elsewhere, { recursive: true });
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      const seen = Date.now() * 1000;
      // As a check at this time records it.
      yield* s.db.sql`UPDATE library_files SET seen = ${seen}`;
      const later = new Date(Date.now() + 86_400_000);
      const earlier = new Date(seen / 1000 - 86_400_000);
      const put = (name: string, content: string, at: Date) => {
        const f = path.join(elsewhere, name);
        fs.writeFileSync(f, content);
        fs.utimesSync(f, at, at);
        return f;
      };
      // Each holds the key, but only the first is of its kind and changed since.
      const to = put("Retagged.mkv", `${big("one")} tag:fixture/one`, later);
      put("Older.mp4", `${big("one")} tag:fixture/one older`, earlier);
      put("Notes.txt", `${big("one")} tag:fixture/one notes`, later);
      // Nearer its old place, of its kind and changed since, but another item's.
      const near = path.join(path.dirname(d.files[0]!.path), "Near.mkv");
      fs.writeFileSync(near, `${big("two")} tag:fixture/two`);
      fs.utimesSync(near, later, later);
      fs.rmSync(d.files[0]!.path);
      expect(yield* s.library.locate(d.result, undefined, false)).toMatchObject({
        files: [{ _tag: "relocated", to, by: "key" }],
      });
      expect(s.tagged).toEqual([near, to]);
      expect((yield* s.library.resultRecord(d.result))!["files"][0]).toMatchObject({
        path: to,
        changed: true,
      });
      expect(yield* s.library.reworkable(d.result, "t1")).toEqual({
        _tag: "refused",
        why: "changed",
      });
      const picked = put("Picked.mp4", `${big("other")} tag:fixture/one picked`, earlier);
      expect(yield* s.library.locate(d.result, picked, false)).toMatchObject({
        files: [{ _tag: "relocated", to: picked, by: "key" }],
      });
    }),
);

it.effect(
  "a file found again in a look-in folder that is a link to another drive is recorded where it lies on that drive",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { from, to } = linkedFolder(s);
      s.lookIn.folders = [from];
      yield* s.library.begin(s.making("t1", { folder: path.join(s.folder, "Old") }), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      moveTo(d.files[0]!.path, path.join(to, "Show", "Renamed.mp4"));
      yield* s.library.locate(d.result, undefined, false);
      expect(yield* s.db.sql`SELECT volume, path FROM library_files`).toEqual([
        { volume: "mount:usb", path: path.join("Real", "Show", "Renamed.mp4") },
      ]);
    }),
);

it.effect(
  "a media file relocated takes the extras beside it that kept their names beside its new one, and moves its result's place",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      const w = path.join(s.folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "en.srt"), "en");
      yield* s.library.deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
      ]);
      const to = path.join(s.folder, "Show", "Renamed.mp4");
      moveTo(d.files[0]!.path, to);
      moveTo(path.join(s.folder, "One.en.srt"), path.join(s.folder, "Show", "Renamed.en.srt"));
      yield* s.library.locate(d.result, undefined, false);
      const files = (yield* s.library.resultRecord(d.result))!["files"] as ReadonlyArray<Rec>;
      expect(files.map((f) => [f["output"], f["path"], f["state"]]).toSorted()).toEqual([
        ["media", to, "present"],
        ["subtitles", path.join(s.folder, "Show", "Renamed.en.srt"), "present"],
      ]);
      expect(yield* s.db.sql`SELECT volume, stem FROM library_results`).toEqual([
        { volume: "mount:usb", stem: path.join("Show", "Renamed") },
      ]);
    }),
);

it.effect(
  "a remake of a video whose subtitle file is gone begins at the revision its record shows, once",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      const w = path.join(s.folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "en.srt"), "en");
      yield* s.library.deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
      ]);
      fs.rmSync(path.join(s.folder, "One.en.srt"));
      yield* s.library.check([d.result]);
      const shown = (yield* s.library.resultRecord(d.result))!["revision"];
      expect(yield* s.library.takeAt(d.result, shown, true)).toBe(true);
      expect(yield* s.library.takeAt(d.result, shown, true)).toBe(false);
    }),
);

it.effect(
  "a Remove read before its file was found at a new place removes nothing, and one read since removes it, though its subtitles are gone with the folder it was saved into",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const folder = path.join(s.folder, "Old");
      s.lookIn.folders = [s.folder];
      yield* s.library.begin(s.making("t1", { folder }), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      const w = path.join(s.folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "en.srt"), "en");
      yield* s.library.deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
      ]);
      const read = () => Effect.map(s.library.resultRecord(d.result), (r) => r!["revision"]);
      const remove = (revision: string) =>
        Effect.map(s.library.removeResult(d.result, revision, "remove", 10), (r) => r._tag);
      const before = yield* read();
      const to = path.join(s.folder, "Show", "Renamed.mp4");
      moveTo(d.files[0]!.path, to);
      yield* s.library.locate(d.result, undefined, false);
      expect(yield* remove(before)).toBe("changed_since");
      expect(fs.existsSync(to)).toBe(true);
      fs.rmSync(folder, { recursive: true });
      yield* s.library.check([d.result]);
      expect(yield* remove(yield* read())).toBe("removed");
      expect(fs.existsSync(to)).toBe(false);
    }),
);

it.effect(
  "a drive unplugged is never searched as empty: its file isn't marked not found, a missing file on it answers offline, and a look-in folder on it answers that it didn't",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      s.usb.state.mounted = false;
      expect(yield* s.library.locate(d.result, undefined, false)).toEqual({
        _tag: "located",
        files: [],
      });
      const offline = yield* s.library.resultRecord(d.result);
      expect(offline!["state"]).toBe("offline");
      expect(offline!["files"][0]).not.toHaveProperty("notFoundSince");
      s.usb.state.mounted = true;
      fs.rmSync(d.files[0]!.path);
      yield* s.library.check([d.result]);
      s.usb.state.mounted = false;
      expect(yield* s.library.locate(d.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located", why: "offline" }],
      });
      // A file on the computer's own drive, searched for on the drive unplugged.
      s.lookIn.folders = [s.folder];
      yield* s.library.begin(s.making("t2", { item: two, folder: path.join(s.dir, "Own") }), 1);
      const own = yield* s.deliver("t2", "Two", big("two"));
      fs.rmSync(own.files[0]!.path);
      expect(yield* s.library.locate(own.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located", why: "folder_offline" }],
      });
    }),
);

// Bug: a folder picked in the Flatpak whose stick came back as another device
// is another folder once it is picked again, and a desktop that tells no more
// of it left what was saved there out of reach.  A search of Arroxy's own that
// looked for it took a person's copy for it while the stick was only out, which
// Remove would then trash.
it.effect(
  "files on a drive Host may not know again are never taken for a copy found elsewhere, and one pick brings back all that are in the folder as it is now",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const saved: Array<{ result: string; file: string }> = [];
      for (const [task, title] of [
        ["t1", "One"],
        ["t2", "Two"],
      ] as const) {
        const item = { site: "fake", id: task, link: `https://fake.test/${task}` };
        yield* s.library.begin(s.making(task, { item }), 1);
        const d = yield* s.deliver(task, title, big(title));
        saved.push({ result: d.result, file: path.relative(s.folder, d.files[0]!.path) });
      }
      const [one, two] = saved as [(typeof saved)[0], (typeof saved)[0]];
      const copies = path.join(s.dir, "Copies");
      fs.cpSync(s.folder, copies, { recursive: true });
      s.usb.state.mounted = false;
      s.usb.state.forgotten = true;
      s.lookIn.folders = [copies];
      yield* s.library.locate(one.result, undefined, false);
      const offline = yield* s.library.resultRecord(one.result);
      expect(offline).toMatchObject({ state: "offline" });
      expect((offline!["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).toContain(
        "pick_result_file",
      );
      const now = path.join(copies, one.file);
      expect(yield* s.library.locate(one.result, now, false)).toMatchObject({
        files: [
          { _tag: "relocated", to: now, by: "hash" },
          { _tag: "relocated", to: path.join(copies, two.file), by: "hash" },
        ],
      });
      expect(yield* s.library.resultRecord(two.result)).toMatchObject({
        state: "present",
        files: [{ path: path.join(copies, two.file) }],
      });
    }),
);

// Bug: the drive an old download was on, renamed or given another letter
// since, left its files offline for good, with no way to say where they are.
it.effect(
  "an old download on a drive that never came back under its name offers a pick, and one pick brings back every old download of that drive that is at the same place on the renamed one, which Remove then takes, never a file that isn't known to be its own",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const old: Array<{ result: string; path: string }> = [];
      for (const [task, title, folder] of [
        ["t1", "One", "Show"],
        ["t2", "Two", "Other"],
        ["t3", "Three", "Other"],
      ] as const) {
        const item = { site: "fake", id: task, link: `https://fake.test/${task}` };
        yield* s.library.begin(s.making(task, { item, folder: path.join(s.folder, folder) }), 1);
        const d = yield* s.deliver(task, title, big(title));
        old.push({ result: d.result, path: d.files[0]!.path });
      }
      const [one, two, three] = old as [(typeof old)[0], (typeof old)[0], (typeof old)[0]];
      // As the import records files on a drive that is away: never seen, unread.
      yield* s.db
        .sql`UPDATE library_files SET volume = 'mount:old', seen = NULL, hash = '', file_id = NULL`;
      yield* s.db.sql`UPDATE library_results SET volume = 'mount:old'`;
      yield* s.db
        .sql`INSERT INTO library_files (result, output, part, path, volume, size, hash, mtime)
        SELECT result, 'subtitles', '1', replace(path, '.mp4', '.en.srt'), volume, 5, '', 0
        FROM library_files WHERE result = ${one.result}`;
      // Another file is where the third was, and the user's own where the subtitles were.
      fs.writeFileSync(three.path, "another");
      const own = one.path.replace(".mp4", ".en.srt");
      fs.writeFileSync(own, "the user's own subtitles");
      const record = (id: string) =>
        Effect.map(s.library.resultRecord(id), (r) => ({
          state: r!["state"],
          pick: (r!["actions"] as ReadonlyArray<{ code: string }>).some(
            (a) => a.code === "pick_result_file",
          ),
        }));
      expect(yield* record(one.result)).toEqual({ state: "offline", pick: true });
      expect(yield* s.library.locate(one.result, one.path, false)).toMatchObject({
        files: [
          { _tag: "relocated", to: one.path, by: "pick", changed: false },
          { _tag: "relocated", to: two.path, by: "pick", changed: false },
        ],
      });
      expect((yield* record(one.result)).state).toBe("present");
      expect((yield* record(two.result)).state).toBe("present");
      expect(yield* record(three.result)).toEqual({ state: "offline", pick: true });
      expect(yield* s.library.removeResult(one.result, undefined, "remove", 10)).toMatchObject({
        _tag: "removed",
      });
      expect([fs.existsSync(one.path), fs.existsSync(own)]).toEqual([false, true]);
    }),
);

it.effect(
  "the files nearby a pick, asked of a search fiber the core quit before it ran them, are looked for at the next start",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const show = path.join(s.folder, "Show");
      yield* s.library.begin(s.making("t1", { folder: show }), 1);
      const one = yield* s.deliver("t1", "One", big("one"));
      yield* s.library.begin(s.making("t2", { item: two, folder: show }), 1);
      const other = yield* s.deliver("t2", "Two", big("two"));
      const moved = path.join(s.dir, "Moved");
      fs.renameSync(show, moved);
      const at = (f: string) => path.join(moved, path.relative(show, f));
      // Its file's time changed, so the nearby pass reads it to match it.
      fs.utimesSync(at(other.files[0]!.path), new Date(), new Date(2020, 1, 1));
      // A core that quits while its search fiber reads the pick's nearby
      // files: its read never ends, and the next start finds the file alone.
      const quitting = s.restart();
      yield* Effect.forkChild(quitting.runChecks, { startImmediately: true });
      const reading = Promise.withResolvers<void>();
      const dead = Promise.withResolvers<string>();
      const real = fileOps.hash;
      fileOps.hash = (f, alive, digest) => {
        if (f !== at(other.files[0]!.path)) return real(f, alive, digest);
        reading.resolve();
        return dead.promise;
      };
      yield* Effect.gen(function* () {
        yield* quitting.locate(one.result, at(one.files[0]!.path), false);
        yield* Effect.promise(() => reading.promise);
      }).pipe(Effect.ensuring(Effect.sync(() => void (fileOps.hash = real))));
      expect(pathOf((yield* s.restart().resultRecord(other.result))!)).toBe(other.files[0]!.path);
      const { lib, until } = yield* startedOn(s);
      yield* until(other.result, (r) => pathOf(r) === at(other.files[0]!.path));
      expect(pathOf((yield* lib.resultRecord(other.result))!)).toBe(at(other.files[0]!.path));
      dead.resolve("");
    }),
);

// A delivery's work folder and the trash hold copies of files that are no
// result's own: a watch tells of them all the same, on macOS.
it.effect(
  "a watch's event in a work folder or the trash is never indexed, so no missing file is relocated there",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const item = (id: string) => ({ site: "fixture", id, link: `https://fixture.test/${id}` });
      const made: Array<Delivered & { _tag: "delivered" }> = [];
      for (const [i, id] of ["one", "two", "three"].entries()) {
        yield* s.library.begin(s.making(`t${i}`, { item: item(id) }), 1);
        made.push(yield* s.deliver(`t${i}`, id, big(id)));
      }
      const [d1, d2, d3] = made as [(typeof made)[0], (typeof made)[0], (typeof made)[0]];
      const watched = Promise.withResolvers<void>();
      s.watches.armed.push(watched.resolve);
      const { lib, until } = yield* startedOn(s);
      // Before it, what the watch tells is heard by nobody.
      yield* Effect.promise(() => watched.promise);
      // A first search indexes the folder.
      const to2 = path.join(s.folder, "two moved.mp4");
      moveTo(d2.files[0]!.path, to2);
      yield* lib.check([d2.result]);
      yield* until(d2.result, (r) => pathOf(r) === to2);
      const hidden = [
        path.join(s.folder, ".arroxy-t9", "one.mp4"),
        path.join(s.folder, ".Trashes", "501", "one.mp4"),
      ];
      for (const h of hidden) {
        fs.mkdirSync(path.dirname(h), { recursive: true });
        fs.copyFileSync(d1.files[0]!.path, h);
      }
      s.watches.tell(hidden);
      fs.rmSync(d1.files[0]!.path);
      yield* lib.check([d1.result]);
      // Searched for after the first, so once it is relocated the first was searched for.
      const to3 = path.join(s.folder, "three moved.mp4");
      moveTo(d3.files[0]!.path, to3);
      s.watches.tell([to3]);
      yield* lib.check([d3.result]);
      yield* until(d3.result, (r) => pathOf(r) === to3);
      expect((yield* lib.resultRecord(d1.result))!["state"]).toBe("not_found");
    }),
);

// Bug: Find it took the copy, which Remove would then have trashed.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["EBUSY", "EACCES"] as const)(
  "Find it never takes a copy for a file retagged and moved that can't be read just then (%s), but shows that file, and finds it once it reads",
  (code) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      fs.copyFileSync(d.files[0]!.path, path.join(s.folder, "Copy.mp4"));
      // As a check at this time records it.
      yield* s.db.sql`UPDATE library_files SET seen = ${Date.now() * 1000}`;
      fs.appendFileSync(d.files[0]!.path, " with tags");
      const mine = path.join(s.folder, "Mine.mp4");
      moveTo(d.files[0]!.path, mine);
      const real = fileOps.hash;
      yield* Effect.addFinalizer(() => Effect.sync(() => void (fileOps.hash = real)));
      fileOps.hash = (f, alive, digest) =>
        f === mine
          ? Promise.reject(Object.assign(new Error(`${code}: open '${f}'`), { code }))
          : real(f, alive, digest);
      expect(yield* s.library.locate(d.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located", candidates: [mine] }],
      });
      fileOps.hash = real;
      // A drive that keeps no time a file was made leaves it a candidate.
      if (fs.statSync(mine).birthtimeMs === 0) return;
      expect(yield* s.library.locate(d.result, undefined, false)).toMatchObject({
        files: [{ _tag: "relocated", to: mine, by: "id" }],
      });
    }),
);

// Bug: the search's kept hash of a file edited in place, keeping its file
// ID, size and time, still named it, so the search ended at it, and a
// true copy elsewhere waited for the next search.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["Find it", "the search fiber"] as const)(
  "a file edited in place between the search's read and the write is passed over for a true copy in the same search, by %s",
  (by) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      // P, read first, is edited after the search read it; Q is a true copy.
      const p = path.join(s.folder, "P.mp4");
      const q = path.join(s.folder, "Q.mp4");
      fs.copyFileSync(d.files[0]!.path, p);
      fs.copyFileSync(d.files[0]!.path, q);
      fs.rmSync(d.files[0]!.path);
      // Whole seconds, so setting the time back restores it exactly.
      const mtime = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000);
      fs.utimesSync(p, mtime, mtime);
      const real = fileOps.hash;
      let reads = 0;
      fileOps.hash = async (f, alive, digest) => {
        const h = await real(f, alive, digest);
        if (f === p && reads++ === 0) {
          fs.writeFileSync(p, big("two"));
          fs.utimesSync(p, mtime, mtime);
        }
        return h;
      };
      yield* Effect.addFinalizer(() => Effect.sync(() => void (fileOps.hash = real)));
      if (by === "Find it")
        expect(yield* s.library.locate(d.result, undefined, false)).toMatchObject({
          files: [{ _tag: "relocated", to: q, by: "hash" }],
        });
      else {
        const { lib, until } = yield* startedOn(s);
        yield* lib.check([d.result]);
        yield* until(d.result, (r) => pathOf(r) === q);
      }
      expect(reads).toBeGreaterThan(1);
      expect(fs.readFileSync(p, "utf8")).toBe(big("two"));
    }),
);

// What Find it says of a file that changed, or whose drive stopped answering,
// between its match and the write.
it.effect(
  "a file whose drive stops answering as it is read again before the write is a folder that didn't answer for a search, and offline, naming the file, for the user's pick",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      const p = path.join(s.folder, "P.mp4");
      fs.copyFileSync(d.files[0]!.path, p);
      fs.rmSync(d.files[0]!.path);
      // The second read of P, just before the write, finds the drive gone.
      const real = fileOps.hash;
      const dropsOnSecondRead = () => {
        let reads = 0;
        fileOps.hash = (f, alive, digest) =>
          f === p && reads++ === 1
            ? Promise.reject(new Offline({ path: f }))
            : real(f, alive, digest);
      };
      dropsOnSecondRead();
      const searched = yield* s.library
        .locate(d.result, undefined, false)
        .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.hash = real))));
      expect(searched).toMatchObject({
        files: [{ _tag: "not_located", why: "folder_offline" }],
      });
      expect((searched as { files: ReadonlyArray<object> }).files[0]).not.toHaveProperty("file");
      dropsOnSecondRead();
      const picked = yield* s.library
        .locate(d.result, p, false)
        .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.hash = real))));
      expect(picked).toMatchObject({
        files: [{ _tag: "not_located", why: "offline", file: p }],
      });
      expect((yield* s.library.resultRecord(d.result))!["state"]).toBe("not_found");
    }),
);

it.effect(
  "a picked file that changes between its read and the write is unreadable, naming the file, not a file no look-in folder holds",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      const picked = path.join(s.folder, "Picked.mp4");
      fs.copyFileSync(d.files[0]!.path, picked);
      fs.rmSync(d.files[0]!.path);
      const real = fileOps.hash;
      let reads = 0;
      fileOps.hash = async (f, alive, digest) => {
        const h = await real(f, alive, digest);
        if (f === picked && reads++ === 0) fs.writeFileSync(picked, big("another one, longer"));
        return h;
      };
      const located = yield* s.library
        .locate(d.result, picked, false)
        .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.hash = real))));
      expect(located).toMatchObject({
        files: [{ _tag: "not_located", why: "unreadable", file: picked }],
      });
      expect((yield* s.library.resultRecord(d.result))!["state"]).toBe("not_found");
    }),
);

// Taken for the download, it would go to the trash with it.
it.effect(
  "a search for a missing download never takes a copy of it in a folder of the person's own, listed yet or not, also a whole drive, which Find it takes once the person picks it, but follows the file itself there",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const one = yield* s.deliver("t1", "One", big("one"));
      const was = one.files[0]!.path;
      const to = path.join(s.folder, "Mine", "One.mp4");
      fs.mkdirSync(path.dirname(to));
      fs.copyFileSync(was, to);
      const away = path.join(s.dir, "away.mp4");
      moveTo(was, away);
      yield* s.db.sql`INSERT INTO library_folders (id, volume, path, added, state)
        VALUES ('d1', 'mount:usb', 'Mine', 1, 'idle')`;
      const search = Effect.gen(function* () {
        yield* s.library.locate(one.result, undefined, false);
        const r = (yield* s.library.resultRecord(one.result)) as Rec;
        return r["state"] === "present" ? pathOf(r) : r["state"];
      });
      expect(yield* search).toBe("not_found");
      yield* s.db.sql`UPDATE library_folders SET path = ''`;
      expect(yield* search).toBe("not_found");
      yield* s.library.locate(one.result, to, false);
      expect(yield* search).toBe(to);
      const renamed = path.join(s.folder, "Mine", "Renamed.mp4");
      moveTo(to, renamed);
      expect(yield* search).toBe(renamed);
    }),
);

// Another result or a delivery can take a file between the search and the
// write: the write itself refuses it.
it.effect(
  "a relocation is refused when, between its search and its write, another result records the file or a delivery is placing one there",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const one = yield* s.deliver("t1", "One", big("one"));
      yield* s.library.begin(s.making("t2", { item: two }), 1);
      const other = yield* s.deliver("t2", "Two", big("two"));
      fs.rmSync(one.files[0]!.path);
      const picked = path.join(s.folder, "Pickéd.mp4");
      fs.writeFileSync(picked, big("picked"));
      const size = fs.statSync(picked).size;
      // Runs `meanwhile` while the pick is read.
      const pickWith = (meanwhile: Effect.Effect<unknown, unknown>) =>
        Effect.acquireUseRelease(
          Effect.sync(() => {
            const real = fileOps.hash;
            fileOps.hash = async (f, alive, digest) => {
              if (f === picked) await Effect.runPromise(Effect.orDie(meanwhile));
              return real(f, alive, digest);
            };
            return real;
          }),
          () => s.library.locate(one.result, picked, false),
          (real) => Effect.sync(() => void (fileOps.hash = real)),
        );
      const taken = {
        _tag: "located",
        files: [{ _tag: "not_located", why: "taken", file: picked }],
      };
      expect(
        yield* pickWith(
          s.db.sql`INSERT INTO library_files (result, output, path, volume, size, hash, mtime)
            VALUES (${other.result}, 'thumbnail', 'Pickéd.mp4', 'mount:usb', ${size}, 'h', 1)`,
        ),
      ).toMatchObject(taken);
      yield* s.db.sql`DELETE FROM library_files WHERE path = 'Pickéd.mp4'`;
      expect(
        yield* pickWith(
          s.db.sql`INSERT INTO library_making_files
            (task, source, volume, dest, hash, size, placeholder)
            VALUES ('t9', 'w', 'mount:usb', 'Pickéd.mp4', 'h', ${size}, 0)`,
        ),
      ).toMatchObject(taken);
      yield* s.db.sql`DELETE FROM library_making_files`;
      const st = fs.statSync(picked, { bigint: true });
      const linked = path.join(s.folder, "Elsewhere.mp4");
      const missing = (yield* s.db.sql<{ path: string }>`
        SELECT path FROM library_files WHERE result = ${one.result} AND output = 'media'`)[0]!.path;
      // Each of the write's other guards, one change at a time while the
      // pick is read: the file stays where it was recorded.
      for (const [meanwhile, undo] of [
        [
          s.db.sql`UPDATE library_results SET deleted = made WHERE id = ${one.result}`,
          s.db.sql`UPDATE library_results SET deleted = NULL WHERE id = ${one.result}`,
        ],
        [
          s.db.sql`INSERT INTO library_replacing (result, task, volume, source, dest, old, old_hash,
            new_hash, size, record) VALUES (${one.result}, 't9', 'mount:usb', 'w', 'New.mp4',
            ${missing}, 'h', 'h', ${size}, '{}')`,
          s.db.sql`DELETE FROM library_replacing`,
        ],
        [
          s.db.sql`INSERT INTO library_making_files
            (task, source, volume, dest, hash, size, placeholder, was)
            VALUES ('t9', 'w', 'mount:usb', 'Elsewhere.mp4', 'h', ${size}, 0, ${missing})`,
          s.db.sql`DELETE FROM library_making_files`,
        ],
        [
          s.db.sql`INSERT INTO library_making_files
            (task, source, volume, dest, hash, size, placeholder, was)
            VALUES ('t9', 'w', 'mount:usb', 'Elsewhere.mp4', 'h', ${size}, 0, 'Pickéd.mp4')`,
          s.db.sql`DELETE FROM library_making_files`,
        ],
        // The place as a case-blind drive compares it.
        [
          s.db.sql`INSERT INTO library_making_files
            (task, source, volume, dest, hash, size, placeholder)
            VALUES ('t9', 'w', 'mount:usb', 'pickéd.MP4', 'h', ${size}, 0)`,
          s.db.sql`DELETE FROM library_making_files`,
        ],
        [
          s.db.sql`INSERT INTO library_files (result, output, path, volume, size, hash, mtime)
            VALUES (${other.result}, 'thumbnail', 'PICKÉD.mp4', 'mount:usb', ${size}, 'h', 1)`,
          s.db.sql`DELETE FROM library_files WHERE path = 'PICKÉD.mp4'`,
        ],
        [
          s.db.sql`INSERT INTO library_making_files
            (task, source, volume, dest, hash, size, placeholder, was)
            VALUES ('t9', 'w', 'mount:usb', 'Elsewhere.mp4', 'h', ${size}, 0, 'PICKÉD.mp4')`,
          s.db.sql`DELETE FROM library_making_files`,
        ],
        // The same file under two names, the other one recorded.
        [
          Effect.andThen(
            Effect.sync(() => fs.linkSync(picked, linked)),
            s.db
              .sql`INSERT INTO library_files (result, output, path, volume, size, hash, mtime, file_id)
              VALUES (${other.result}, 'thumbnail', 'Elsewhere.mp4', 'mount:usb', ${size}, 'h', 1,
                ${`${st.dev}:${st.ino}`})`,
          ),
          Effect.andThen(
            Effect.sync(() => fs.rmSync(linked)),
            s.db.sql`DELETE FROM library_files WHERE path = 'Elsewhere.mp4'`,
          ),
        ],
      ] as const) {
        expect(yield* pickWith(meanwhile)).toMatchObject(taken);
        expect(
          (yield* s.db.sql<{ path: string }>`
            SELECT path FROM library_files WHERE result = ${one.result} AND output = 'media'`)[0]!
            .path,
        ).toBe(missing);
        yield* undo;
      }
      expect((yield* s.library.resultRecord(one.result))!["state"]).toBe("not_found");
      // With none of them in the way the same pick lands.
      expect(yield* pickWith(Effect.void)).toMatchObject({
        files: [{ _tag: "relocated", to: picked }],
      });
    }),
);

// Bug: a removed download kept its place and its file's ID, which Linux
// gives to the next file made, so the download that got them was "not
// found" for good once moved, and Find it said its file was taken.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["removed since", true],
  ["whose file was deleted outside Arroxy", false],
] as const)(
  "a moved file is found where it went, and back at its first place, though its file ID is on record for an earlier download, %s",
  ([, remove]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1", { item: two }), 1);
      const old = yield* s.deliver("t1", "One", big("older"));
      if (remove)
        expect(
          (yield* s.library.removeResult(old.result, undefined, "remove", 9 as Micros))._tag,
        ).toBe("removed");
      else {
        fs.rmSync(old.files[0]!.path);
        yield* s.library.check([old.result]);
      }
      yield* s.library.begin(s.making("t2"), 1);
      // Only a removed one's place is free again.
      const d = yield* s.deliver("t2", remove ? "One" : "Other", big("one"));
      const at = d.files[0]!.path;
      yield* s.db.sql`UPDATE library_files SET file_id =
        (SELECT file_id FROM library_files WHERE result = ${d.result}) WHERE result = ${old.result}`;
      const away = path.join(s.folder, "Moved", "Mine.mp4");
      for (const [from, to] of [
        [at, away],
        [away, at],
      ] as const) {
        moveTo(from, to);
        expect(yield* s.library.locate(d.result, undefined, false)).toMatchObject({
          files: [{ _tag: "relocated", to }],
        });
      }
    }),
);

// Bug: a file moved to a share whose server had given its number to a deleted
// download's file was not found, and a pick of it was refused as another
// download's, since only a file still on its own volume was known by its ID.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["Find it", false],
  ["a pick", true],
] as const)(
  "a file moved to another drive is found there by %s, though that drive gave it the ID on record for a download whose file was deleted, and is never taken for that one's",
  ([, picked]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1", { item: two }), 1);
      const old = yield* s.deliver("t1", "One", big("older"));
      fs.rmSync(old.files[0]!.path);
      yield* s.library.begin(s.making("t2", { folder: path.join(s.dir, "own") }), 1);
      const d = yield* s.deliver("t2", "Other", big("one"));
      yield* s.library.check([old.result]);
      // The move keeps the ID here, as both drives are folders of one disk.
      yield* s.db.sql`UPDATE library_files SET file_id =
        (SELECT file_id FROM library_files WHERE result = ${d.result}) WHERE result = ${old.result}`;
      // The move keeps when the file was made: before the deleted one's was last seen.
      yield* s.db.sql`UPDATE library_files SET seen = ${(Date.now() + 1000) * 1000}`;
      const to = path.join(s.folder, "Moved", "Mine.mp4");
      moveTo(d.files[0]!.path, to);
      expect(yield* s.library.locate(old.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located" }],
      });
      expect(yield* s.library.locate(d.result, picked ? to : undefined, false)).toMatchObject({
        files: [{ _tag: "relocated", to }],
      });
    }),
);

it.effect(
  "a file moved and touched is never taken for another download's with the same contents, so removing that one leaves it",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1", { item: two }), 1);
      const one = yield* s.deliver("t1", "One", big("same"));
      yield* s.library.begin(s.making("t2", { folder: path.join(s.dir, "own") }), 1);
      const lost = yield* s.deliver("t2", "Other", big("same"));
      fs.rmSync(lost.files[0]!.path);
      const to = path.join(s.folder, "Moved", "Mine.mp4");
      moveTo(one.files[0]!.path, to);
      fs.utimesSync(to, 1, 1);
      yield* s.library.check([one.result, lost.result]);
      expect(yield* s.library.locate(lost.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located" }],
      });
      expect(yield* removed(s, lost.result)).toBe("removed");
      expect(fs.existsSync(to)).toBe(true);
      expect(yield* s.library.locate(one.result, undefined, false)).toMatchObject({
        files: [{ _tag: "relocated", to }],
      });
    }),
);

// The newer one's file took the older one's place, so only the newer one
// has its file ID on record once it moved.
it.effect(
  "a moved file whose name an older download once had is never taken for the older one's, so removing that one leaves it",
  () =>
    Effect.gen(function* () {
      for (const edited of [false, true]) {
        const s = yield* setup;
        const { old, newer, at } = yield* nameTakenOver(s);
        yield* s.library.check([old, newer]);
        // As a check at this time records it.
        yield* s.db.sql`UPDATE library_files SET seen = ${(Date.now() + 1000) * 1000}`;
        if (edited) fs.appendFileSync(at, " edited");
        const to = path.join(s.folder, "Moved", "Mine.mp4");
        moveTo(at, to);
        expect(yield* s.library.locate(old, undefined, false)).toMatchObject({
          files: [{ _tag: "not_located" }],
        });
        // Edited too: the older one lost the place, and with it the file's ID.
        expect(yield* s.library.locate(newer, undefined, false)).toMatchObject({
          files: [{ _tag: "relocated", to }],
        });
        expect(yield* removed(s, old)).toBe("removed");
        expect(fs.existsSync(to)).toBe(true);
      }
    }),
);

// ---- Removing one of two results recorded at one path (ARCHITECTURE.md,
// Library, "Removing a result keeps its record as deleted").

// Item `two` downloaded, its file deleted outside Arroxy, and item `one`
// downloaded to the name it left, in the spelling `named`.
const nameTakenOver = (s: Effect.Success<typeof setup>, named = "Їжак") =>
  Effect.gen(function* () {
    yield* s.library.begin(s.making("t1", { item: two }), 1);
    const old = yield* s.deliver("t1", "Їжак", big("old"));
    const kept = path.join(s.dir, "kept.mp4");
    moveTo(old.files[0]!.path, kept);
    yield* s.library.begin(s.making("t2"), 1);
    const newer = yield* s.deliver("t2", named, big("newer"));
    return { old: old.result, newer: newer.result, at: newer.files[0]!.path, kept };
  });
// What a file holds, undefined when none is there.
const contentOf = (file: string) =>
  fs.existsSync(file) ? fs.readFileSync(file, "utf8") : undefined;
const removed = (s: Effect.Success<typeof setup>, id: string) =>
  Effect.map(s.library.removeResult(id, undefined, "remove", 9 as Micros), (r) => r._tag);

// Bug: a check takes whatever lies at a result's path for its file, so
// removing the old result sent the newer one's only file to the trash.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["as downloaded", () => Effect.void],
  [
    "edited since",
    (_s: Effect.Success<typeof setup>, at: string) =>
      Effect.sync(() => fs.appendFileSync(at, "edit")),
  ],
  ...[false, true].map(
    (edited) =>
      [
        `moved away, followed${edited ? ", edited there" : ""}, and moved back`,
        (s: Effect.Success<typeof setup>, at: string, newer: string) =>
          Effect.gen(function* () {
            const to = path.join(s.folder, "Moved", "Mine.mp4");
            moveTo(at, to);
            yield* s.library.locate(newer, undefined, false);
            const followed = pathOf((yield* s.library.resultRecord(newer))!);
            if (followed !== to) return yield* Effect.die(`not followed: ${followed}`);
            // As a check at this time records it.
            yield* s.db.sql`UPDATE library_files SET seen = ${(Date.now() + 1000) * 1000}`;
            if (edited) fs.appendFileSync(to, "edit");
            moveTo(to, at);
          }),
      ] as const,
  ),
] as const)(
  "removing a result whose deleted file's name a newer download took leaves the newer one's file, %s",
  ([, then]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { old, newer, at } = yield* nameTakenOver(s);
      yield* then(s, at, newer);
      const content = fs.readFileSync(at, "utf8");
      yield* s.library.check([old, newer]);
      expect(yield* removed(s, old)).toBe("removed");
      expect(contentOf(at)).toBe(content);
    }),
);

// Bug: a check compared the file at a result's path only with results recorded
// at that path, so a film moved there from another drive was taken for the
// deleted one's, and went to the trash with it.
const movedOnto = (s: Effect.Success<typeof setup>, film: string) =>
  Effect.gen(function* () {
    yield* s.library.begin(s.making("t1", { item: two }), 1);
    const old = yield* s.deliver("t1", "One", big("older"));
    yield* s.library.begin(s.making("t2", { folder: path.join(s.dir, "own") }), 1);
    const newer = yield* s.deliver("t2", "One", film);
    // Downloaded a while before the other.
    yield* s.db.sql`UPDATE library_files SET mtime = mtime - 60000 WHERE result = ${old.result}`;
    const at = old.files[0]!.path;
    fs.rmSync(at);
    moveTo(newer.files[0]!.path, at);
    return { old: old.result, newer: newer.result, at };
  });
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [" by its contents", big("one"), "touched"],
  [" by its time when both hold the same film", big("older"), undefined],
  [" by its time and a pick when its contents were never read", big("one"), "unread"],
] as const)(
  "a film moved from another drive to the name of a deleted download's film stays when the deleted one's is removed, and is found for its own%s",
  ([, film, then]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { old, newer, at } = yield* movedOnto(s, film);
      const unread = then === "unread";
      if (then === "touched") fs.utimesSync(at, 1, 1);
      if (unread) yield* s.db.sql`UPDATE library_files SET hash = '' WHERE result = ${newer}`;
      yield* s.library.check([old, newer]);
      expect(yield* s.library.locate(old, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located" }],
      });
      expect(yield* s.library.locate(newer, unread ? at : undefined, false)).toMatchObject({
        files: [{ _tag: "relocated", to: at }],
      });
      expect(yield* removed(s, old)).toBe("removed");
      expect(contentOf(at)).toBe(film);
    }),
);

it.effect(
  "a changed file at a download's place that may be another download's and can't be read just then stays when the download is removed",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { old, at } = yield* movedOnto(s, big("one"));
      fs.utimesSync(at, 1, 1);
      const real = fileOps.hash;
      yield* Effect.addFinalizer(() => Effect.sync(() => void (fileOps.hash = real)));
      fileOps.hash = (f) =>
        Promise.reject(Object.assign(new Error(`EBUSY: open '${f}'`), { code: "EBUSY" }));
      expect(yield* removed(s, old)).toBe("refused");
      expect(contentOf(at)).toBe(big("one"));
    }),
);

it.effect("removing the newer of two results at one path sends its file to the trash", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const { old, newer, at } = yield* nameTakenOver(s);
    yield* s.library.check([old, newer]);
    const read = (yield* s.library.resultRecord(old))!["revision"];
    expect(yield* removed(s, newer)).toBe("removed");
    expect(fs.existsSync(at)).toBe(false);
    expect(fs.readdirSync(s.trash.at)).toEqual([path.basename(at)]);
    // Read while the file was there, as when one Remove takes both.
    const older = yield* s.library.removeResult(old, read, "remove", 9 as Micros);
    expect(older._tag).toBe("removed");
  }),
);

it.effect(
  "an old result's own file put back at a path a newer result records goes when the old one is removed, and stays when the newer is",
  () =>
    Effect.gen(function* () {
      for (const goes of ["old", "newer"] as const) {
        const s = yield* setup;
        const made = yield* nameTakenOver(s);
        fs.rmSync(made.at);
        moveTo(made.kept, made.at);
        yield* s.library.check([made.old, made.newer]);
        expect(yield* removed(s, made[goes])).toBe("removed");
        expect(fs.existsSync(made.at), goes).toBe(goes === "newer");
      }
    }),
);

it.effect(
  "removing both results at one path on a drive with no trash asks about its file once, for the result whose file it is, and deletes it on the yes",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { old, newer, at } = yield* nameTakenOver(s);
      s.trash.none = true;
      const goesToo = (r: string) => Effect.succeed(r === old || r === newer);
      const remove = (id: string, how: "look" | "remove", ...agreed: ReadonlyArray<string>) =>
        s.library.removeResult(id, undefined, how, 9 as Micros, { goesToo, agreed });
      expect(yield* remove(old, "look")).toMatchObject({ _tag: "removed" });
      expect(yield* remove(newer, "look")).toMatchObject({
        _tag: "refused",
        files: [{ path: at, why: "no_trash" }],
      });
      expect(yield* remove(old, "remove")).toMatchObject({ _tag: "removed" });
      expect(fs.existsSync(at)).toBe(true);
      expect(yield* remove(newer, "remove", at)).toMatchObject({ _tag: "removed" });
      expect(fs.existsSync(at)).toBe(false);
    }),
);

// The drive decides whether two spellings are one place: macOS's and
// Windows' are case-blind, Linux's are not.
it.effect(
  "removing a result whose deleted file's name was taken in another case leaves the newer file, and takes its own put back beside it on a drive that tells them apart",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { old, newer, at, kept } = yield* nameTakenOver(s, "їжак");
      const olds = path.join(s.folder, "Їжак.mp4");
      const blind = fs.existsSync(olds);
      if (!blind) moveTo(kept, olds);
      // Edited, so neither record's size and time say whose a file is.
      for (const f of blind ? [at] : [at, olds]) fs.appendFileSync(f, "edit");
      yield* s.library.check([old, newer]);
      expect(yield* removed(s, old)).toBe("removed");
      expect(contentOf(at)).toBe(`${big("newer")}edit`);
      if (!blind) expect(fs.existsSync(olds)).toBe(false);
    }),
);

it.effect(
  "removing a result whose deleted file's name a delivery just took, in its case or another, not yet recorded, leaves the delivery's file",
  () =>
    Effect.gen(function* () {
      for (const named of ["One", "ONE"]) {
        const s = yield* setup;
        yield* s.library.begin(s.making("t1", { item: two }), 1);
        const old = yield* s.deliver("t1", "One", big("old"));
        fs.rmSync(old.files[0]!.path);
        yield* s.library.begin(s.making("t2"), 1);
        const at = path.join(s.folder, `${named}.mp4`);
        let tag: string | undefined;
        // The delivery reads its placed file's time before it records it.
        s.looks.stat = (file, stat) => {
          if (file !== at || !fs.existsSync(at)) return stat(file);
          s.looks.stat = (f, read) => read(f);
          return Effect.andThen(
            Effect.orDie(Effect.tap(removed(s, old.result), (t) => Effect.sync(() => (tag = t)))),
            stat(file),
          );
        };
        yield* s.deliver("t2", named, big("newer"));
        expect(tag).toBe("removed");
        expect(contentOf(at), named).toBe(big("newer"));
      }
    }),
);

it.effect(
  "removing a result whose deleted file's name an older result's remake took leaves the remade file, edited since",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const older = yield* s.deliver("t1", "One", big("one"));
      yield* s.library.begin(s.making("t2", { item: two }), 1);
      const newer = yield* s.deliver("t2", "Two", big("two"));
      const at = path.join(s.folder, "One.mkv");
      // As if the newer one had been delivered as `One.mkv`, since deleted.
      fs.rmSync(newer.files[0]!.path);
      yield* s.db.sql`UPDATE library_files SET path = 'One.mkv' WHERE result = ${newer.result}`;
      const from = path.join(s.folder, ".arroxy-t1", "new.mkv");
      fs.mkdirSync(path.dirname(from), { recursive: true });
      fs.writeFileSync(from, big("remade"));
      expect(yield* s.library.replace("t1", older.result, { from, ext: "mkv" }, {})).toMatchObject({
        _tag: "replaced",
        path: at,
      });
      fs.appendFileSync(at, "edit");
      expect(yield* removed(s, newer.result)).toBe("removed");
      expect(contentOf(at)).toBe(`${big("remade")}edit`);
    }),
);

it.effect(
  "a file two results both hold with its size and time, as an older core left them, stays when either is removed, also when the other was to go too but stays, and goes with the last",
  () =>
    Effect.gen(function* () {
      for (const first of ["old", "newer"] as const) {
        const s = yield* setup;
        const made = yield* nameTakenOver(s);
        yield* s.db.sql`UPDATE library_files SET
          size = (SELECT size FROM library_files WHERE result = ${made.newer}),
          mtime = (SELECT mtime FROM library_files WHERE result = ${made.newer})`;
        yield* sharedAsBefore(s, made.newer, false);
        const last = made[first === "old" ? "newer" : "old"];
        const goBoth = (id: string, revision?: string) =>
          Effect.map(
            s.library.removeResult(id, revision, "remove", 9 as Micros, {
              goesToo: () => Effect.succeed(true),
            }),
            (r) => r._tag,
          );
        expect(yield* goBoth(made[first])).toBe("removed");
        expect(yield* goBoth(last, "999")).toBe("changed_since");
        expect(contentOf(made.at), first).toBe(big("newer"));
        expect(yield* removed(s, last)).toBe("removed");
        expect(contentOf(made.at), first).toBeUndefined();
      }
    }),
);

it.effect(
  "removing a result whose file can't be read while another result records its path is refused, naming the file, until it can be; an unread file no other result records goes",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { newer, at } = yield* nameTakenOver(s);
      const three = { site: "fixture", id: "three", link: "https://fixture.test/three" };
      yield* s.library.begin(s.making("t3", { item: three }), 1);
      const alone = yield* s.deliver("t3", "Alone", big("alone"));
      s.trash.unreadable = true;
      expect(yield* s.library.removeResult(newer, undefined, "remove", 9 as Micros)).toMatchObject({
        _tag: "refused",
        files: [{ path: at, why: "refused" }],
      });
      expect(contentOf(at)).toBe(big("newer"));
      expect(yield* removed(s, alone.result)).toBe("removed");
      expect(contentOf(alone.files[0]!.path)).toBeUndefined();
      s.trash.unreadable = false;
      expect(yield* removed(s, newer)).toBe("removed");
      expect(contentOf(at)).toBeUndefined();
    }),
);

it.effect(
  "removing a result whose file was replaced by a hard link to another result's takes the link and leaves the other's file",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const one = yield* s.deliver("t1", "One", big("one"));
      yield* s.library.begin(s.making("t2", { item: two }), 1);
      const other = yield* s.deliver("t2", "Two", big("two"));
      const at = one.files[0]!.path;
      fs.rmSync(at);
      fs.linkSync(other.files[0]!.path, at);
      expect(yield* removed(s, one.result)).toBe("removed");
      expect(contentOf(at)).toBeUndefined();
      expect(contentOf(other.files[0]!.path)).toBe(big("two"));
    }),
);

// Bug: with another file at its owner's place, a renamed file was taken for
// a hard link, so removing the download whose name it had got trashed it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["renumbered", [2, 3, 4], false],
  ["renumbered and checked since", [2, 3, 4], true],
  ["given each other's names", [1, 3, 2], false],
  ["given each other's names and checked since", [1, 3, 2], true],
] as const)(
  "removing a result whose name another's file took leaves that file, the files %s",
  ([, to, checked]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      const nth = (n: number) => path.join(s.folder, `0${n}.mp4`);
      const contents = ["a", "bb", "ccc"].map(big);
      const made: Array<string> = [];
      for (const [i, content] of contents.entries()) {
        const id = `n${i + 1}`;
        const item = { site: "fixture", id, link: `https://fixture.test/${id}` };
        yield* s.library.begin(s.making(`t${i + 1}`, { item }), 1);
        made.push((yield* s.deliver(`t${i + 1}`, `0${i + 1}`, content)).result);
      }
      for (const i of contents.keys()) fs.renameSync(nth(i + 1), `${nth(i + 1)}.aside`);
      for (const [i, n] of to.entries()) fs.renameSync(`${nth(i + 1)}.aside`, nth(n));
      if (checked) yield* s.library.check(made);
      expect(yield* removed(s, made[2]!)).toBe("removed");
      expect(to.map((n) => contentOf(nth(n)))).toEqual(contents);
    }),
);

// Bug: the search a removal's own trashing set off gave the result a copy
// the user kept, which pressing Remove again then trashed.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [
    "left one file the trash refused",
    (s: Effect.Success<typeof setup>) => {
      s.trash.refuses = path.join(s.folder, "One.en.srt");
      return () => void (s.trash.refuses = false);
    },
  ],
  [
    "met its drive leaving as the first file had gone",
    (s: Effect.Success<typeof setup>) => {
      s.trash.during = () => {
        s.trash.during = () => undefined;
        s.usb.beforeLook.push(() => void (s.usb.state.mounted = false));
      };
      return () => void (s.usb.state.mounted = true);
    },
  ],
] as const)(
  "a removal that %s takes no copy of the user's own in place of what went, pressed again too",
  ([, hinder]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const d = yield* s.deliver("t1", "One", big("one"));
      const w = path.join(s.folder, ".arroxy-t1");
      fs.mkdirSync(w, { recursive: true });
      fs.writeFileSync(path.join(w, "en.srt"), "en");
      yield* s.library.deliverBeside("t1", d.result, [
        { output: "subtitles", parts: ["subtitle:en"], from: path.join(w, "en.srt"), tag: "en" },
      ]);
      yield* s.library.begin(s.making("t2", { item: two }), 1);
      const other = yield* s.deliver("t2", "Two", big("two"));
      const watched = Promise.withResolvers<void>();
      s.watches.armed.push(watched.resolve);
      const { lib, until } = yield* startedOn(s);
      // Each search for it that ends tells that those asked before it did.
      let at = other.files[0]!.path;
      const otherFound = (name: string) =>
        Effect.gen(function* () {
          const to = path.join(s.folder, name);
          moveTo(at, to);
          at = to;
          yield* lib.check([other.result]);
          s.watches.tell([to]);
          yield* until(other.result, (r) => pathOf(r) === to);
        });
      // The first walks the folder, which a watch's events wait for.
      yield* otherFound("Two moved.mp4");
      yield* Effect.promise(() => watched.promise);
      const mine = path.join(s.folder, "Mine.mp4");
      fs.copyFileSync(d.files[0]!.path, mine);
      const over = hinder(s);
      const remove = Effect.map(
        lib.removeResult(d.result, undefined, "remove", 9 as Micros),
        (r) => r._tag,
      );
      expect(yield* remove).toBe("refused");
      over();
      yield* lib.check([d.result]);
      s.watches.tell([mine]);
      yield* otherFound("Two again.mp4");
      expect(yield* remove).toBe("removed");
      expect(fs.existsSync(mine)).toBe(true);
    }),
);
// Old Arroxy may have downloaded to the home folder itself.
it.effect(
  "an old download found by its file alone never has Arroxy watch the whole home folder, only the folder it is in below it",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const home = path.join(s.dir, "home");
      const watched = Promise.withResolvers<void>();
      s.watches.armed.push(watched.resolve);
      for (const [id, folder] of [
        ["one", home],
        ["two", path.join(home, "Videos")],
      ] as const) {
        const file = path.join(folder, `${id}.mp4`);
        fs.mkdirSync(folder, { recursive: true });
        fs.writeFileSync(file, id);
        const found = yield* s.library.recordEarlier({
          id: `r_${id}`,
          item: { site: "fixture", id },
          link: `https://fixture.test/${id}`,
          kind: "video",
          partCopy: false,
          libraryType: "general",
          files: [{ output: "media", path: file }],
        });
        yield* found.write;
      }
      yield* startedOn(s);
      yield* Effect.promise(() => watched.promise);
      expect(s.watches.folders[0]!.map((f) => path.relative(s.dir, f))).toEqual([
        path.join("home", "Videos"),
      ]);
    }),
);

// ---- Two results recorded at one path (ARCHITECTURE.md, Library, "Library
// stores each recorded file's last check").

// The item downloaded, its file deleted outside Arroxy, and downloaded again
// to the same name: the first result, then the second, both at one place.
const downloadedTwice = (s: Effect.Success<typeof setup>, content = big("new")) =>
  Effect.gen(function* () {
    yield* s.library.begin(s.making("t1"), 1);
    // Made well before the second: Linux gives files made within a few
    // milliseconds one time, and of one size too they'd pass for each other.
    const from = s.work("t1");
    fs.mkdirSync(path.dirname(from), { recursive: true });
    fs.writeFileSync(from, big("old"));
    fs.utimesSync(from, 1_000_000, 1_000_000);
    const old = yield* s.deliver("t1", "One");
    fs.rmSync(old.files[0]!.path);
    expect(yield* s.library.begin(s.making("t2"), 1)).toMatchObject({ _tag: "started" });
    const again = yield* s.deliver("t2", "One", content);
    const at = again.files[0]!.path;
    expect(at).toBe(old.files[0]!.path);
    return { old: old.result, again: again.result, at };
  });
// Both rows as a core before this rule stored them once it checked both: each
// holding the file at the place, now `holder`'s, or, once it was moved away,
// each missing it.
const sharedAsBefore = (s: Effect.Success<typeof setup>, holder: string, missing: boolean) =>
  s.db.sql`UPDATE library_files SET not_found = ${missing ? 5 : null},
    file_id = (SELECT file_id FROM library_files WHERE result = ${holder})`;
const stateOfResult = (lib: Pick<Library, "resultRecord">, id: string) =>
  Effect.map(lib.resultRecord(id), (r) => r!["state"]);

// Bug: both results held the moved file's ID, so each kept the search from
// taking it for the other.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["now", "by an older core", "by an older core, and moved then"] as const)(
  "a file downloaded again to a deleted one's name and then moved is found for the new result, the pair recorded %s",
  (recorded) =>
    Effect.gen(function* () {
      const s = yield* setup;
      const { old, again, at } = yield* downloadedTwice(s);
      yield* s.library.check([old, again]);
      const to = path.join(s.folder, "Moved", "Mine.mp4");
      if (recorded !== "now")
        yield* sharedAsBefore(s, again, recorded === "by an older core, and moved then");
      if (recorded === "by an older core, and moved then") moveTo(at, to);
      const watched = Promise.withResolvers<void>();
      s.watches.armed.push(watched.resolve);
      const { lib, until } = yield* startedOn(s);
      yield* lib.check([old, again]);
      if (recorded !== "by an older core, and moved then") {
        // The start's search may have walked the folder before the move, so
        // only the watch can tell of it.
        yield* Effect.promise(() => watched.promise);
        moveTo(at, to);
        s.watches.tell([at, to]);
        yield* lib.check([old, again]);
      }
      expect(pathOf(yield* until(again, (r) => r["state"] === "present"))).toBe(to);
      expect(yield* stateOfResult(lib, old)).toBe("not_found");
    }),
);

it.effect(
  "an older result's own file put back over a newer one's deleted file, both recorded by an older core, and then moved is found for the older one, and removing the newer leaves it",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "One", big("old"));
      const at = old.files[0]!.path;
      const kept = path.join(s.dir, "kept.mp4");
      moveTo(at, kept);
      yield* s.library.begin(s.making("t2"), 1);
      const again = yield* s.deliver("t2", "One", big("newer"));
      fs.rmSync(at);
      moveTo(kept, at);
      yield* s.library.check([old.result, again.result]);
      yield* sharedAsBefore(s, old.result, false);
      const to = path.join(s.folder, "Moved", "Mine.mp4");
      moveTo(at, to);
      const { lib, until } = yield* startedOn(s);
      yield* lib.check([old.result, again.result]);
      expect(pathOf(yield* until(old.result, (r) => r["state"] === "present"))).toBe(to);
      expect(yield* stateOfResult(lib, again.result)).toBe("not_found");
      yield* lib.removeResult(again.result, undefined, "remove", 9 as Micros);
      expect(fs.readFileSync(to, "utf8")).toBe(big("old"));
    }),
);

it.effect(
  "an item whose deleted file's name another item's download took isn't had, and is downloaded again beside it",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const one = yield* s.deliver("t1", "Song", "one");
      fs.rmSync(one.files[0]!.path);
      yield* s.library.begin(s.making("t2", { item: two }), 1);
      const other = yield* s.deliver("t2", "Song", "two");
      expect(other.files[0]!.path).toBe(one.files[0]!.path);
      expect(yield* s.library.begin(s.making("t3"), 1)).toMatchObject({ _tag: "started" });
      const again = yield* s.deliver("t3", "Song", "one again");
      expect(again.files[0]!.path).toBe(path.join(s.folder, "Song (2).mp4"));
      expect(yield* s.library.begin(s.making("t4", { item: two }), 1)).toMatchObject({
        _tag: "had",
        result: other.result,
      });
    }),
);

// Arroxy 1.1.0 recorded a `.zip` at a link as a document, as a list still does.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
it.effect.each([
  ["documents", "document:1", "files", "file:1"],
  ["files", "file:1", "documents", "document:1"],
] as const)(
  "a link's one file made under %s as %s is waited for, then had, by one asked as %s, and several files aren't",
  ([kind, part, asked, its]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1", { kind, parts: [part] }), 1);
      expect(
        yield* s.library.begin(s.making("t2", { kind: asked, parts: [its] }), 1),
      ).toMatchObject({ _tag: "hold", hold: { code: "same_parts", params: { task: "t1" } } });
      expect(yield* s.library.state(s.making("t2").item, asked, [its])).toMatchObject({
        state: "being_made",
      });
      const { result } = yield* s.deliver("t1");
      expect(
        yield* s.library.begin(s.making("t2", { kind: asked, parts: [its] }), 1),
      ).toMatchObject({ _tag: "had", result });
      const several = { item: two, kind, parts: [part, `${part}2`] };
      yield* s.library.begin(s.making("t3", several), 1);
      expect(yield* s.library.state(two, asked, [its])).toMatchObject({ state: "none" });
      yield* s.deliver("t3", "Two");
      expect(
        yield* s.library.begin(s.making("t4", { ...several, kind: asked, parts: [its] }), 1),
      ).toMatchObject({ _tag: "started" });
    }),
);

// Sound tracks set to one region took every region's before it took that one's alone.
it.effect(
  "a video that holds two regions' sound isn't downloaded again for one of them, and one that lacks the region asked for is",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const of = (...sounds: ReadonlyArray<string>) => ({ parts: ["picture", ...sounds] });
      yield* s.library.begin(s.making("t1", of("sound:pt-PT", "sound:pt-BR")), 1);
      const { result } = yield* s.deliver("t1");
      const again = (task: string, m: Partial<Making>) => s.library.begin(s.making(task, m), 1);
      expect(yield* again("t2", of("sound:pt-BR"))).toMatchObject({ _tag: "had", result });
      // A Retry of the download itself, for an extra, too.
      expect(
        yield* again("t1", { ...of("sound:pt-BR"), epoch: 2, duplicates: "again" }),
      ).toMatchObject({ _tag: "had", result, own: true });
      expect(yield* again("t3", of("sound:pt-AO"))).toMatchObject({ _tag: "started" });
    }),
);

it.effect(
  "a remake or an extra of an older result that takes the name of a newer result's deleted file stays the older result's",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const w = path.join(s.folder, ".arroxy-w");
      const made = (name: string, content: string) => {
        fs.mkdirSync(w, { recursive: true });
        fs.writeFileSync(path.join(w, name), content);
        return path.join(w, name);
      };
      const srt = (content: string) => [
        { output: "subtitles", parts: ["subtitle:en"], from: made("en.srt", content), tag: "en" },
      ];
      yield* s.library.begin(s.making("t1"), 1);
      const older = yield* s.deliver("t1", "One", big("one"));
      yield* s.library.begin(s.making("t2", { item: two }), 1);
      const newer = yield* s.deliver("t2", "Two", big("two"));
      yield* s.library.deliverBeside("t2", newer.result, srt("newer"));
      // The newer result's files as if delivered under the older one's name.
      yield* s.db.sql`UPDATE library_files SET path = 'One.mkv'
        WHERE result = ${newer.result} AND output = 'media'`;
      yield* s.db.sql`UPDATE library_files SET path = 'One.en.srt'
        WHERE result = ${newer.result} AND output = 'subtitles'`;
      yield* s.library.check([newer.result]);
      expect(
        yield* s.library.replace(
          "t1",
          older.result,
          { from: made("new.mkv", big("remade")), ext: "mkv" },
          {},
        ),
      ).toMatchObject({ _tag: "replaced", path: path.join(s.folder, "One.mkv") });
      yield* s.library.deliverBeside("t1", older.result, srt("older"));
      // Edited since, so only the order they were recorded in tells whose they are.
      for (const f of ["One.mkv", "One.en.srt"]) fs.appendFileSync(path.join(s.folder, f), "edit");
      yield* s.library.check([older.result, newer.result]);
      const states = (id: string) =>
        Effect.map(s.library.resultRecord(id), (r) =>
          (r as Rec)["files"].map((f: Rec) => [f["output"], f["state"]]),
        );
      expect(yield* states(older.result)).toEqual([
        ["media", "present"],
        ["subtitles", "present"],
      ]);
      expect(yield* states(newer.result)).toEqual([
        ["media", "not_found"],
        ["subtitles", "not_found"],
      ]);
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["moved", "copied, so its time is new,"] as const)(
  "an older result's own file %s back to a path a newer result records is the older one's again, and removing the newer leaves it",
  (back) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "One", big("old"));
      const at = old.files[0]!.path;
      const kept = path.join(s.dir, "kept.mp4");
      moveTo(at, kept);
      yield* s.library.begin(s.making("t2"), 1);
      const again = yield* s.deliver("t2", "One", big("newer"));
      fs.rmSync(at);
      yield* s.library.check([old.result, again.result]);
      if (back === "moved") moveTo(kept, at);
      else fs.writeFileSync(at, fs.readFileSync(kept));
      yield* s.library.removeResult(again.result, undefined, "remove", 9 as Micros);
      expect(fs.readFileSync(at, "utf8")).toBe(big("old"));
      yield* s.library.check([old.result]);
      expect(yield* stateOfResult(s.library, old.result)).toBe("present");
    }),
);

it.effect(
  "an older result's file copied back once the newer one at its name was removed is there again, and isn't downloaded once more",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1", { item: two }), 1);
      const old = yield* s.deliver("t1", "Song", big("old"));
      const at = old.files[0]!.path;
      fs.rmSync(at);
      yield* s.library.begin(s.making("t2"), 1);
      const newer = yield* s.deliver("t2", "Song", big("newer"));
      yield* s.library.removeResult(newer.result, undefined, "remove", 9 as Micros);
      expect(fs.existsSync(at)).toBe(false);
      fs.writeFileSync(at, big("old"));
      expect(yield* s.library.begin(s.making("t3", { item: two }), 1)).toMatchObject({
        _tag: "had",
        result: old.result,
      });
    }),
);

// The second is a relocated file's name as a drive spelled it: é in two characters.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["by case", "Song", "SONG"],
  ["in how an accent is written", "Cafe\u0301", "Caf\u00e9"],
] as const)(
  "an item isn't had on another item's file whose name differs only %s, on a drive that takes both for one",
  ([, was, name]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1", { item: two }), 1);
      const old = yield* s.deliver("t1", name, big("old"));
      const at = old.files[0]!.path;
      fs.rmSync(at);
      const other = path.join(path.dirname(at), `${was}.mp4`);
      yield* s.db.sql`UPDATE library_files SET path = replace(path, ${name}, ${was})
        WHERE result = ${old.result}`;
      // The drive finds one file by both names.
      s.looks.stat = (file, stat) => stat(file === other ? at : file);
      yield* s.library.begin(s.making("t2"), 1);
      const newer = yield* s.deliver("t2", name, big("newer"));
      expect(newer.files[0]!.path).toBe(at);
      expect(yield* s.library.begin(s.making("t3", { item: two }), 1)).toMatchObject({
        _tag: "started",
      });
    }),
);

it.effect(
  "an old download whose hash was never read takes no file of its size that another result holds",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "Song", big("one"));
      yield* s.db.sql`UPDATE library_files SET hash = '', mtime = 0, seen = NULL, file_id = NULL,
        not_found = 5`;
      const at = old.files[0]!.path;
      fs.rmSync(at);
      yield* s.library.begin(s.making("t2"), 1);
      const again = yield* s.deliver("t2", "Song", big("two"));
      const to = path.join(s.folder, "Moved", "Song.mp4");
      moveTo(at, to);
      yield* s.library.locate(again.result, undefined, false);
      moveTo(to, at);
      const edited = big("too");
      fs.writeFileSync(at, edited);
      yield* s.library.check([old.result, again.result]);
      yield* s.library.removeResult(old.result, undefined, "remove", 9 as Micros);
      expect(fs.readFileSync(at, "utf8")).toBe(edited);
    }),
);

// Bug: the deleted file's result took the renamed file as its own, and the
// newer result could be neither found nor pointed at it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["searched for", "Song", big("other")],
  ["asked for with Find it", "Song", big("other")],
  ["pointed at", "Song", big("other")],
  ["the same video over again, searched for", "Song", big("one")],
  ["the same video over again, asked for with Find it", "Song", big("one")],
  ["the name in another case, asked for with Find it", "SONG", big("other")],
  [
    "the name in another case, once the old was missed, asked for with Find it",
    "SONG",
    big("other"),
  ],
] as const)(
  "a newer copy renamed to a deleted older one's name stays the newer's: %s",
  ([how, name, content]) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "Song", big("one"));
      yield* s.library.begin(s.making("t2", { duplicates: "again" }), 1);
      const again = yield* s.deliver("t2", "Song (2)", content);
      // Of one time, as two copies of a video that keep the site's.
      for (const d of [old, again]) fs.utimesSync(d.files[0]!.path, 1_000, 1_000);
      yield* s.db.sql`UPDATE library_files SET mtime = 1000000`;
      yield* s.library.check([old.result, again.result]);
      const was = old.files[0]!.path;
      const at = path.join(path.dirname(was), `${name}.mp4`);
      fs.rmSync(was);
      const missed = how.includes("once the old was missed");
      if (missed) yield* s.library.check([old.result]);
      fs.renameSync(again.files[0]!.path, at);
      // The drive finds one file by both names.
      s.looks.stat = (file, stat) => stat(file === was ? at : file);
      if (how.endsWith("searched for")) {
        const { lib, until } = yield* startedOn(s);
        yield* lib.check([old.result, again.result]);
        expect(pathOf(yield* until(again.result, (r) => pathOf(r) === at))).toBe(at);
      } else {
        // Twice, as a record read again later: it doesn't take the file back.
        if (!missed) for (let n = 0; n < 2; n++) yield* s.library.check([old.result]);
        const file = how === "pointed at" ? at : undefined;
        expect(yield* s.library.locate(again.result, file, false)).toMatchObject({
          files: [{ _tag: "relocated", to: at }],
        });
      }
      expect(yield* stateOfResult(s.library, again.result)).toBe("present");
      expect(yield* stateOfResult(s.library, old.result)).toBe("not_found");
      expect(yield* removed(s, old.result)).toBe("removed");
      expect(fs.existsSync(at)).toBe(true);
    }),
);

it.effect(
  "an old download whose file was never read keeps it from another result of the same contents whose own file is gone",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "Song", big("one"));
      yield* s.library.begin(s.making("t2", { duplicates: "again" }), 1);
      const again = yield* s.deliver("t2", "Song (2)", big("one"));
      const at = old.files[0]!.path;
      fs.utimesSync(at, 1_000, 1_000);
      fs.rmSync(again.files[0]!.path);
      yield* s.db.sql`UPDATE library_files SET hash = '', mtime = 0 WHERE result = ${old.result}`;
      // Another download took its name, and is gone too.
      yield* s.db.sql`UPDATE library_files SET mtime = 1000000, not_found = 5, seen = 5,
        file_id = NULL WHERE result = ${again.result}`;
      yield* s.library.check([old.result]);
      expect(yield* s.library.locate(again.result, undefined, false)).toMatchObject({
        files: [{ _tag: "not_located" }],
      });
      expect(yield* removed(s, again.result)).toBe("removed");
      expect(fs.existsSync(at)).toBe(true);
      expect(yield* stateOfResult(s.library, old.result)).toBe("present");
    }),
);

// The old one as downloaded, or as one brought over from the earlier Arroxy,
// its contents never read, there at the time or on a drive then away.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["", ", never read", ", never read and its drive away then"] as const)(
  "a deleted download%s takes no newer copy of the same video that was given its name, and that copy is found",
  (which) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "Song", big("one"));
      yield* s.library.begin(s.making("t2", { duplicates: "again" }), 1);
      const again = yield* s.deliver("t2", "Song (2)", big("one"));
      for (const d of [old, again]) fs.utimesSync(d.files[0]!.path, 1_000, 1_000);
      yield* s.db.sql`UPDATE library_files SET mtime = 1000000`;
      const at = old.files[0]!.path;
      const away = which.endsWith("away then");
      if (which !== "")
        yield* s.db.sql`UPDATE library_files SET hash = '' WHERE result = ${old.result}`;
      if (away)
        yield* s.db.sql`UPDATE library_files SET mtime = 0, seen = NULL, file_id = NULL
          WHERE result = ${old.result}`;
      // Its drive came back without the file.
      if (away) fs.rmSync(at);
      yield* s.library.check([old.result, again.result]);
      fs.rmSync(at, { force: true });
      fs.renameSync(again.files[0]!.path, at);
      yield* s.library.check([old.result]);
      yield* s.library.removeResult(old.result, undefined, "look", 9 as Micros);
      expect(yield* removed(s, old.result)).toBe("removed");
      expect(fs.existsSync(at)).toBe(true);
      const { until } = yield* startedOn(s);
      expect(pathOf(yield* until(again.result, (r) => pathOf(r) === at))).toBe(at);
    }),
);

it.effect(
  "a copy whose place is taken for another's file is looked for at once, though only the other was checked",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "Song", big("one"));
      yield* s.library.begin(s.making("t2", { duplicates: "again" }), 1);
      const again = yield* s.deliver("t2", "Song (2)", big("one"));
      for (const d of [old, again]) fs.utimesSync(d.files[0]!.path, 1_000, 1_000);
      yield* s.db.sql`UPDATE library_files SET mtime = 1000000, not_found = 5`;
      const { lib, until } = yield* startedOn(s);
      // The start's own check has passed both, there again.
      for (const d of [old, again]) yield* until(d.result, (r) => r["state"] === "present");
      const at = old.files[0]!.path;
      fs.rmSync(at);
      fs.renameSync(again.files[0]!.path, at);
      // The start's walk may have read the folder between the two, and found
      // neither.  Told of the place taken alone, so only the other is checked.
      s.watches.tell([at]);
      yield* lib.check([old.result]);
      expect(pathOf(yield* until(again.result, (r) => pathOf(r) === at))).toBe(at);
    }),
);

// Bug: the older result took the newer one's file, the same in size and
// time, for its own again, and removing it trashed that file.
it.effect(
  "the same video downloaded again under a deleted one's name in another case stays the newer result's, on a drive that ignores case",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1"), 1);
      const old = yield* s.deliver("t1", "Song", big("one"));
      const was = old.files[0]!.path;
      const at = path.join(path.dirname(was), "SONG.mp4");
      fs.rmSync(was);
      s.looks.stat = (file, stat) => stat(file === was ? at : file);
      yield* s.library.begin(s.making("t2"), 1);
      const again = yield* s.deliver("t2", "SONG", big("one"));
      expect(again.files[0]!.path).toBe(at);
      fs.utimesSync(at, 1_000, 1_000);
      yield* s.db.sql`UPDATE library_files SET mtime = 1000000`;
      yield* s.library.check([old.result, again.result]);
      expect(yield* stateOfResult(s.library, old.result)).toBe("not_found");
      // Both recorded as holding it, as an older core left them.
      yield* sharedAsBefore(s, again.result, false);
      yield* s.library.removeResult(old.result, undefined, "remove", 9 as Micros);
      expect(fs.existsSync(at)).toBe(true);
    }),
);

it.effect("files the user numbers anew, each to the next one's old name, are all followed", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const results: Array<string> = [];
    // Of sizes of their own, so no two agree in size and time.
    for (const [i, content] of [big("a"), big("bbb"), big("ccccc")].entries()) {
      const item = { site: "fixture", id: `e${i}`, link: `https://fixture.test/e${i}` };
      yield* s.library.begin(s.making(`t${i}`, { item }), 1);
      results.push((yield* s.deliver(`t${i}`, `Part ${i + 1}`, content)).result);
    }
    yield* s.library.check(results);
    const at = (n: number) => path.join(s.folder, `Part ${n}.mp4`);
    for (const n of [3, 2, 1]) fs.renameSync(at(n), at(n + 1));
    const { lib, until } = yield* startedOn(s);
    yield* lib.check(results);
    for (const [i, r] of results.entries())
      expect(pathOf(yield* until(r, (v) => pathOf(v) === at(i + 2)))).toBe(at(i + 2));
    for (const r of results) expect(yield* stateOfResult(lib, r)).toBe("present");
  }),
);

// Bug: Remove left the file there, unsaid.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["edited since", "the same video, of one size and time"] as const)(
  "removing a download takes its file, %s, though a deleted one once had its name",
  (file) =>
    Effect.gen(function* () {
      const s = yield* setup;
      const same = file !== "edited since";
      const { again, at } = yield* downloadedTwice(s, big(same ? "old" : "new"));
      if (same) {
        fs.utimesSync(at, 1_000, 1_000);
        yield* s.db.sql`UPDATE library_files SET mtime = 1000000`;
      } else fs.appendFileSync(at, "edited");
      expect(yield* removed(s, again)).toBe("removed");
      expect(fs.existsSync(at)).toBe(false);
    }),
);

// Bug: the old download could take the newer one's file by its size, and
// removing the old one then trashed it.
it.effect(
  "a pick in a folder moved to another drive offers a file there to the result that holds its contents, never to an old download whose hash was never read",
  () =>
    Effect.gen(function* () {
      const s = yield* setup;
      const show = path.join(s.folder, "Show");
      yield* s.library.begin(s.making("t1", { folder: show }), 1);
      const old = yield* s.deliver("t1", "Song", big("one"));
      yield* s.db.sql`UPDATE library_files SET hash = '', mtime = 0, seen = NULL, file_id = NULL,
        not_found = 5`;
      const song = old.files[0]!.path;
      fs.rmSync(song);
      yield* s.library.begin(s.making("t2", { folder: show }), 1);
      const again = yield* s.deliver("t2", "Song", big("two"));
      yield* s.library.begin(s.making("t3", { item: two, folder: show }), 1);
      const other = yield* s.deliver("t3", "Two", big("three"));
      // Copied, so no file keeps its ID, as on another drive.
      const at = (f: string) => path.join(s.dir, "Moved", path.relative(show, f));
      for (const f of [song, other.files[0]!.path]) {
        fs.mkdirSync(path.dirname(at(f)), { recursive: true });
        fs.writeFileSync(at(f), fs.readFileSync(f));
      }
      fs.rmSync(show, { recursive: true });
      const found = yield* s.library.locate(other.result, at(other.files[0]!.path), true);
      expect(
        (found as { files: ReadonlyArray<Rec> }).files.map((f) => [f["result"], f["to"]]),
      ).toEqual([
        [other.result, at(other.files[0]!.path)],
        [again.result, at(song)],
      ]);
    }),
);

it.effect("a moved file whose old name a new download takes is found where it is", () =>
  Effect.gen(function* () {
    const s = yield* setup;
    const changes = yield* Queue.unbounded<string>();
    s.published.on = (c) => {
      if (c.type === "result") Queue.offerUnsafe(changes, c.key);
    };
    yield* Effect.forkChild(s.library.runChecks);
    yield* s.library.begin(s.making("t1", { item: two }), 1);
    const old = yield* s.deliver("t1", "Song", big("old"));
    const to = path.join(s.folder, "Moved", "Mine.mp4");
    moveTo(old.files[0]!.path, to);
    yield* s.library.begin(s.making("t2"), 1);
    yield* s.deliver("t2", "Song", big("newer"));
    while (pathOf((yield* s.library.resultRecord(old.result)) as Rec) !== to)
      while ((yield* Queue.take(changes)) !== old.result);
    expect(yield* stateOfResult(s.library, old.result)).toBe("present");
  }),
);

// Bug: the older result took the file as its own once it came back, so
// removing that result trashed the newer one's.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["left as it was", "edited", "another file saved where it had been"] as const)(
  "a file downloaded to a deleted one's name, moved away, followed and moved back, %s, stays its own result's, and isn't trashed with the older one",
  (then) =>
    Effect.gen(function* () {
      const s = yield* setup;
      yield* s.library.begin(s.making("t1", { item: two }), 1);
      const old = yield* s.deliver("t1", "Song", big("old"));
      fs.rmSync(old.files[0]!.path);
      yield* s.library.begin(s.making("t2"), 1);
      const again = yield* s.deliver("t2", "Song", big("newer"));
      const at = again.files[0]!.path;
      const to = path.join(s.folder, "Moved", "Song.mp4");
      moveTo(at, to);
      yield* s.library.locate(again.result, undefined, false);
      moveTo(to, at);
      if (then === "edited") fs.appendFileSync(at, "more");
      if (then === "another file saved where it had been") fs.writeFileSync(to, big("another"));
      const held = fs.readFileSync(at, "utf8");
      yield* s.library.check([old.result, again.result]);
      expect(yield* stateOfResult(s.library, old.result)).toBe("not_found");
      yield* s.library.removeResult(old.result, undefined, "remove", 9 as Micros);
      expect(fs.readFileSync(at, "utf8")).toBe(held);
    }),
);

// ---- Move to trash of a list (library-trash.ts; its rules' own cases are
// standing.test.ts's).

type H = Effect.Success<typeof setup>;
const keyOf = (id: string) => ({ site: "fixture", id });
const nothingDownloads = {
  downloading: () => Effect.succeed(new Set<string>()),
  downloadsMoved: Effect.succeed(""),
  removed: () => Effect.void,
};
const wholly = <A>(e: Effect.Effect<A, unknown>) => e;
// A result of `id` in the library, delivered into `folder`: `own`, the
// person asked for it itself.  Answers its file.
const gotFor = (
  h: H,
  id: string,
  more: {
    readonly own?: true;
    readonly brought?: true; // resumed from an earlier Arroxy
    readonly part?: true;
    readonly folder?: string;
    readonly task?: string;
    readonly again?: true; // whatever the person has
  } = {},
) =>
  Effect.gen(function* () {
    const task = more.task ?? `t-${id}${more.part === true ? "-part" : ""}`;
    const item = { site: "fixture", id, link: `https://fixture.test/${id}` };
    yield* h.library.begin(
      h.making(task, {
        item,
        catalog: { title: id },
        ...(more.folder === undefined ? {} : { folder: more.folder }),
        ...(more.part === true ? { partCopy: true } : {}),
        ...(more.again === true ? { duplicates: "again" as const } : {}),
        ...(more.own === true ? { by: { at: 1 as Micros, own: "added" as const } } : {}),
        ...(more.brought === true ? { by: { at: 1 as Micros } } : {}),
      }),
      1,
    );
    const d = yield* h.deliver(task, `${id}${more.part === true ? " part" : ""}`, `file ${task}`);
    return { result: d.result, file: d.files[0]!.path };
  });
// A playlist that an add of it kept these of.
const keeping = (h: H, list: string, ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    yield* listed(h.library, keyOf(list), list, ids);
    for (const e of yield* h.library.entriesOf(keyOf(list)))
      yield* h.library.hold(e.id, undefined, 1);
    yield* h.library.own(keyOf(list), "added", 1 as Micros);
  });
const asks = (h: H, id: string) =>
  Effect.map(h.library.trashes.ask(keyOf(id), 5 as Micros, nothingDownloads), (q) => {
    if (q === undefined) throw new Error(`no ${id}`);
    return q;
  });
const says = (
  h: H,
  id: string,
  listed: string,
  unknownToo = false,
  agreed: ReadonlyArray<string> = [],
) =>
  h.library.trashes.trash(
    keyOf(id),
    listed,
    unknownToo,
    new Set(agreed),
    5 as Micros,
    nothingDownloads,
    wholly,
  );
// As a client reads it: what is due is counted first.
const viewOf = (library: H["library"], id: string) =>
  Effect.andThen(library.countDue, library.shownView(keyOf(id)));
const shows = (h: H, id: string) => Effect.map(viewOf(h.library, id), (v) => v?.shown);

it.effect(
  "a video only a clip of which was downloaded has that clip to open, and still isn't had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const clip = yield* gotFor(h, "v", { part: true });
      expect(yield* h.library.partsOf(keyOf("v"))).toEqual([
        { id: clip.result, kind: "video", state: "present" },
      ]);
      expect(yield* h.library.item(keyOf("v"))).toMatchObject({ results: [] });
    }),
);
it.effect(
  "a list's trash takes the files only it brought, and leaves a video the person cut or added, with its cut",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["brought", "cut", "added"]);
      const brought = yield* gotFor(h, "brought");
      const cut = yield* gotFor(h, "cut");
      yield* h.library.own(keyOf("cut"), "acted_on", 2 as Micros);
      const part = yield* gotFor(h, "cut", { part: true });
      const added = yield* gotFor(h, "added", { own: true });

      const q = yield* asks(h, "PL");
      expect(q).toMatchObject({ things: 1, files: 1, notFound: 0, staying: 2 });
      // A look for its transcript that ends meanwhile is no reason to leave it.
      yield* h.library.recordTranscript(
        brought.result,
        { _tag: "missing", reason: "no_captions" },
        5 as Micros,
      );
      expect(q.unknown).toBeUndefined();
      expect(q.stays.map((s) => [s.title, s.why]).toSorted()).toEqual([
        ["added", "direct"],
        ["cut", "direct"],
      ]);
      expect(fs.existsSync(brought.file)).toBe(true);
      expect(yield* says(h, "PL", q.listed)).toMatchObject({ removed: 1, left: [] });
      expect([brought, cut, part, added].map((x) => fs.existsSync(x.file))).toEqual([
        false,
        true,
        true,
        true,
      ]);
      expect(fs.readdirSync(h.trash.at)).toContain(path.basename(brought.file));
      expect(yield* shows(h, "PL")).toBeUndefined();
      expect([yield* shows(h, "cut"), yield* shows(h, "added")]).toEqual(["entry", "entry"]);
      // Its place in the playlist stays recorded, as another add of it reads.
      expect((yield* h.library.entriesOf(keyOf("PL"))).map((e) => e.leadsTo.id)).toEqual([
        "brought",
        "cut",
        "added",
      ]);
    }),
);

it.effect(
  "the yes to a trash takes only what the question listed and what is still the list's alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["one", "two", "three", "late"]);
      const one = yield* gotFor(h, "one");
      const two = yield* gotFor(h, "two");
      const three = yield* gotFor(h, "three");
      const q = yield* asks(h, "PL");
      expect(q.files).toBe(3);
      // Meanwhile one more arrives, and the person adds the second once the
      // first one's file went.
      const late = yield* gotFor(h, "late");
      let runs = 0;
      const done = yield* h.library.trashes.trash(
        keyOf("PL"),
        q.listed,
        false,
        new Set(),
        5 as Micros,
        nothingDownloads,
        (removal) =>
          runs++ === 2
            ? Effect.andThen(h.library.own(keyOf("two"), "added", 4 as Micros), removal)
            : removal,
      );
      expect(done).toMatchObject({
        removed: 2,
        left: [{ result: two.result, met: { _tag: "stays" } }],
      });
      expect([one, two, three, late].map((x) => fs.existsSync(x.file))).toEqual([
        false,
        true,
        false,
        true,
      ]);
      expect([yield* shows(h, "PL"), yield* shows(h, "late"), yield* shows(h, "two")]).toEqual([
        "entry",
        "inside",
        "entry",
      ]);
      // One question, one yes.
      expect(yield* says(h, "PL", q.listed)).toBe("asks_again");
    }),
);

it.effect("a playlist's trash leaves a video that began to download again once it ran", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* keeping(h, "PL", ["one", "two", "three"]);
    const files: Array<string> = [];
    for (const id of ["one", "two", "three"]) files.push((yield* gotFor(h, id)).file);
    const q = yield* asks(h, "PL");
    const now = new Set<string>();
    yield* h.library.trashes.trash(
      keyOf("PL"),
      q.listed,
      false,
      new Set(),
      5 as Micros,
      {
        downloading: () => Effect.sync(() => new Set(now)),
        downloadsMoved: Effect.sync(() => String(now.size)),
        removed: () => Effect.void,
      },
      (removal) =>
        Effect.tap(removal, () => {
          if (!fs.existsSync(files[0]!)) now.add(itemKeyOf(keyOf("three")));
          return Effect.void;
        }),
    );
    expect(files.map((f) => fs.existsSync(f))).toEqual([false, false, true]);
  }),
);

it.effect(
  "a trash counts what is not found, names what stays where there is no trash, and one cut short is finished by the next",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["one", "two", "gone"]);
      const one = yield* gotFor(h, "one");
      const two = yield* gotFor(h, "two");
      const gone = yield* gotFor(h, "gone");
      fs.rmSync(gone.file);
      h.trash.none = true;
      const bare = yield* asks(h, "PL");
      expect(bare).toMatchObject({ things: 1, files: 1, notFound: 1, staying: 2 });
      expect(bare.stays.map((s) => [s.title, s.why])).toEqual([
        ["one", "no_trash"],
        ["two", "no_trash"],
      ]);
      h.trash.none = false;

      // Arroxy is quit after so many steps of a trash: noting it, then a
      // result each.
      const quitAfter = (library: H["library"], listed: string, steps: number) => {
        let runs = 0;
        return Effect.exit(
          library.trashes.trash(
            keyOf("PL"),
            listed,
            false,
            new Set(),
            5 as Micros,
            nothingDownloads,
            (step) => (runs++ < steps ? step : Effect.interrupt),
          ),
        );
      };
      const q = yield* asks(h, "PL");
      expect(Exit.isFailure(yield* quitAfter(h.library, q.listed, 2))).toBe(true);
      expect([one, two].filter((x) => fs.existsSync(x.file))).toHaveLength(1);
      expect(yield* shows(h, "PL")).toBe("entry");

      const library = h.restart();
      yield* library.trashes.finishCutShort(nothingDownloads);
      expect(yield* viewOf(library, "PL")).toMatchObject({ shown: "entry" });
      expect(
        yield* library.trashes.trash(
          keyOf("PL"),
          q.listed,
          false,
          new Set(),
          6 as Micros,
          nothingDownloads,
          wholly,
        ),
      ).toBe("asks_again");
      // Quit again once every file went: the playlist holds nothing from the
      // next start on, so what another one brings isn't in it.
      const again = (yield* library.trashes.ask(keyOf("PL"), 5 as Micros, nothingDownloads))!;
      yield* quitAfter(library, again.listed, 1 + again.things);
      expect([one, two].filter((x) => fs.existsSync(x.file))).toEqual([]);
      const last = h.restart();
      yield* last.trashes.finishCutShort(nothingDownloads);
      yield* keeping(h, "PM", ["two"]);
      yield* gotFor(h, "two", { task: "again" });
      expect(yield* viewOf(last, "PM")).toMatchObject({ things: 1 });
      expect(yield* viewOf(last, "PL")).toBeUndefined();
    }),
);

it.effect(
  "on a drive with no trash a playlist's trash leaves each video, named with why, until the person's yes to its very file, and one changed since Arroxy made it stays even then",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["one", "two", "changed"]);
      const { file: one } = yield* gotFor(h, "one");
      const { file: two } = yield* gotFor(h, "two");
      const { file: changed } = yield* gotFor(h, "changed");
      fs.appendFileSync(changed, " and the person's own words");
      h.trash.none = true;
      const there = () => [one, two, changed].map((f) => fs.existsSync(f));
      // One trash, then what it says of each file it left, and the next yes.
      const trash = (listed: string, ...agreed: ReadonlyArray<string>) =>
        Effect.map(says(h, "PL", listed, false, agreed), (r) => {
          if (r === "asks_again") throw new Error(r);
          const files = r.left.flatMap(({ met }) => (met._tag === "refused" ? met.files : []));
          return { removed: r.removed, why: whyOf(files), listed: r.listed };
        });
      const whyOf = (files: ReadonlyArray<{ path: string; why: string }>) =>
        Object.fromEntries(files.map((f) => [path.basename(f.path), f.why]));
      const all = {
        [path.basename(one)]: "no_trash",
        [path.basename(two)]: "no_trash",
        [path.basename(changed)]: "changed",
      };

      const q = yield* asks(h, "PL");
      expect(q).toMatchObject({ things: 0, files: 0, staying: 3 });
      expect(whyOf(q.held.flatMap((r) => r.files))).toEqual(all);
      // A yes to the trash alone is none to these.
      const first = yield* trash(q.listed);
      expect([first.removed, first.why]).toEqual([0, all]);
      expect(there()).toEqual([true, true, true]);

      const second = yield* trash(first.listed!, one, changed);
      expect([second.removed, second.why]).toEqual([1, { [path.basename(two)]: "no_trash" }]);
      expect(there()).toEqual([false, true, true]);
      expect(yield* viewOf(h.library, "PL")).toMatchObject({ shown: "entry", things: 2 });

      expect(yield* trash(second.listed!, two)).toEqual({ removed: 1, why: {} });
      expect(there()).toEqual([false, false, true]);
      expect(yield* viewOf(h.library, "PL")).toMatchObject({ things: 1 });
    }),
);

it.effect(
  "a playlist's trash whose client goes keeps the playlist with what it hadn't reached, and no longer with what it had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["one", "two"]);
      const files = [(yield* gotFor(h, "one")).file, (yield* gotFor(h, "two")).file];
      const { listed } = yield* asks(h, "PL");
      const reached = yield* Deferred.make<void>();
      let runs = 0;
      const trash = yield* Effect.forkChild(
        h.library.trashes.trash(
          keyOf("PL"),
          listed,
          false,
          new Set(),
          5 as Micros,
          nothingDownloads,
          (step) =>
            runs++ === 2
              ? Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)
              : step,
        ),
      );
      yield* Deferred.await(reached);
      yield* Fiber.interrupt(trash);
      expect(files.map((f) => fs.existsSync(f))).toEqual([false, true]);
      // Another playlist brings the first again: it is in that one alone.
      yield* keeping(h, "PM", ["one"]);
      yield* gotFor(h, "one", { task: "again" });
      expect(yield* viewOf(h.library, "PL")).toMatchObject({ things: 1 });
    }),
);

it.effect(
  "an earlier Arroxy's file of a video a playlist holds stays when the playlist is trashed, and goes only once the person says those go too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["new", "old", "resumed"]);
      const made = yield* gotFor(h, "new");
      const resumed = yield* gotFor(h, "resumed", { brought: true });
      const old = path.join(h.folder, "old.mp4");
      fs.writeFileSync(old, "old");
      const { write } = yield* h.library.recordEarlier({
        id: "r-old",
        task: "t-old",
        item: keyOf("old"),
        link: "https://fixture.test/old",
        kind: "video",
        partCopy: false,
        libraryType: "general",
        made: 1 as Micros,
        files: [{ output: "media", path: old }],
      });
      yield* write;
      const q = yield* asks(h, "PL");
      expect(q).toMatchObject({ things: 1, files: 1, unknown: { things: 2, files: 2 } });
      yield* says(h, "PL", q.listed);
      expect([made.file, old, resumed.file].map((f) => fs.existsSync(f))).toEqual([
        false,
        true,
        true,
      ]);
      expect(yield* shows(h, "old")).toBe("entry");

      yield* keeping(h, "PM", ["old"]);
      yield* says(h, "PM", (yield* asks(h, "PM")).listed, true);
      expect(fs.existsSync(old)).toBe(false);
    }),
);

it.effect(
  "a playlist's trash leaves none of the small files given each other's names, but the one whose video the person added meanwhile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const swapped = (list: string, a: string, b: string) =>
        Effect.gen(function* () {
          yield* keeping(h, list, [a, b]);
          const files = [(yield* gotFor(h, a)).file, (yield* gotFor(h, b)).file] as const;
          fs.renameSync(files[0], `${files[0]}.aside`);
          fs.renameSync(files[1], files[0]);
          fs.renameSync(`${files[0]}.aside`, files[1]);
          return files;
        });
      const both = yield* swapped("PL", "one", "second");
      yield* says(h, "PL", (yield* asks(h, "PL")).listed);
      expect(both.map((f) => fs.existsSync(f))).toEqual([false, false]);

      const [at] = yield* swapped("PM", "three", "fourth");
      const q = yield* asks(h, "PM");
      yield* h.library.own(keyOf("fourth"), "added", 4 as Micros);
      yield* says(h, "PM", q.listed);
      expect(contentOf(at)).toBe("file t-fourth");
    }),
);

it.effect(
  "a video whose words a drive damaged ends neither a search of the Library nor the question of its playlist's trash",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["whole", "damaged"]);
      yield* gotFor(h, "whole");
      yield* gotFor(h, "damaged", { own: true });
      yield* h.db.sql`PRAGMA ignore_check_constraints = ON`;
      yield* h.db.sql`UPDATE library_items SET catalog = '{"tit' WHERE id = 'damaged'`;
      yield* h.db.sql`PRAGMA ignore_check_constraints = OFF`;
      expect(yield* h.library.items.keys({ text: "damaged" })).toMatchObject([{ id: "damaged" }]);
      expect(yield* asks(h, "PL")).toMatchObject({ things: 1, stays: [{ title: "damaged" }] });
    }),
);

it.effect(
  "a video taken out whose file is then removed shows again when a playlist brings it back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["one"]);
      const { result } = yield* gotFor(h, "one");
      yield* h.library.takeOut(keyOf("one"), 2 as Micros);
      yield* h.library.removeResult(result, undefined, "remove", 3 as Micros);
      yield* gotFor(h, "one", { task: "again" });
      expect([yield* shows(h, "PL"), yield* shows(h, "one")]).toEqual(["entry", "inside"]);
    }),
);

it.effect(
  "a video on a drive that is away stays in its trashed playlist, and goes with it once the drive is back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* keeping(h, "PL", ["here", "away"]);
      const elsewhere = path.join(h.dir, "elsewhere");
      const here = yield* gotFor(h, "here", { folder: elsewhere });
      const away = yield* gotFor(h, "away");
      h.usb.state.mounted = false;
      const q = yield* asks(h, "PL");
      expect(q).toMatchObject({ files: 1, staying: 1, stays: [{ title: "away", why: "offline" }] });
      expect(yield* says(h, "PL", q.listed)).toMatchObject({
        removed: 1,
        left: [{ met: { files: [{ path: away.file, why: "offline" }] } }],
      });
      expect(fs.existsSync(here.file)).toBe(false);
      expect(yield* viewOf(h.library, "PL")).toMatchObject({ shown: "entry", things: 1 });
      h.usb.state.mounted = true;
      yield* says(h, "PL", (yield* asks(h, "PL")).listed);
      expect(fs.existsSync(away.file)).toBe(false);
      expect(yield* shows(h, "PL")).toBeUndefined();
    }),
);

// A playlist of these, downloaded into its folder, with its cover, whose path it answers.
const covered = (h: H, list: string, ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    yield* keeping(h, list, ids);
    const folder = path.join(h.folder, list);
    fs.mkdirSync(folder, { recursive: true });
    const from = path.join(h.dir, `${list}.jpg`);
    fs.writeFileSync(from, "cover");
    yield* h.library.deliverToList(
      `cover-${list}`,
      { list: keyOf(list), libraryType: "general", folder, under: titleOnly(list) },
      [{ output: "image", name: "cover", parts: [], from }],
    );
    const found = fs
      .readdirSync(folder, { recursive: true })
      .map((f) => path.join(folder, String(f)))
      .find((f) => path.basename(f) === "cover.jpg")!;
    for (const id of ids) yield* gotFor(h, id, { folder: path.dirname(found) });
    return found;
  });

it.effect(
  "a playlist's cover goes with it only as Arroxy wrote it, and not from beside a video that stays",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const alone = yield* covered(h, "alone", ["a"]);
      // Counted by SQLite as one character, by JavaScript as two.
      const beside = yield* covered(h, "🎵 beside", ["b"]);
      yield* h.library.own(keyOf("b"), "added", 2 as Micros);
      const replaced = yield* covered(h, "replaced", ["c"]);
      fs.writeFileSync(replaced, "the person's own cover");
      for (const id of ["alone", "🎵 beside", "replaced"])
        yield* says(h, id, (yield* asks(h, id)).listed);
      expect([alone, beside, replaced].map((f) => fs.existsSync(f))).toEqual([false, true, true]);
    }),
);

it.effect(
  "on a drive with no trash a playlist's own cover is named with its videos and stays until the yes names it too, and never goes once the person changed it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const left = (r: { own: ReadonlyArray<unknown>; listed?: string } | "asks_again") => {
        if (r === "asks_again") throw new Error(r);
        return r;
      };
      const asked = (list: string) =>
        Effect.gen(function* () {
          h.trash.none = false;
          const cover = yield* covered(h, list, [`${list}-video`]);
          h.trash.none = true;
          const { listed, held } = yield* asks(h, list);
          const named = held.flatMap((r) => r.files.map((f) => f.path));
          expect(named).toHaveLength(2);
          expect(held.at(-1)).toEqual({
            of: keyOf(list),
            files: [{ path: cover, why: "no_trash" }],
          });
          return { cover, video: named.find((f) => f !== cover)!, listed };
        });
      const there = (...files: ReadonlyArray<string>) => files.map((f) => fs.existsSync(f));

      const both = yield* asked("both");
      const done = left(yield* says(h, "both", both.listed, false, [both.video, both.cover]));
      expect(done).toMatchObject({ removed: 1, left: [], own: [] });
      expect(there(both.video, both.cover)).toEqual([false, false]);

      for (const changed of [false, true]) {
        const list = changed ? "changed" : "later";
        const { cover, video, listed } = yield* asked(list);
        const stays = { of: keyOf(list), files: [{ path: cover, why: "no_trash" }] };
        // A yes to the video alone.
        const first = left(yield* says(h, list, listed, false, [video]));
        expect(first).toMatchObject({ removed: 1, own: [stays] });
        expect(there(video, cover)).toEqual([false, true]);
        expect(yield* shows(h, list)).toBeUndefined();
        if (changed) fs.writeFileSync(cover, "the person's own cover");
        const second = left(yield* says(h, list, first.listed!, false, [cover]));
        expect(second.own).toEqual(
          changed ? [{ of: keyOf(list), files: [{ path: cover, why: "changed" }] }] : [],
        );
        expect(there(cover)).toEqual([changed]);
      }
    }),
);

it.effect(
  "a file in the person's own folder shows its thing in the Library, which a trash of its download leaves there with its mark, and a thing known by such a file alone goes with the last of them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.db.sql`INSERT INTO library_folders (id, volume, path, added, state)
        VALUES ('d1', 'v', 'Movies', 1, 'idle')`;
      const found = (item: { site: string; id: string }) =>
        Effect.gen(function* () {
          yield* h.db
            .sql`INSERT INTO library_found (id, folder, path, size, mtime, kind, since, seen_in,
              item_site, item_id)
            VALUES (${item.id}, 'd1', ${item.id}, 1, 1, 'video', 9, 1, ${item.site}, ${item.id})`;
          yield* h.library.foundMoved(
            [],
            [{ item, link: "", catalog: { title: "Its file's name" } }],
          );
        });
      const lost = (item: { site: string; id: string }) =>
        Effect.andThen(
          h.db.sql`DELETE FROM library_found WHERE id = ${item.id}`,
          h.library.foundMoved([item]),
        );
      yield* keeping(h, "PL", ["one", "two"]);
      const one = yield* gotFor(h, "one");
      const two = yield* gotFor(h, "two");
      const alone = { site: "folder", id: "f1" };
      yield* found(keyOf("one"));
      yield* found(alone);
      expect(yield* shows(h, "one")).toBe("inside");
      expect(yield* h.library.shownView(alone)).toMatchObject({ shown: "entry", chip: "videos" });

      const named = (w: object) =>
        Effect.map(h.library.items.keys(w as never), (ks) => ks.map((k) => k.id).toSorted());
      expect(yield* named({ inFolder: ["d1"] })).toEqual(["f1", "one"]);
      expect(yield* named({ inFolder: ["d2"] })).toEqual([]);
      expect(yield* named({ text: "file's name" })).toEqual(["f1"]);
      expect(yield* named({ kind: ["video"], inFolder: ["d1"] })).toEqual(["f1", "one"]);
      // Only a clip of it lies there, as who knows how long it lasts can tell.
      const has = (length?: number) =>
        Effect.map(
          h.library.hadItems([{ ...alone, ...(length === undefined ? {} : { length }) }]),
          (had) => had(alone)?.inFolder?.file.id,
        );
      yield* h.db
        .sql`UPDATE library_found SET holds = '{"arrived":{"duration":20}}' WHERE id = 'f1'`;
      expect([yield* has(), yield* has(30_000), yield* has(120_000)]).toEqual([
        "f1",
        "f1",
        undefined,
      ]);
      expect(yield* h.library.hasResults(alone)).toBe(false);
      expect(yield* h.library.foundFiles(alone)).toMatchObject([{ id: "f1", folder: "d1" }]);
      expect(yield* says(h, "PL", (yield* asks(h, "PL")).listed)).toMatchObject({ removed: 2 });
      expect([one, two].map((r) => fs.existsSync(r.file))).toEqual([false, false]);
      expect(yield* shows(h, "one")).toBe("entry");
      expect(yield* shows(h, "two")).toBeUndefined();

      yield* gotFor(h, "one", { own: true, task: "again", again: true });
      yield* h.library.takeOut(keyOf("one"), 5 as Micros);
      expect(yield* says(h, "one", (yield* asks(h, "one")).listed)).toMatchObject({ removed: 1 });
      expect(yield* shows(h, "one")).toBe("taken_out");

      yield* lost(keyOf("one"));
      yield* lost(alone);
      expect(yield* shows(h, "one")).toBeUndefined();
      expect(yield* h.db.sql`SELECT id FROM library_items WHERE id IN ('one', 'f1')`).toEqual([
        { id: "one" },
      ]);
    }),
);
