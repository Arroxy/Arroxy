import { execFileSync, spawnSync } from "node:child_process";
import { registryLines } from "@arroxy/os/registry";
import { placeNames } from "@arroxy/contract/base";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { onTestFinished, vi } from "vitest";
import { Effect, Fiber, Queue } from "effect";
import { TestClock } from "effect/testing";
import { decodeList, encodeList, type Manifest } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { type ReportsAnswer, WORDS } from "../src/consent.ts";
import { openDatabase } from "../src/db.ts";
import { makeDispatcher, type Offered } from "../src/dispatcher.ts";
import {
  fileOps,
  type Flushed,
  makeFiles,
  Offline,
  type WatchDir,
  type WatchTree,
} from "../src/files.ts";
import { manualTimers } from "./timers.ts";
import {
  folderLook,
  folderWatch,
  watchFolders,
  homesOf,
  lettersLook,
  makeHost,
  type Mount,
  pathOps,
  parseMountInfo,
  parseMountOutput,
  parseWholeMounts,
  windowsMounts,
  trashFile,
  markDownloaded,
  mountAt,
  mountsKey,
  followedFrom,
  placesIn,
  folderFailure,
  placesOffered,
  shareOf,
  seedUpgrade,
  type binLimit,
  type HostOptions,
  type OldArroxyQuestion,
  type FolderState,
  type Upgrade,
} from "../src/host.ts";
import { plainNotes } from "../src/release-notes.ts";
import { serversOf } from "../src/servers.ts";
import { ownFolders } from "../src/start-places.ts";
import { toolKey } from "../src/tools.ts";
import type { UpdateCheck } from "../src/update.ts";
import { openFresh } from "./fresh.ts";
import { tempFolder } from "@arroxy/dev/temp";
import { appFolder } from "@arroxy/os/installKind";

const recorder = () => {
  const keys: Array<string> = [];
  return { keys, onKey: (k: string) => Effect.sync(() => void keys.push(k)) };
};

describe("a resource's slots", () => {
  // ARCHITECTURE.md, Waits, "Start now jumps the queue": Start now runs up
  // to 3 past the slots, beside the queue, never in its place.
  it.effect(
    "Start now runs up to 3 past them before it takes one, and never takes a slot the queue's own steps would get, free or freed",
    () =>
      Effect.gen(function* () {
        const host = makeHost(() => Effect.void, undefined, {
          settings: { slots: { network: 1 } },
        });
        // A lease, or the hold's code.
        const take = (extra?: number) =>
          Effect.map(host.lease("network", 0, extra), (l) => ("code" in l ? l.code : l));
        // Started now while the slot is free: it leaves the slot to the queue.
        const first = yield* take(3);
        expect(typeof first).toBe("object");
        const ahead = yield* take();
        if (typeof ahead === "string") throw new Error(`held: ${ahead}`);
        const more = [yield* take(3), yield* take(3)];
        expect(more.filter((l) => typeof l === "string")).toEqual([]);
        expect(yield* take(3)).toBe("slot");
        expect(yield* take()).toBe("slot");
        // The one ahead ends a step; its next step takes its slot back while
        // those Start now let past still run.
        yield* ahead.release;
        expect(typeof (yield* take())).toBe("object");
        expect(yield* take()).toBe("slot");
      }),
  );

  // Back in line on a step Start now started: it keeps running in a slot
  // that is free, and waits for its turn only when none is.
  it.effect(
    "a lease past the slots moves into a slot only while one is free, and its release then frees that slot",
    () =>
      Effect.gen(function* () {
        const host = makeHost(() => Effect.void, undefined, {
          settings: { slots: { network: 1 } },
        });
        const take = (extra?: number) =>
          Effect.map(host.lease("network", 0, extra), (l) => {
            if ("code" in l) throw new Error(`held: ${l.code}`);
            return l;
          });
        const queued = yield* take();
        const now = yield* take(3);
        expect(yield* now.intoSlot).toBe(false);
        yield* queued.release;
        expect(yield* now.intoSlot).toBe(true);
        // Its place past the slots is free for the next Start now.
        const next = yield* take(3);
        // In the slot now: the queue's next lease waits for it.
        expect("code" in (yield* host.lease("network", 0))).toBe(true);
        yield* now.release;
        yield* next.release;
        expect("code" in (yield* host.lease("network", 0))).toBe(false);
      }),
  );

  // Bug: a playlist's look-up freed its slot while its last video was offered,
  // which took it: that video was looked up and downloaded before the first.
  it.effect(
    "a look-up slot, or a place past or beside full ones, that comes free while a later step is offered goes to the first that waits for it, one started now before the others",
    () =>
      Effect.gen(function* () {
        for (const [lane, place] of [
          ["turn", "slot"],
          ["now", "slot"],
          ["turn", "beside"],
          ["now", "past"],
        ] as const) {
          const extra = place === "past" ? 1 : 0;
          const went = yield* Queue.unbounded<string>();
          let listed: Effect.Effect<void> = Effect.void;
          const d: Effect.Success<ReturnType<typeof makeDispatcher>> = yield* makeDispatcher((s) =>
            Effect.gen(function* (): Effect.fn.Return<Offered> {
              if (s.task === "last") yield* listed;
              const l = yield* host.lease("probe", 0, extra, s, "a site");
              if ("code" in l) return { _tag: "hold", hold: l };
              yield* Queue.offer(went, s.task);
              return { _tag: "started" };
            }),
          );
          const host = makeHost((k) => d.wake(k), undefined, {
            settings: { slots: { probe: 1 } },
            dispatcher: () => d,
          });
          if (place === "beside") yield* host.lease("probe", 0, 0, undefined, "another");
          const listing = yield* host.lease("probe", 0, extra, undefined, "a site");
          if (place === "past") yield* host.lease("probe", 0, 0, undefined, "a site");
          if ("code" in listing) throw new Error(`held: ${listing.code}`);
          listed = listing.release;
          const ready = (task: string, order: number, at: "turn" | "now" = "turn") =>
            d.ready({ task, epoch: 1, kind: "probe" }, { turn: "a list", lane: at, order });
          for (const [i, task] of ["first", "second"].entries()) {
            yield* ready(task, i, task === "first" || place === "past" ? lane : "turn");
            yield* d.offered({ task, epoch: 1, kind: "probe" }, "1 minute");
          }
          yield* ready("last", 2, place === "past" ? lane : "turn");
          expect(yield* Queue.take(went)).toBe("first");
        }
      }),
  );
});

const tmp = () => fs.realpathSync(tempFolder("host"));

// A desktop too old to tell where picked folders are.  Without one a test on
// Linux would ask the computer's own.
const askPortal = () => Effect.fail(new Error("GDBus.Error: UnknownMethod"));

// An offline file names the drive it waits for as a person knows it, which
// clients show as "On <drive>, not connected".  None of these is mounted,
// on any OS the test runs on; a share's row is in "volumes", from a mount
// table.
describe("the drive a file waits for while it isn't mounted", () => {
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    {
      system: "a Mac's drive, by its name under /Volumes",
      mount: "/Volumes/Media",
      drive: "Media",
    },
    { system: "a Linux drive, by its mount folder's name", mount: "/media/ana/USB", drive: "USB" },
    { system: "a Windows drive, by its letter", mount: "E:\\", drive: "E:" },
    {
      system: "a Windows volume mounted in a folder",
      mount: "D:\\Mounts\\Backup",
      drive: "Backup",
    },
  ])("names $system", ({ mount, drive }) =>
    Effect.gen(function* () {
      const host = yield* recorded(mount);
      expect(yield* host.at("v_1", "a.mkv", 0)).toMatchObject({ _tag: "offline", drive });
    }),
  );
});

// A Host whose one volume, `v_1`, was last mounted at `mount` and isn't now.
const recorded = (mount: string) =>
  Effect.gen(function* () {
    const db = yield* openDatabase(tmp(), 1, () => Effect.void);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    yield* db.sql`INSERT INTO host_volumes (key, fs_id, mount, seen_at)
      VALUES ('v_1', ${mount === "/" ? null : "there"}, ${mount}, 0)`;
    return makeHost(() => Effect.void, undefined, {
      sql: db.sql,
      mounts: Effect.succeed([]),
      fsId: () => Effect.succeed(undefined),
    });
  });

describe.skipIf(process.platform === "win32")("volumes", () => {
  // A mount table the test changes, as plugging disks in and out would:
  // each disk has the filesystem ID Host reads as the OS would give it, or
  // none.  An unplugged disk's mount point stays, as an empty folder.
  const machine = () => {
    const root = tmp();
    const mounts: Array<Mount> = [{ point: "/", type: "apfs", source: "/dev/disk1" }];
    const ids = new Map<string, string>();
    const unplugged: Array<Mount> = [];
    let disks = 0;
    return {
      at: (name: string) => path.join(root, name),
      mounts: Effect.sync((): ReadonlyArray<Mount> => [...mounts]) as Effect.Effect<
        ReadonlyArray<Mount>,
        unknown
      >,
      fsId: (m: Mount) => Effect.succeed(ids.get(m.source)),
      plug: (id: string | undefined, point: string) => {
        const source = `/dev/disk${++disks + 8}s1`;
        if (id !== undefined) ids.set(source, id);
        fs.mkdirSync(point, { recursive: true });
        mounts.push({ point, type: "exfat", source });
      },
      // The ID of the disk at `point` can be read from now on.
      readable: (point: string, id: string) =>
        ids.set(mounts.find((m) => m.point === point)!.source, id),
      // Another disk takes the place of the one at `point`, on the same
      // device: Linux numbers the new mounting, macOS's table reads the same.
      swap: (point: string, id: string) => {
        const i = mounts.findIndex((m) => m.point === point);
        ids.set(mounts[i]!.source, id);
        if (process.platform === "linux")
          mounts[i] = { ...mounts[i]!, instance: String(++disks + 100) };
      },
      share: (point: string, source: string) => {
        fs.mkdirSync(point, { recursive: true });
        mounts.push({ point, type: "smbfs", source });
      },
      unplug: (point: string) =>
        void unplugged.push(
          ...mounts.splice(
            mounts.findIndex((m) => m.point === point),
            1,
          ),
        ),
      // The disk unplugged from `point` goes back in on the same device,
      // now with filesystem ID `id`.
      replug: (point: string, id: string) => {
        const m = unplugged.find((u) => u.point === point)!;
        ids.set(m.source, id);
        mounts.push(m);
      },
    };
  };
  type Machine = ReturnType<typeof machine>;
  const hostOf = (
    t: Machine,
    more: HostOptions = {},
    onKey: (k: string) => Effect.Effect<void> = () => Effect.void,
  ) => makeHost(onKey, undefined, { mounts: t.mounts, fsId: t.fsId, ...more });
  // Past the time one read of the mount table answers lookups.
  const later = TestClock.adjust("10 seconds");
  const readyKey = (state: FolderState) => {
    expect(state).toMatchObject({ _tag: "ready" });
    return (state as Extract<FolderState, { _tag: "ready" }>).volume;
  };

  // Bug: a file call that found nothing on a drive that left read as a missing
  // file or a disk error, and each caller that took the file for gone checked
  // the drive itself.  Host's table still lists the drive until the
  // call's own fresh read.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
  it.effect.each([
    ["stat", (f, p) => f.stat(p)],
    ["lstat", (f, p) => f.lstat(p)],
    ["access", (f, p) => f.access(p)],
    ["readdir", (f, p) => f.readdir(p)],
    ["entries", (f, p) => f.entries(p)],
    ["read", (f, p) => f.read(p)],
    ["realpath", (f, p) => f.realpath(p)],
    ["readlink", (f, p) => f.readlink(p)],
    ["hash", (f, p) => f.hash(p)],
    ["remove", (f, p) => f.remove(p)],
    ["removeIfEmpty", (f, p) => f.removeIfEmpty(p)],
    ["write", (f, p) => f.write(path.join(p, "x"), "")],
    ["writer", (f, p) => f.writer(path.join(p, "x"), false)],
    ["createNew", (f, p) => f.createNew(path.join(p, "x"))],
    ["chmod", (f, p) => f.chmod(p, 0o644)],
    ["mkdtemp", (f, p) => f.mkdtemp(path.join(p, "x-"))],
    ["rename, from the drive", (f, p, other) => f.rename(p, path.join(other, "b"))],
    ["rename, to the drive", (f, p, other) => f.rename(other, path.join(p, "b"))],
    ["link, from the drive", (f, p, other) => f.link(p, path.join(other, "b"))],
    ["link, to the drive", (f, p, other) => f.link(other, path.join(p, "b"))],
    ["copy, from the drive", (f, p, other) => f.copy(p, path.join(other, "b"))],
    ["copy, to the drive", (f, p, other) => f.copy(other, path.join(p, "b"))],
  ] as ReadonlyArray<
    readonly [
      string,
      (
        f: ReturnType<typeof makeHost>["files"],
        p: string,
        other: string,
      ) => Effect.Effect<unknown, unknown>,
    ]
  >)(
    "a file call that finds nothing on a drive gone since its look fails offline: %s",
    ([, call]) =>
      Effect.gen(function* () {
        const t = machine();
        const drive = t.at("drive");
        t.plug("disk-1", drive);
        const host = hostOf(t);
        readyKey(yield* host.folderState(drive, 0));
        // A file that is there, which a call to the other path of two can name.
        const other = t.at("other");
        fs.writeFileSync(other, "x");
        t.unplug(drive);
        expect(
          yield* Effect.flip(call(host.files, path.join(drive, "Music", "a.mkv"), other)),
        ).toBeInstanceOf(Offline);
      }),
  );

  // Bug: once the drive left with its mount point, as macOS removes
  // /Volumes/<name>, the link dangled and kept its own spelling, so the
  // folder never read as under the drive that left: it read ready, and
  // making it failed as a defect.
  it.effect(
    "makes a folder reached through a link into its drive while it is there, and holds it offline once the drive left with its mount point",
    () =>
      Effect.gen(function* () {
        const t = machine();
        const drive = t.at("drive");
        t.plug("disk-1", drive);
        const link = t.at("link");
        fs.symlinkSync(drive, link);
        const host = hostOf(t);
        expect(yield* host.files.mkdir(path.join(link, "Music", "Live"))).toBe("made");
        expect(fs.existsSync(path.join(drive, "Music", "Live"))).toBe(true);
        expect(yield* host.ensureFolder(path.join(link, "Music"), 0)).toMatchObject({
          _tag: "ready",
        });
        t.unplug(drive);
        fs.rmSync(drive, { recursive: true });
        yield* later;
        expect(yield* host.ensureFolder(path.join(link, "Music", "New"), 0)).toMatchObject({
          _tag: "hold",
          state: "offline",
          hold: { code: "folder_offline" },
        });
        expect(fs.existsSync(drive)).toBe(false);
      }),
  );

  // Bug: Host read the whole mount table every 2 s while anything waited
  // on a drive, spawning `mount` (on Windows `mountvol` and `net use`),
  // and Library waits on drives for as long as the core runs.
  it.effect(
    "reads the mount table again only when the OS's cheap look changes, or after a minute",
    () =>
      Effect.gen(function* () {
        const t = machine();
        const drive = t.at("drive");
        t.plug("disk-1", drive);
        let reads = 0;
        let stamp = "CD";
        const { keys, onKey } = recorder();
        const host = hostOf(
          {
            ...t,
            mounts: Effect.suspend(() => {
              reads++;
              return t.mounts;
            }),
          },
          { waiting: Effect.succeed(true), look: { stamp: Effect.sync(() => stamp) } },
          onKey,
        );
        yield* Effect.forkScoped(host.watch);
        readyKey(yield* host.folderState(drive, 0));
        expect(reads).toBe(1);
        // The first read is taken with no look (Windows' look skips the
        // mapped drives a read lists), so the next look reads once more.
        yield* TestClock.adjust("2 seconds");
        expect(reads).toBe(2);
        yield* TestClock.adjust("58 seconds");
        expect(reads).toBe(2);
        // The minute's read finds what the look can't see.
        yield* TestClock.adjust("2 seconds");
        expect(reads).toBe(3);
        // A drive goes: the look changes, and the next look reads.
        t.unplug(drive);
        stamp = "C";
        yield* TestClock.adjust("2 seconds");
        expect(reads).toBe(4);
        expect(keys).toEqual([mountsKey]);
      }).pipe(Effect.scoped),
  );

  // Bug: on a FAT stick mounted by hand, a film pulled out as it got its name
  // came back under two names with one place, and once one was deleted, the
  // next file on the stick was written over it (seen on Ubuntu 26.04, kernel 7.0).
  // The lines are hand-written, `/proc/self/mountinfo`'s form with the options
  // `udisksctl mount` and `mount` gave a FAT32 stick there (2026-12-26).
  describe.runIf(process.platform === "linux")("on Linux", () => {
    const fat = "rw,fmask=0022,dmask=0022,codepage=437,iocharset=iso8859-1,shortname=mixed";
    // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
    it.effect.each([
      ["a FAT stick as a desktop mounts it", `vfat /dev/sdb1 ${fat},showexec,utf8,flush`, true],
      ["a FAT stick mounted without `flush`", `vfat /dev/sdb1 ${fat},errors=remount-ro`, false],
      ["the same behind a link", `vfat /dev/sdb1 ${fat}`, false, "link"],
      ["a folder picked in the Flatpak", "fuse.portal portal rw,user_id=1000", false],
      ["exFAT", "exfat /dev/sdb1 rw,iocharset=utf8,errors=remount-ro", true],
      ["NTFS", "ntfs3 /dev/sdb1 rw,uid=1000,gid=1000,iocharset=utf8", true],
      ["ext4", "ext4 /dev/sda2 rw,errors=remount-ro", true],
      ["a share", "cifs //nas/films rw,vers=3.1.1,cache=strict", true],
    ] as const)(
      "a finished file's new name and its folder are flushed at once where that puts the whole rename on the drive, and not where the new name would be there alone: %s",
      ([, mounted, flushed, by]) =>
        Effect.gen(function* () {
          const dir = tmp();
          const drive = path.join(dir, "drive");
          fs.mkdirSync(drive);
          const folder = by === "link" ? path.join(dir, "link") : drive;
          if (by === "link") fs.symlinkSync(drive, folder);
          const host = makeHost(() => Effect.void, undefined, {
            mounts: Effect.succeed(
              parseMountInfo(
                `25 1 8:2 / / rw,relatime shared:1 - ext4 /dev/sda2 rw\n` +
                  `39 25 8:17 / ${drive} rw,nosuid,nodev,relatime shared:9 - ${mounted}\n`,
              ),
            ),
            fsId: () => Effect.succeed(undefined),
          });
          // As the core does for each folder a download goes to.
          yield* host.volumeOf(folder);
          const names: Array<string> = [];
          const real = fileOps.syncFolder;
          fileOps.syncFolder = async (p) => {
            names.push(path.basename(p));
            return "flushed";
          };
          const [from, dest] = [path.join(folder, "One.part"), path.join(folder, "One.mp4")];
          fs.writeFileSync(from, "film");
          yield* host.files
            .finish(from, dest)
            .pipe(Effect.andThen(host.files.syncNames([dest])))
            .pipe(Effect.ensuring(Effect.sync(() => void (fileOps.syncFolder = real))));
          expect(fs.readFileSync(dest, "utf8")).toBe("film");
          expect(names).toEqual(flushed ? ["One.mp4", "One.mp4", path.basename(folder)] : []);
        }),
    );
  });

  // Bug: a download into a folder the Flatpak's sandbox doesn't share ended
  // as done, its file in the sandbox's memory, gone when Arroxy closed.
  // The table is a real Flatpak's (flatpak 1.16.6, `/proc/self/mountinfo`,
  // 2026-12-24), its folders moved under the test's own.
  it.effect(
    "in the Flatpak, a folder is taken only where the sandbox shares it with the computer, whether by the app's permissions, one given by hand or the system's folder picker, and any other says it can't be reached, with how to share it where that can be done",
    () =>
      Effect.gen(function* () {
        const home = tmp();
        const under = (...at: ReadonlyArray<string>) => path.join(home, ...at);
        const at = (point: string, type: string, source: string): Mount => {
          fs.mkdirSync(point, { recursive: true });
          return { point, type, source };
        };
        const mounts = Effect.succeed([
          at("/", "tmpfs", "tmpfs"),
          at(under("tmp"), "tmpfs", "tmpfs"),
          at(under("run", "flatpak", "doc"), "fuse.portal", "portal"),
          at(under("Downloads"), "ext4", "/dev/sda2"),
          at(under("Documents", "Shared"), "ext4", "/dev/sda2"),
          at(under("media", "Backup"), "exfat", "/dev/sdb1"),
        ]);
        fs.mkdirSync(under("run", "user", "1000"), { recursive: true });
        fs.symlinkSync("../../flatpak/doc", under("run", "user", "1000", "doc"));
        fs.mkdirSync(under("run", "flatpak", "doc", "df4886d2", "Talks"), { recursive: true });
        const state = (sandboxed: boolean, folder: string) => {
          const host = makeHost(() => Effect.void, undefined, {
            mounts,
            fsId: () => Effect.succeed(undefined),
            home,
            sandboxed,
            askPortal,
          });
          return Effect.map(host.ensureFolder(folder, 0), (s) =>
            s._tag === "failed" ? folderFailure(s) : s._tag,
          );
        };
        const shared = [
          under("Downloads"),
          under("Downloads", "New"),
          under("Documents", "Shared", "New"),
          under("media", "Backup", "New"),
          under("run", "user", "1000", "doc", "df4886d2", "Talks"),
        ];
        // The last one's name can't be given to Flatpak's settings.
        const never = under("Documents", "A; B");
        const lost = [
          home,
          under("Documents"),
          under("Documents", "New"),
          under("tmp", "New"),
          never,
        ];
        for (const folder of shared)
          expect([folder, yield* state(true, folder)]).toEqual([folder, "ready"]);
        for (const folder of lost) {
          const there = fs.existsSync(folder);
          expect(yield* state(true, folder)).toMatchObject({
            code: folder === never ? "folder_never_shared" : "folder_not_shared",
            params: { path: folder },
          });
          expect(fs.existsSync(folder)).toBe(there);
        }
        // Outside the Flatpak the same table refuses none.
        for (const folder of [...shared, ...lost])
          expect([folder, yield* state(false, folder)]).toEqual([folder, "ready"]);
      }),
  );

  // Bug: a file of 4 GB or more was fetched up to the most a FAT32 stick takes
  // before the download said that it can't go there.
  it.effect(
    "a file larger than a FAT32 drive takes is refused there before anything is written, however much room is free, and one that fits, or on another drive, isn't",
    () =>
      Effect.gen(function* () {
        const home = tmp();
        const at = (name: string, type: string): Mount => {
          const point = path.join(home, name);
          fs.mkdirSync(point);
          return { point, type, source: `/dev/${name}` };
        };
        const mounts = Effect.succeed([at("linux", "vfat"), at("mac", "msdos"), at("ex", "exfat")]);
        const host = makeHost(() => Effect.void, undefined, {
          mounts,
          fsId: () => Effect.succeed(undefined),
        });
        const took = (name: string, largest: number) => {
          const folder = path.join(home, name, "New");
          return Effect.map(host.ensureFolder(folder, 0, 0, largest), (s) => [
            s._tag === "failed" ? folderFailure(s).code : s._tag,
            fs.existsSync(folder),
          ]);
        };
        const most = 4 * 1024 ** 3 - 1;
        for (const name of ["linux", "mac"]) {
          expect(yield* took(name, most + 1)).toEqual(["file_too_big", false]);
          expect(yield* took(name, most)).toEqual(["ready", true]);
        }
        expect(yield* took("ex", most + 1)).toEqual(["ready", true]);
      }),
  );

  // Bug: a removal whose folder was closed to the person took the file the trash
  // had refused for gone, and recorded its result as deleted.
  it.effect("a file in a folder closed to the person is never taken for one that is gone", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void, undefined, { mounts: Effect.succeed([]) });
      const file = path.join(tmp(), "One.mp4");
      expect(yield* host.present(file)).toBe("absent");
      // As the OS answers there, whoever runs the tests.
      const closed = Object.assign(new Error("closed"), { code: "EACCES" });
      const calls = [
        vi.spyOn(fs.promises, "stat").mockRejectedValue(closed),
        vi.spyOn(fs.promises, "access").mockRejectedValue(closed),
      ];
      onTestFinished(() => calls.forEach((c) => c.mockRestore()));
      expect(yield* host.present(file)).toBe("present");
    }),
  );

  // Bug: once its stick had been away, a finished file in a folder picked in
  // the Flatpak said "Files missing", though it lay whole on the stick.
  // The documents as a real portal shows them (xdg-desktop-portal 1.21.1,
  // 2026-12-25): empty while the drive is away and after it is back as another
  // device, and a new one when the folder is picked again.
  it.effect(
    "in the Flatpak, a folder picked in the system's dialog is offline while it doesn't open, and is the same drive, with its files and the settings that name it, once it opens or is picked again",
    () =>
      Effect.gen(function* () {
        const portal = path.join(tmp(), "doc");
        const pick = (document: string) => {
          const folder = path.join(portal, document, "Stick");
          fs.mkdirSync(folder, { recursive: true });
          fs.writeFileSync(path.join(folder, "song.mp3"), "song");
          return folder;
        };
        let size = 64;
        const drive = () =>
          makeHost(() => Effect.void, undefined, {
            mounts: Effect.succeed([
              { point: "/", type: "tmpfs", source: "tmpfs" },
              { point: portal, type: "fuse.portal", source: "portal" },
            ]),
            fsId: (m) =>
              Effect.succeed(m.type === "document" ? `picked:${size}:/media/me/Stick` : undefined),
            sandboxed: true,
            askPortal,
          });
        const first = pick("a1");
        const host = drive();
        const key = readyKey(yield* host.folderState(first, 0));

        // Its drive holds more now, as a pool's total does by itself.
        fs.renameSync(path.dirname(first), `${path.dirname(first)}-away`);
        yield* later;
        yield* host.folderState(first, 0);
        size = 90;
        fs.renameSync(`${path.dirname(first)}-away`, path.dirname(first));
        yield* later;
        expect(readyKey(yield* host.folderState(first, 0))).toBe(key);

        fs.rmSync(first, { recursive: true });
        yield* later;
        const older = drive();
        for (const h of [host, older]) {
          expect(yield* h.present(path.join(first, "song.mp3"))).toBe("offline");
          expect(yield* h.folderState(first, 0)).toMatchObject({
            _tag: "hold",
            hold: { code: "folder_offline" },
          });
        }
        expect(yield* host.mounted(key)).toBe(false);

        // Picked again, and used before the table is due to be read again.
        const again = pick("b2");
        expect(readyKey(yield* host.folderState(again, 0))).toBe(key);
        expect(yield* host.at(key, "song.mp3", 0)).toEqual({
          _tag: "mounted",
          path: path.join(again, "song.mp3"),
        });
        expect(yield* host.follow(path.join(first, "Music"))).toBe(path.join(again, "Music"));
      }),
  );

  // Bug: a folder picked in the Flatpak read as the portal's path everywhere,
  // and its own path, typed or pasted, was refused.
  it.effect(
    "in the Flatpak, a picked folder is served with its own path on the computer, once the portal tells it, though it started again meanwhile, and that path, typed, leads to it alone: offline while the portal no longer opens it or doesn't answer, never to what stands there now or to a picked folder around it",
    () =>
      Effect.gen(function* () {
        const root = fs.realpathSync(tmp());
        const portal = path.join(root, "doc");
        // The portal's folder for a picked folder is one nobody writes in; one
        // for a single file is the person's.
        const document = (id: string, name: string, file = false) => {
          const at = path.join(portal, id, name);
          fs.mkdirSync(file ? path.dirname(at) : at, { recursive: true });
          if (file) fs.writeFileSync(at, "one");
          else fs.chmodSync(path.dirname(at), 0o500);
          return at;
        };
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const id of fs.readdirSync(portal)) fs.chmodSync(path.join(portal, id), 0o700);
          }),
        );
        const stick = document("a1", "Stick");
        const around = document("c3", "ann");
        document("f0", "list.torrent", true);
        const own = path.join(root, "media", "ann", "Stick");
        const asked: Array<string> = [];
        let answers = false;
        let up = true;
        const host = makeHost(() => Effect.void, undefined, {
          mounts: Effect.sync(() => [
            { point: "/", type: "tmpfs", source: "tmpfs" },
            ...(up ? [{ point: portal, type: "fuse.portal", source: "portal" }] : []),
          ]),
          sandboxed: true,
          askPortal: (args) =>
            Effect.suspend(() => {
              asked.push(args.at(-1)!);
              return answers
                ? Effect.succeed(`({'a1': b'${own}', 'c3': b'${path.dirname(own)}'},)`)
                : Effect.fail(new Error("Timeout was reached"));
            }),
        });
        // The portal gives no answer yet, as while the person signs in.
        expect(yield* host.folderState(yield* host.follow(own), 0)).toMatchObject({ _tag: "hold" });
        // It starts again, its mount gone as it is asked once more.
        up = false;
        yield* later;
        yield* host.follow(own);
        yield* later;
        up = true;
        answers = true;
        expect(yield* host.follow(path.join(own, "Music"))).toBe(path.join(stick, "Music"));
        expect(yield* host.follow(`${own}2`)).toBe(path.join(around, "Stick2"));
        expect(yield* host.follow(`${path.dirname(own)}2`)).toBe(`${path.dirname(own)}2`);
        // So does a folder to look in, or a file pointed at.
        expect(yield* host.folderAt(path.join(own, "One.mp4"))).toBe(path.join(stick, "One.mp4"));
        expect(host.picked()).toContainEqual({ at: stick, own });
        expect(new Set(asked)).toEqual(new Set(["['a1', 'c3']"]));

        // Another folder at its path now, which the portal doesn't open.
        fs.mkdirSync(own, { recursive: true });
        fs.chmodSync(path.dirname(stick), 0o700);
        fs.rmSync(stick, { recursive: true });
        fs.chmodSync(path.dirname(stick), 0o500);
        yield* later;
        const at = yield* host.follow(own);
        expect(at).toBe(stick);
        expect(yield* host.folderState(at, 0)).toMatchObject({ _tag: "hold" });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "in the Flatpak, a picked folder takes no download where by its own path the computer starts things from it, or it is Arroxy's own, and waits until the portal has told that path",
    () =>
      Effect.gen(function* () {
        const root = fs.realpathSync(tmp());
        const portal = path.join(root, "doc");
        const data = path.join(root, "data");
        const own = {
          a1: "/home/ann/.config/autostart",
          b2: path.join(data, "tools"),
          c3: "/home/ann/Films",
        };
        const picked = Object.entries(own).map(([id, at]) => {
          const dir = path.join(portal, id, path.basename(at));
          fs.mkdirSync(dir, { recursive: true });
          fs.chmodSync(path.dirname(dir), 0o500);
          return dir;
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            for (const id of fs.readdirSync(portal)) fs.chmodSync(path.join(portal, id), 0o700);
          }),
        );
        let answers = false;
        const host = makeHost(() => Effect.void, undefined, {
          mounts: Effect.succeed([
            { point: "/", type: "tmpfs", source: "tmpfs" },
            { point: portal, type: "fuse.portal", source: "portal" },
          ]),
          sandboxed: true,
          own: [{ at: data }],
          askPortal: () =>
            Effect.suspend(() =>
              answers
                ? Effect.succeed(
                    `({${Object.entries(own)
                      .map(([id, at]) => `'${id}': b'${at}'`)
                      .join(", ")}},)`,
                  )
                : Effect.fail(new Error("Timeout was reached")),
            ),
        });
        expect(yield* host.folderState(picked[0]!, 0)).toMatchObject({ _tag: "hold" });
        answers = true;
        yield* later;
        const states: Array<string> = [];
        for (const dir of picked) {
          const s = yield* host.folderState(dir, 0);
          states.push(s._tag === "failed" ? s.state : s._tag);
        }
        expect(states).toEqual(["starts_things", "arroxys_own", "ready"]);
      }).pipe(Effect.scoped),
  );

  // Bug: a folder on a network share or under an automounter was read with
  // synchronous calls, so a share that stopped answering hung the core.
  // Bug: only a path Host knew to be on a share was watched, so a drive
  // letter mapped to one, or a disk that stopped answering, hung it too;
  // and each call abandoned on a stuck share kept one of libuv's threads.
  it.effect(
    "a volume that gives no answer is offline, its later calls at once, until it answers again",
    () =>
      Effect.gen(function* () {
        const share = path.join(tmp(), "nas");
        const local = tmp();
        fs.mkdirSync(share);
        const { keys, onKey } = recorder();
        const host = makeHost(onKey, undefined, {
          mounts: Effect.succeed([
            { point: "/", type: "apfs", source: "/dev/disk1" },
            { point: share, type: "smbfs", source: "//me@nas.local/media" },
          ]),
        });
        yield* Effect.forkScoped(host.watch);
        yield* host.folderState(local, 0);
        const link = path.join(local, "link");
        fs.symlinkSync(share, link);
        yield* host.folderState(link, 0);
        // The share stops answering: every call on it waits until let go.
        const timers = manualTimers();
        const real = pathOps.call;
        const held: Array<() => Promise<void>> = [];
        let calls = 0;
        pathOps.call = <A>(f: () => Promise<A>) => {
          calls++;
          return new Promise<A>((resolve) => held.push(() => f().then(resolve)));
        };
        try {
          const state = yield* Effect.forkChild(host.folderState(path.join(share, "Music"), 0));
          const present = yield* Effect.forkChild(host.present(path.join(share, "a.mkv")));
          yield* timers.armed(2);
          // No answer for 5 s.
          expect(new Set(timers.waits)).toEqual(new Set([5000]));
          timers.fireAll();
          expect(yield* Fiber.join(state)).toMatchObject({
            _tag: "hold",
            state: "offline",
            hold: { code: "folder_offline" },
          });
          expect(yield* Fiber.join(present)).toBe("offline");
          // While a call on it is stuck, the share is offline at once,
          // and no call goes to it; another volume is still read.
          const before = calls;
          expect(yield* Effect.flip(host.files.stat(path.join(share, "b.mkv")))).toBeInstanceOf(
            Offline,
          );
          // So does one deep under a link into it.
          expect(
            yield* Effect.flip(host.files.stat(path.join(link, "Music", "Live", "b.mkv"))),
          ).toBeInstanceOf(Offline);
          expect(calls).toBe(before);
          pathOps.call = real;
          expect(yield* host.files.exists(local)).toBe(true);
          // It answers again, once what it was asked is done and Host has
          // heard back.
          yield* Effect.promise(() => Promise.all(held.map((go) => go())));
          yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
          expect(yield* host.present(path.join(share, "a.mkv"))).toBe("absent");
          // What waits on it looks again at once.
          yield* Effect.yieldNow;
          expect(keys).toEqual([mountsKey]);
        } finally {
          pathOps.call = real;
          timers.restore();
        }
      }).pipe(Effect.scoped),
  );

  // Bug: a large file just written to a hard disk or a USB stick takes
  // longer than 5 s to flush (18 s for 1 GB at 40 MB/s), and its drive was
  // offline until it was done, for every download on it.
  it.effect(
    "a flush that takes a minute leaves its drive answering and so do the calls beside it; one that gives no answer for minutes, or whose drive leaves meanwhile, is offline, and reads as still writing until then: for some hours at most to other files' steps, and to its own until the OS lists it no more",
    () =>
      Effect.gen(function* () {
        const t = machine();
        const drive = t.at("drive");
        t.plug("disk-1", drive);
        const file = path.join(drive, "film.mkv");
        fs.writeFileSync(file, "film");
        const host = hostOf(t);
        yield* host.volumeOf(file);
        const timers = manualTimers();
        const real = fileOps.sync;
        let flush = Promise.withResolvers<Flushed>();
        fileOps.sync = () => flush.promise;
        const flushing = Effect.gen(function* () {
          flush = Promise.withResolvers<Flushed>();
          const fiber = yield* Effect.forkChild(Effect.result(host.files.sync(file)));
          yield* timers.armed(1);
          return fiber;
        });
        try {
          const slow = yield* flushing;
          timers.pass(60_000);
          expect(yield* host.files.exists(file)).toBe(true);
          expect(yield* host.present(file)).toBe("present");
          flush.resolve("flushed");
          expect((yield* Fiber.join(slow))._tag).toBe("Success");

          const never = yield* flushing;
          timers.pass(10 * 60_000);
          expect(yield* Fiber.join(never)).toMatchObject({ failure: { _tag: "Offline" } });
          expect(yield* host.present(file)).toBe("offline");
          const beside = path.join(drive, "other");
          expect(yield* host.driveIs(beside)).toBe("writing");
          // It may be dead by then.
          yield* TestClock.adjust("3 hours");
          expect(yield* host.driveIs(beside)).toBe("silent");
          flush.resolve("flushed");
          yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
          expect(yield* host.present(file)).toBe("present");
          expect(yield* host.driveIs(file)).toBe("answers");

          const left = yield* flushing;
          const told: Array<string | undefined> = [];
          const wait = host.driveWait(drive, drive, (h) =>
            Effect.sync(() => void told.push(h?.code)),
          );
          yield* wait.begin;
          yield* TestClock.adjust("10 seconds");
          t.unplug(drive);
          yield* TestClock.adjust("5 seconds");
          expect(told).toEqual(["drive_writing", "folder_offline"]);
          yield* wait.over;
          flush.reject(Object.assign(new Error("EIO: i/o error, fsync"), { code: "EIO" }));
          expect(yield* Fiber.join(left)).toMatchObject({ failure: { _tag: "Offline" } });
        } finally {
          fileOps.sync = real;
          timers.restore();
        }
      }).pipe(Effect.scoped),
  );

  // Each flush holds one of the few threads every file call runs on.
  it.effect("a third flush waits until one of two ends, and only then does its time start", () =>
    Effect.gen(function* () {
      const host = hostOf(machine());
      const timers = manualTimers();
      const real = fileOps.sync;
      const started: Array<{ file: string; end: () => void }> = [];
      fileOps.sync = (file) =>
        new Promise(
          (end) => void started.push({ file: path.basename(file), end: () => end("flushed") }),
        );
      const names = () => started.map((s) => s.file);
      try {
        const dir = tmp();
        const flushes = yield* Effect.forEach(["a", "b", "c"], (f) =>
          Effect.forkChild(host.files.sync(path.join(dir, f))),
        );
        yield* timers.armed(2);
        yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
        expect([names(), timers.live.size]).toEqual([["a", "b"], 2]);
        started[0]!.end();
        yield* Fiber.join(flushes[0]!);
        yield* timers.armed(2);
        expect(names()).toEqual(["a", "b", "c"]);
        for (const s of started) s.end();
        yield* Effect.forEach(flushes, Fiber.join);
      } finally {
        fileOps.sync = real;
        timers.restore();
      }
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the volumes it saw, and the name limits it learned, in the database", () =>
    Effect.gen(function* () {
      const dir = tmp();
      const db = yield* openFresh(dir);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const t = machine();
      const [drive, elsewhere] = [t.at("drive"), t.at("drive 1")];
      t.plug("disk-1", drive);
      const host = hostOf(t, { sql: db.sql });
      // Seen first by a record's read, which can't write: kept once it ends.
      const v = yield* db.snapshot(host.volumeOf(path.join(drive, "a.mkv")));
      expect(v.within).toBe("a.mkv");
      const key = v.key;
      yield* host.lowerNameLimit(key, 143);
      yield* host.lowerNameLimit(key, 200);
      // A later start reads them back: where the drive was, and what it is.
      t.unplug(drive);
      const next = hostOf(t, { sql: db.sql });
      expect(yield* next.folderState(path.join(drive, "Music"), 0)).toMatchObject({
        state: "offline",
      });
      t.plug("disk-1", elsewhere);
      yield* later;
      expect(yield* next.folderState(path.join(elsewhere, "Music"), 0)).toMatchObject({
        _tag: "ready",
        volume: key,
        nameLimit: 143,
      });
      // And which drive was at each point it was seen at.
      expect(yield* hostOf(t, { sql: db.sql }).follow(path.join(drive, "Music"))).toBe(
        path.join(elsewhere, "Music"),
      );
      expect(yield* next.volumeOf(elsewhere)).toMatchObject({ key, nameLimit: 143 });
    }).pipe(Effect.scoped),
  );

  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
  it.effect.each([
    ["a disk", (t: Machine, at: string) => t.plug("disk-1", at)],
    ["a disk with no ID", (t: Machine, at: string) => t.plug(undefined, at)],
    ["a share", (t: Machine, at: string) => t.share(at, "//me@nas.local/media")],
  ] as const)(
    "a file recorded on %s Host never saw, not mounted now, is on that drive once it is mounted, after a restart too, and never on the system disk",
    ([, mount]) =>
      Effect.gen(function* () {
        const db = yield* openFresh(tmp());
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        const t = machine();
        const more = { sql: db.sql, mountParents: [t.at("")] };
        const drive = t.at("drive");
        const file = path.join(drive, "Movies", "a.mkv");
        const host = hostOf(t, more);
        const { key, within } = yield* host.volumeNamed(file);
        expect(within).toBe(path.join("Movies", "a.mkv"));
        expect(yield* host.mountOf(key)).toBeUndefined();
        // Another file there is on the same drive.
        expect((yield* host.volumeNamed(path.join(drive, "b.mkv"))).key).toBe(key);
        mount(t, drive);
        yield* later;
        expect(yield* host.mountOf(key)).toBe(drive);
        expect((yield* host.volumeOf(file)).key).toBe(key);
        const next = hostOf(t, more);
        expect((yield* next.volumeOf(file)).key).toBe(key);
        expect(yield* next.mountOf(key)).toBe(drive);
      }).pipe(Effect.scoped),
  );

  // The table read as the drive's folder answers has other entries for the
  // same drive than the one it was found in.
  it.effect("a drive seen first as another is plugged in is recorded once, and mounted", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = makeHost(() => Effect.void, undefined, {
        mounts: Effect.map(t.mounts, (all) => all.map((m) => ({ ...m }))),
        fsId: t.fsId,
      });
      yield* host.mountOf("v_9");
      const real = pathOps.call;
      const asked = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<void>();
      pathOps.call = <A>(f: () => Promise<A>) => {
        asked.resolve();
        return answer.promise.then(f);
      };
      try {
        const first = yield* Effect.forkChild(host.volumeOf(drive));
        yield* Effect.promise(() => asked.promise);
        t.plug("disk-2", t.at("other"));
        yield* later;
        answer.resolve();
        const { key } = yield* Fiber.join(first);
        expect(yield* host.mountOf(key)).toBe(drive);
        expect((yield* host.volumeOf(drive)).key).toBe(key);
      } finally {
        pathOps.call = real;
      }
    }),
  );

  it.effect("a file recorded on a drive that gives no answer is on that drive", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      const timers = manualTimers();
      const real = pathOps.call;
      const held: Array<() => Promise<void>> = [];
      pathOps.call = <A>(f: () => Promise<A>) =>
        new Promise<A>((resolve) => held.push(() => f().then(resolve)));
      try {
        const naming = yield* Effect.forkChild(host.volumeNamed(path.join(drive, "a.mkv")));
        yield* timers.armed(1);
        timers.fireAll();
        const { key } = yield* Fiber.join(naming);
        pathOps.call = real;
        yield* Effect.promise(() => Promise.all(held.map((go) => go())));
        yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
        expect((yield* host.volumeOf(drive)).key).toBe(key);
        expect(yield* host.mountOf(key)).toBe(drive);
      } finally {
        pathOps.call = real;
        timers.restore();
      }
    }).pipe(Effect.scoped),
  );
});

// Bug: on Windows Host read no mount table, so a mapped drive whose share
// didn't answer was a folder on a drive never seen, failing at once.
describe.runIf(process.platform === "win32")("Windows drives", () => {
  it.effect("a file recorded on a drive letter that isn't there is on a drive that is away", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void, undefined, {
        mounts: Effect.succeed([{ point: "C:\\", type: "local", source: "\\\\?\\Volume{c}\\" }]),
      });
      // R: is mapped to nothing on this machine.
      for (const file of ["R:\\Movies\\a.mkv", "\\\\nas.invalid\\media\\a.mkv"]) {
        const { key } = yield* host.volumeNamed(file);
        expect(key).not.toBe("");
        expect(yield* host.mountOf(key)).toBeUndefined();
      }
    }),
  );

  it.effect("holds a folder on a mapped drive whose share is away offline", () =>
    Effect.gen(function* () {
      // Q: and R: are mapped to nothing on this machine.
      // Hand-written, as `parseNetUse` reads a mapped drive.
      const host = makeHost(() => Effect.void, undefined, {
        mounts: Effect.succeed([
          { point: "C:\\", type: "local", source: "\\\\?\\Volume{c}\\" },
          { point: "Q:\\", type: "smb", source: "\\\\nas.invalid\\media" },
        ]),
      });
      expect(yield* host.folderState("Q:\\Movies", 0)).toMatchObject({
        _tag: "hold",
        state: "offline",
        hold: { code: "folder_offline" },
      });
      expect(yield* host.folderState("R:\\Movies", 0)).toMatchObject({
        _tag: "failed",
        state: "never_seen",
      });
    }),
  );

  // Bug: each record read asked a share with no drive letter whether it is there,
  // so while the share gave no answer four of them held every read connection,
  // and the details of a download on another drive took 5 s to open.
  it.effect(
    "while a share with no drive letter gives no answer, reads of records wait 0.3 s at most, those of its files say it is where it last was, and its volume is named to have them read again once that proves wrong",
    () =>
      Effect.gen(function* () {
        const db = yield* openFresh(tmp());
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        const { keys, onKey } = recorder();
        const host = makeHost(onKey, undefined, {
          sql: db.sql,
          mounts: Effect.succeed([{ point: "C:\\", type: "local", source: "\\\\?\\Volume{c}\\" }]),
        });
        yield* Effect.forkScoped(host.watch);
        const own = (yield* host.volumeOf("C:\\Windows")).key;
        const read = (volume: string) => db.snapshot(host.mountOf(volume));
        const timers = manualTimers();
        const real = pathOps.call;
        // Also after the time limit, which a read that waits on the share runs into.
        onTestFinished(() => {
          pathOps.call = real;
          timers.restore();
        });
        const film = "\\\\nas.invalid\\films\\a.mkv";
        const none = { existing: undefined, resolved: film, real: film };
        pathOps.call = () => Promise.resolve(none as never);
        const share = (yield* host.volumeNamed(film)).key;
        // Its first answer comes late: away until then.
        const slow = Promise.withResolvers<never>();
        pathOps.call = () => slow.promise;
        const early = yield* Effect.forkChild(read(share));
        yield* timers.armed(1);
        yield* TestClock.adjust("300 millis");
        expect(yield* Fiber.join(early)).toBeUndefined();
        slow.resolve(true as never);
        yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
        expect(host.misread()).toEqual([share]);
        expect(yield* read(share)).toBe("\\\\nas.invalid\\films");
        yield* TestClock.adjust("2 seconds");
        keys.length = 0;
        // Then it falls silent.
        let calls = 0;
        pathOps.call = () => {
          calls++;
          return new Promise(() => {});
        };
        // More of them than there are connections to read on.
        const waiting = yield* Effect.forEach(Array.from({ length: 6 }), () =>
          Effect.forkChild(read(share)),
        );
        yield* timers.armed(1);
        const other = yield* Effect.forkChild(read(own));
        yield* TestClock.adjust("300 millis");
        expect(yield* Fiber.join(other)).toBe("C:\\");
        for (const w of waiting) expect(yield* Fiber.join(w)).toBe("\\\\nas.invalid\\films");
        expect(calls).toBe(1);
        expect(keys).toEqual([]);
        // Given up after 5 s.
        timers.pass(5000);
        yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
        yield* TestClock.adjust("2 seconds");
        expect(keys).toEqual([mountsKey]);
        expect(host.misread()).toEqual([share]);
        expect(yield* read(share)).toBeUndefined();
      }).pipe(Effect.scoped),
  );

  // The system drive can't leave: a file that isn't there reads missing with
  // no read of the mount table, as the root volume's does elsewhere.
  it.effect("a file call that finds nothing on the system drive starts no mount read", () =>
    Effect.gen(function* () {
      const system = process.env["SystemDrive"] ?? "C:";
      let reads = 0;
      const host = makeHost(() => Effect.void, undefined, {
        mounts: Effect.suspend(() => {
          reads++;
          // Hand-written: the one local volume Windows lists for its system
          // drive, as `mountvol` prints it.
          return Effect.succeed([
            { point: `${system}\\`, type: "local", source: "\\\\?\\Volume{c}\\" },
          ]);
        }),
      });
      const missing = `${system}\\arroxy-missing\\a.mkv`;
      yield* host.volumeOf(missing);
      const before = reads;
      expect(yield* host.files.stat(missing)).toBeUndefined();
      expect(yield* host.files.exists(missing)).toBe(false);
      yield* host.files.remove(missing);
      expect(reads).toBe(before);
    }),
  );

  // Bug: Library asked for a fresh mount table for the volume of each file it
  // delivered, and a read of it runs two programs (`mountvol` and `net use`,
  // about 40 ms), so a delivery waited on several of them and a long list
  // delivered about four files a second.  The system drive can't
  // leave, so a fresh look at its volume has nothing to find.
  it.effect("a fresh look at the system drive's volume starts no mount read", () =>
    Effect.gen(function* () {
      const system = process.env["SystemDrive"] ?? "C:";
      // Windows' own: the temp folder may be on another drive.
      const folder = process.env["SystemRoot"] ?? `${system}\\Windows`;
      let reads = 0;
      const host = makeHost(() => Effect.void, undefined, {
        mounts: Effect.suspend(() => {
          reads++;
          // Hand-written: the one local volume Windows lists for its system
          // drive, as `mountvol` prints it.
          return Effect.succeed([
            { point: `${system}\\`, type: "local", source: "\\\\?\\Volume{c}\\" },
          ]);
        }),
      });
      const key = (yield* host.volumeOf(folder)).key;
      // Within the 2 s a table read answers lookups: only a fresh look reads again.
      const before = reads;
      expect(yield* host.mountOf(key, true)).toBe(`${system}\\`.toUpperCase());
      expect(reads).toBe(before);
    }),
  );

  // A SUBST letter, or one a filesystem driver mounts, is in no table.
  it.effect("keeps the volume of a drive the OS's table doesn't list", () =>
    Effect.gen(function* () {
      const mounts: Array<Mount> = [];
      const host = makeHost(() => Effect.void, undefined, {
        mounts: Effect.sync(() => [...mounts]),
      });
      const folder = tmp();
      const key = (yield* host.volumeOf(folder)).key;
      mounts.push({ point: "Q:\\", type: "smb", source: "\\\\nas.invalid\\media" });
      yield* TestClock.adjust("10 seconds");
      expect((yield* host.volumeOf(folder)).key).toBe(key);
      expect(yield* host.mountOf(key)).toBe(path.parse(fs.realpathSync(folder)).root.toUpperCase());
    }),
  );

  it.effect("finds a folder's drive in the OS's own table", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void);
      const folder = tmp();
      const state = yield* host.folderState(folder, 0);
      expect(state).toMatchObject({ _tag: "ready" });
      const volume = (state as Extract<FolderState, { _tag: "ready" }>).volume;
      expect(yield* host.mountOf(volume)).toBe(
        path.parse(fs.realpathSync(folder)).root.toUpperCase(),
      );
    }),
  );
});

describe("the mount table", () => {
  it("reads macOS's mount output, spaces and parentheses in points included", () => {
    const text = [
      "/dev/disk3s1s1 on / (apfs, sealed, local, read-only, journaled)",
      "map -static on /System/Volumes/Data/media (autofs, automounted, nobrowse)",
      "/dev/disk5s1 on /Volumes/Backups of Sam’s MacBook Pro (apfs, local, nodev, nosuid, journaled, nobrowse)",
      "/dev/disk6s1 on /Volumes/Disk (2) (exfat, local, nodev, nosuid, noowners)",
      "//sam@synology._smb._tcp.local/media on /System/Volumes/Data/media (smbfs, nodev, nosuid, automounted, noowners, nobrowse)",
      "OrbStack:/OrbStack on /Users/sam/OrbStack (nfs, nodev, nosuid, noatime, mounted by sam)",
      "",
    ].join("\n");
    const mounts = parseMountOutput(text);
    expect(mounts.map((m) => [m.point, m.type])).toEqual([
      ["/", "apfs"],
      ["/System/Volumes/Data/media", "autofs"],
      ["/Volumes/Backups of Sam’s MacBook Pro", "apfs"],
      ["/Volumes/Disk (2)", "exfat"],
      ["/System/Volumes/Data/media", "smbfs"],
      ["/Users/sam/OrbStack", "nfs"],
    ]);
    // The share mounted over the automounter's entry is what the folder is on.
    const on = (p: string, table = mounts) => {
      const m = mountAt(p, table, "darwin");
      return [m.point, m.type];
    };
    expect(on("/System/Volumes/Data/media/Shows")).toEqual(["/System/Volumes/Data/media", "smbfs"]);
    expect(on("/Volumes/Disk (2)/a")).toEqual(["/Volumes/Disk (2)", "exfat"]);
    expect(on("/Users/sam/OrbStack/x")).toEqual(["/Users/sam/OrbStack", "nfs"]);
    expect(on("/Users/sam/Movies")).toEqual(["/", "apfs"]);
    // Before the share is mounted over it, the automounter's entry is no mount.
    expect(on("/System/Volumes/Data/media/Shows", mounts.slice(0, 2))).toEqual(["/", "apfs"]);
  });

  it("knows a share by its server and share, whoever mounted it", () => {
    const at = (source: string, type: string) => {
      const s = shareOf(source, type);
      return s === undefined ? undefined : `${s.server}${s.path}`;
    };
    expect(at("//sam@Synology._smb._tcp.local./Media", "smbfs")).toBe(
      at("//guest@synology._smb._tcp.local/media", "smbfs"),
    );
    expect(at("//NAS/My%20Music", "smbfs")).toBe("nas/my music");
    expect(at("nas:/volume1/Music/", "nfs")).toBe("nas/volume1/Music");
    expect(at("me@box:/srv", "fuse.sshfs")).toBe("box/srv");
    expect(at("https://dav.example.com/remote.php/files", "davfs")).toBe(
      "dav.example.com/remote.php/files",
    );
  });

  // Bug: `mountvol` and `net use` print in the console's OEM code page, so a
  // folder mount or share named in letters the page lacks read as `_` or
  // `?`, and one in letters it has couldn't be decoded: a folder on it was
  // put on the wrong volume, or two such shares took one key.
  describe("a Windows mount table named in any script", () => {
    // Captured on Windows 11 x64 at code page 437 (2026-12-09): `mountvol`
    // and `net use` with a volume mounted at `C:\Мітка` and `Z:` mapped to
    // `\\localhost\Тека`; then, hand-written, the whole read
    // (`wholeMounts`) of the same table and a connection with no letter, in
    // the form Windows Server 2025 gave a folder mount and a share named in
    // Cyrillic and Chinese (2026-12-25), decoded.
    const mountvol = [
      "Possible values for VolumeName along with current mount points are:",
      "",
      "    \\\\?\\Volume{78fda3dd-7c79-47db-b98b-c9f0d3d496b9}\\",
      "        C:\\",
      "",
      "    \\\\?\\Volume{25f3b7ac-bf66-4b6c-b3a0-08ad4dad92c1}\\",
      "        *** NO MOUNT POINTS ***",
      "",
      "    \\\\?\\Volume{eb77a528-0000-0000-0000-010000000000}\\",
      "        C:\\_____\\",
      "",
    ].join("\r\n");
    const netUse = [
      "Status       Local     Remote                    Network",
      "",
      "-------------------------------------------------------------------------------",
      "OK           Z:        \\\\localhost\\????          Microsoft Windows Network",
      "The command completed successfully.",
      "",
    ].join("\r\n");
    const lines = [
      'local\tWin32_Directory.Name="C:\\\\"\tWin32_Volume.DeviceID="\\\\\\\\?\\\\Volume{78fda3dd-7c79-47db-b98b-c9f0d3d496b9}\\\\"',
      'local\tWin32_Directory.Name="C:\\\\Мітка"\tWin32_Volume.DeviceID="\\\\\\\\?\\\\Volume{eb77a528-0000-0000-0000-010000000000}\\\\"',
      "smb\tZ:\t\\\\localhost\\Тека",
      "smb\t\t\\\\localhost\\nowhere",
      "",
    ].join("\n");
    const whole = [
      {
        point: "C:\\",
        type: "local",
        source: "\\\\?\\Volume{78fda3dd-7c79-47db-b98b-c9f0d3d496b9}\\",
      },
      {
        point: "C:\\Мітка",
        type: "local",
        source: "\\\\?\\Volume{eb77a528-0000-0000-0000-010000000000}\\",
      },
      { point: "Z:\\", type: "smb", source: "\\\\localhost\\Тека" },
    ];
    const asked = (got: ReadonlyArray<Mount>) => {
      let n = 0;
      return {
        whole: Effect.sync(() => {
          n++;
          return got;
        }),
        count: () => n,
      };
    };
    const latin1 = (text: string) => Buffer.from(text, "latin1");

    it.effect("is read again whole where the tools lost a letter, once per table", () =>
      Effect.gen(function* () {
        expect(parseWholeMounts(lines)).toEqual(whole);
        // Hand-written: a volume mounted on a folder of a volume with no
        // letter, which no user's path starts with, as `mountvol` drops it.
        const unlettered =
          'local\tWin32_Directory.Name="\\\\\\\\?\\\\Volume{y}\\\\Archive"\tWin32_Volume.DeviceID="\\\\\\\\?\\\\Volume{x}\\\\"';
        expect(parseWholeMounts(unlettered)).toEqual([]);
        const read = asked(parseWholeMounts(lines));
        // Another table than the other tests', so none of them read it first.
        const vols = latin1(`${mountvol}\r\n`);
        expect(yield* windowsMounts(vols, latin1(netUse), read.whole)).toEqual(whole);
        expect(yield* windowsMounts(vols, latin1(netUse), read.whole)).toEqual(whole);
        expect(read.count()).toBe(1);
      }),
    );

    it.effect(
      "a share in a letter the code page has is read again whole; a plain table, never",
      () =>
        Effect.gen(function* () {
          // `ü` is 0x81 at code page 437, as `net use` prints `\\nas\Müsik`;
          // hand-written, and the whole read's answer a stand-in for it.
          const musik = Buffer.concat([
            latin1("OK           Y:        \\\\nas\\M"),
            Buffer.from([0x81]),
            latin1("sik          Microsoft Windows Network\r\n"),
          ]);
          const named = [{ point: "Y:\\", type: "smb", source: "\\\\nas\\Müsik" }];
          expect(yield* windowsMounts(latin1(""), musik, Effect.succeed(named))).toEqual(named);
          const plain = latin1(mountvol.split("\r\n").slice(0, 4).join("\r\n"));
          const never = asked([]);
          expect(yield* windowsMounts(plain, latin1(""), never.whole)).toEqual([whole[0]]);
          expect(never.count()).toBe(0);
          // A whole read that fails leaves the tools' reading, and isn't
          // asked again for the same table.
          let failed = 0;
          const failing = Effect.suspend(() => {
            failed++;
            return Effect.fail(new Error("no"));
          });
          for (let i = 0; i < 2; i++)
            expect(yield* windowsMounts(latin1(netUse), latin1(netUse), failing)).toEqual([
              { point: "Z:\\", type: "smb", source: "\\\\localhost\\????" },
            ]);
          expect(failed).toBe(1);
          // Until 10 minutes have passed, as a read at login may run out of time.
          yield* TestClock.adjust("10 minutes");
          yield* windowsMounts(latin1(netUse), latin1(netUse), failing);
          expect(failed).toBe(2);
        }),
    );
  });

  it("puts a Windows path on its table entry, else on its drive letter or UNC share", () => {
    const table: ReadonlyArray<Mount> = [
      { point: "C:\\", type: "local", source: "\\\\?\\Volume{1}\\" },
      { point: "C:\\Mounts\\Archive", type: "local", source: "\\\\?\\Volume{3}\\" },
    ];
    expect(mountAt("c:\\mounts\\archive\\x", table, "win32").source).toBe("\\\\?\\Volume{3}\\");
    expect(mountAt("C:\\Users\\me", table, "win32").point).toBe("C:\\");
    expect(mountAt("d:\\Music\\a.flac", table, "win32")).toEqual({
      point: "D:\\",
      type: "",
      source: "",
    });
    expect(mountAt("\\\\?\\D:\\Music", [], "win32").point).toBe("D:\\");
    expect(mountAt("\\\\NAS\\Media\\Shows", [], "win32")).toEqual({
      point: "\\\\NAS\\Media",
      type: "smb",
      source: "\\\\NAS\\Media",
    });
    expect(mountAt("\\\\?\\UNC\\nas\\media\\x", [], "win32").point).toBe("\\\\nas\\media");
  });

  // On Windows too, a folder follows its drive: a drive letter left empty
  // is a point its drive left.
  it("finds the point a drive left, a Windows drive letter the table no longer lists included", () => {
    const points = ["/Volumes/A", "/Volumes/A/Sub", "E:\\"];
    const root: Mount = { point: "/", type: "apfs", source: "/dev/disk1" };
    expect(followedFrom("/Volumes/A/Sub/x", root, true, points, "darwin")).toBe("/Volumes/A/Sub");
    expect(followedFrom("/Users/me", root, true, points, "darwin")).toBeUndefined();
    const e = mountAt("e:\\Music", [], "win32");
    expect(followedFrom("e:\\Music", e, false, points, "win32")).toBe("E:\\");
    expect(followedFrom("e:\\Music", e, true, points, "win32")).toBeUndefined();
  });
});

describe("home folders", () => {
  // Bug: a Music or Videos folder the computer lacks, or its person turned
  // off, was offered by the permission alone, and each download there refused.
  it("the Flatpak offers the places its permissions let it write and its sandbox has, Downloads always, and a place not offered is the Downloads folder", () => {
    const here = homesOf("linux", "/home/me");
    // The sandbox's mounts: its own root and the home it makes there, then
    // each folder it shares.
    const mount = (point: string, type = "ext4"): Mount => ({ point, type, source: "/dev/sda1" });
    const offered = (
      filesystems: string,
      shares = Object.values(here),
      real?: (p: string) => string,
    ) => {
      const served = placesIn(
        here,
        `[Context]\nfilesystems=${filesystems}\n`,
        [mount("/", "tmpfs"), mount("/home/me", "tmpfs"), ...shares.map((p) => mount(p))],
        real,
      );
      for (const p of placeNames)
        expect(served[p]).toBe(placesOffered(served, true).includes(p) ? here[p] : here.downloads);
      return placesOffered(served, true);
    };
    expect(placesOffered(here, false)).toEqual(placeNames);
    // The manifest's grants (packages/shell/package/flatpak.ts).
    const granted = "xdg-download;xdg-videos;xdg-music;";
    expect(offered(granted)).toEqual(["downloads", "music", "videos"]);
    expect(offered(granted, ["/home/me/Downloads", "/home/me/Videos"])).toEqual([
      "downloads",
      "videos",
    ]);
    // Music a link to another disk, which is what Flatpak shares.
    expect(
      offered(granted, ["/home/me/Downloads", "/data/Music"], (p) =>
        p === "/home/me/Music" ? "/data/Music" : p,
      ),
    ).toEqual(["downloads", "music"]);
    // Only Downloads granted, a grant read-only or denied, and a user's override adding one.
    expect(offered("xdg-download;")).toEqual(["downloads"]);
    expect(offered("xdg-download;xdg-videos:ro;!xdg-music;xdg-pictures:create;")).toEqual([
      "downloads",
      "pictures",
    ]);
    expect(offered("home;")).toEqual(placeNames);
    expect(offered("")).toEqual(["downloads"]);
  });

  // The text `reg query` prints for the key, as Windows writes it (hand-written,
  // modeled on a OneDrive Known Folder Move that moved Documents, Pictures and
  // Desktop and left the rest, and on Windows' default values).
  const shellFolders = [
    "",
    "HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders",
    "    Personal    REG_EXPAND_SZ    %OneDrive%\\Documents",
    "    My Pictures    REG_EXPAND_SZ    %OneDrive%\\Pictures",
    "    Desktop    REG_EXPAND_SZ    %OneDrive%\\Desktop",
    "    My Music    REG_EXPAND_SZ    %USERPROFILE%\\Music",
    "    My Video    REG_EXPAND_SZ    D:\\Films and shows",
    "    {374DE290-123F-4565-9164-39C4925E467B}    REG_EXPAND_SZ    %USERPROFILE%\\Downloads",
    "",
  ].join("\r\n");

  it("reads Windows' known folders, a OneDrive-moved one included, keeping the usual folder for a role it can't resolve", () => {
    const home = "C:\\Users\\ann";
    expect(homesOf("win32", home, shellFolders, { OneDrive: "C:\\Users\\ann\\OneDrive" })).toEqual({
      downloads: "C:\\Users\\ann\\Downloads",
      music: "C:\\Users\\ann\\Music",
      videos: "D:\\Films and shows",
      pictures: "C:\\Users\\ann\\OneDrive\\Pictures",
      documents: "C:\\Users\\ann\\OneDrive\\Documents",
      desktop: "C:\\Users\\ann\\OneDrive\\Desktop",
    });
    // OneDrive's variable unset: its roles keep the usual folders.
    expect(homesOf("win32", home, shellFolders, {})).toMatchObject({
      documents: "C:\\Users\\ann\\Documents",
      pictures: "C:\\Users\\ann\\Pictures",
      desktop: "C:\\Users\\ann\\Desktop",
      videos: "D:\\Films and shows",
    });
    // Text the OS wrote in a code page the daemon can't read, or a relative
    // path, names no folder.
    const odd = [
      "    My Video    REG_EXPAND_SZ    D:\\\uFFFD\uFFFD",
      "    Personal    REG_EXPAND_SZ    Documents",
    ].join("\r\n");
    expect(homesOf("win32", home, odd, {})).toEqual(homesOf("win32", home));
    // A value name in any case, a REG_SZ one, a share, and a variable no
    // one set in the middle of a path (which would otherwise read D:\Pics).
    const other = [
      "    my music    REG_SZ    \\\\nas\\home\\Music",
      "    My Pictures    REG_EXPAND_SZ    D:\\%Unset%\\Pics",
    ].join("\r\n");
    expect(homesOf("win32", home, other, {})).toEqual({
      ...homesOf("win32", home),
      music: "\\\\nas\\home\\Music",
    });
  });

  // Bug: the key was read through `reg query`, which prints in the console's
  // code page and turns a letter it lacks into `?`; `reg export` writes UTF-16.
  it("reads a key's text values from a `reg export` file, whatever their letters", () => {
    // Captured on Windows 11 x64 (`reg export`, 2026-12-09) from a key with
    // these two values, read as UTF-16.
    const exported = [
      "\uFEFFWindows Registry Editor Version 5.00",
      "",
      "[HKEY_CURRENT_USER\\Software\\ArroxyProbe]",
      '"My Pictures"=hex(2):25,00,55,00,53,00,45,00,52,00,50,00,52,00,4f,00,46,00,49,\\',
      "  00,4c,00,45,00,25,00,5c,00,4f,00,6e,00,65,00,44,00,72,00,69,00,76,00,65,00,\\",
      "  5c,00,17,04,3e,04,31,04,00,00",
      '"My Video"="D:\\\\Ві \\"q\\" \\\\x"',
      "",
    ].join("\r\n");
    const text = registryLines(exported);
    expect(text.split("\r\n")).toEqual([
      "    My Pictures    REG_EXPAND_SZ    %USERPROFILE%\\OneDrive\\Зоб",
      '    My Video    REG_SZ    D:\\Ві "q" \\x',
    ]);
    expect(homesOf("win32", "C:\\Users\\ann", text, {})).toMatchObject({
      pictures: "C:\\Users\\ann\\OneDrive\\Зоб",
    });
    // A REG_SZ whose data isn't one string exports as `hex(1):` (hand-written,
    // in regedit's format): read as its text.
    expect(registryLines('[K]\r\n"Desktop"=hex(1):44,00,3a,00,5c,00,00,00\r\n')).toBe(
      "    Desktop    REG_SZ    D:\\",
    );
    // The key's default value, which has no name (hand-written, in regedit's format).
    expect(registryLines('[K]\r\n@="C:\\\\b.exe"\r\n')).toBe(
      "    (Default)    REG_SZ    C:\\b.exe",
    );
    // A subkey's values, which an export lists after the key's, are not the key's.
    expect(
      registryLines(`${exported}[HKEY_CURRENT_USER\\Software\\ArroxyProbe\\Sub]\r\n"x"="y"\r\n`),
    ).toBe(text);
  });

  it("reads Linux's XDG user folders, keeping the usual one for a role left out or off", () => {
    const userDirs = [
      "# written by xdg-user-dirs-update",
      'XDG_DOWNLOAD_DIR="$HOME/Téléchargements"',
      'XDG_MUSIC_DIR="/srv/music"',
      'XDG_VIDEOS_DIR="$HOME/"',
      'XDG_PICTURES_DIR="$HOME/My \\"Pics\\""',
      'XDG_DESKTOP_DIR="$HOME/Bureau"',
      "",
    ].join("\n");
    expect(homesOf("linux", "/home/me", userDirs)).toEqual({
      downloads: "/home/me/Téléchargements",
      music: "/srv/music",
      videos: "/home/me/Videos",
      pictures: '/home/me/My "Pics"',
      documents: "/home/me/Documents",
      desktop: "/home/me/Bureau",
    });
  });
});

// A delivered file carries the mark the OS's own warnings read, as
// a browser's download does: on macOS the quarantine attribute Gatekeeper
// reads, with Chrome's flags; on Windows the Internet zone with the link it
// came from, which SmartScreen and Office's Protected View read.
it.skipIf(process.platform !== "darwin" && process.platform !== "win32")(
  "marks files as downloaded from the internet, as browsers do, and says of each whether it kept its mark",
  async () => {
    const file = path.join(tmp(), "One.mp4");
    fs.writeFileSync(file, "one");
    const at = new Date("2026-11-16T12:00:00Z");
    // One closed to writing, which says nothing of its drive, and one moved
    // away meanwhile, which is never made again.
    const shut = path.join(tmp(), "shut.mp4");
    fs.writeFileSync(shut, "shut");
    fs.chmodSync(shut, 0o444);
    const gone = path.join(tmp(), "gone.mp4");
    const mark_ = (paths: ReadonlyArray<string>) =>
      Effect.runPromise(
        markDownloaded(paths, "https://fixture.test/one", process.platform, makeFiles(), at),
      );
    expect(await mark_([shut, gone, file])).toEqual(["untold", "untold", "kept"]);
    expect(await mark_([file])).toEqual(["kept"]);
    const win = process.platform === "win32";
    const mark = win
      ? fs.readFileSync(`${file}:Zone.Identifier`, "utf8")
      : execFileSync("/usr/bin/xattr", ["-p", "com.apple.quarantine", file], {
          encoding: "utf8",
        }).trim();
    expect(mark).toBe(
      win
        ? "[ZoneTransfer]\r\nZoneId=3\r\nHostUrl=https://fixture.test/one\r\n"
        : `0081;${(at.getTime() / 1000).toString(16)};Arroxy;`,
    );
    expect(fs.readFileSync(file, "utf8")).toBe("one");
    expect(fs.existsSync(gone)).toBe(false);
  },
);

// The line that a drive can't keep the mark is said only where it is true: a
// file a virus scanner holds as it arrives is on a drive that can.
it("a file is said to be on a drive without marks only for that drive's own answer, and one held a moment is marked once let go", async () => {
  const refusal = (code: string) => Object.assign(new Error(code), { code });
  const real = fileOps.pause;
  fileOps.pause = () => Promise.resolve();
  try {
    const marked = (answers: ReadonlyArray<string>) => {
      const left = [...answers];
      const wrote = new Set<string>(["C:\\One.exe"]);
      return Effect.runPromise(
        markDownloaded(["C:\\One.exe"], "https://fixture.test/one", "win32", {
          ...makeFiles(),
          exists: (p) => Effect.succeed(wrote.has(p)),
          write: (p) =>
            Effect.suspend(() => {
              const code = left.shift();
              return code === undefined
                ? Effect.sync(() => void wrote.add(p))
                : Effect.fail(refusal(code));
            }),
        }),
      );
    };
    expect(await marked(["ENOENT"])).toEqual(["refused"]);
    expect(await marked(["EBUSY", "EPERM"])).toEqual(["kept"]);
    expect(await marked(Array.from({ length: 50 }, () => "EBUSY"))).toEqual(["untold"]);
  } finally {
    fileOps.pause = real;
  }
});

// Bug: on Windows a file "moved to the trash" was deleted outright, and a
// trash that refused a file threw where nothing could catch it.
describe("trash", () => {
  const tmp = () => tempFolder("trash");

  // This user, whose own trash folders the tests make.
  const uid = process.getuid?.() ?? 0;
  // A drive mounted at `volume`: every path under it, by either its name or
  // its real path, reads another device.
  const onVolume = (volume: string): ReturnType<typeof makeFiles> => {
    const files = makeFiles();
    const tops = [volume, fs.realpathSync(volume)];
    return {
      ...files,
      stat: (p: string) =>
        Effect.map(files.stat(p), (st) =>
          st !== undefined && tops.some((v) => p === v || p.startsWith(`${v}${path.sep}`))
            ? { ...st, dev: st.dev + 1 }
            : st,
        ),
    };
  };

  // Neither trash is ever on Windows, whose modes and separators differ.
  it.skipIf(process.platform === "win32")(
    "moves a file on another drive into that drive's own trash on macOS, as the Finder does",
    async () => {
      const volume = tmp();
      const file = path.join(volume, "Films", "One.mp4");
      fs.mkdirSync(path.dirname(file));
      fs.writeFileSync(file, "one");
      const home = tmp();
      await Effect.runPromise(
        trashFile(file, "darwin", home, onVolume(volume), undefined, undefined, uid),
      );
      const trashes = path.join(volume, ".Trashes");
      expect(fs.readdirSync(path.join(trashes, String(uid)))).toEqual(["One.mp4"]);
      expect(fs.statSync(path.join(trashes, String(uid))).mode & 0o777).toBe(0o700);
      expect(fs.existsSync(path.join(home, ".Trash"))).toBe(false);
      // Lets the temp folder go, whatever the test found.
      onTestFinished(() => fs.chmodSync(trashes, 0o755));
      // Each user may add their own folder, and none can list another's.
      expect(fs.statSync(trashes).mode & 0o7777).toBe(0o1333);
    },
  );

  // Neither trash is ever on Windows, whose modes and separators differ.
  // The spec's first choice is the user's folder in an administrator's
  // sticky `.Trash`; one that isn't sticky could be emptied by any user, so
  // it leaves that for the user's own `.Trash-<uid>`.
  it.skipIf(process.platform === "win32").each([
    ["no shared .Trash", undefined, `.Trash-${uid}`],
    ["a shared .Trash that isn't sticky", 0o777, `.Trash-${uid}`],
    ["an administrator's sticky .Trash", 0o1777, path.join(".Trash", String(uid))],
  ])(
    "moves a file on another drive into that drive's own trash on Linux, its note naming it from the drive's top, with %s",
    async (_, shared, own) => {
      const volume = tmp();
      const file = path.join(volume, "Films", "One.mp4");
      fs.mkdirSync(path.dirname(file));
      fs.writeFileSync(file, "one");
      if (shared !== undefined) {
        fs.mkdirSync(path.join(volume, ".Trash"));
        fs.chmodSync(path.join(volume, ".Trash"), shared);
      }
      const home = tmp();
      await Effect.runPromise(
        trashFile(file, "linux", home, onVolume(volume), undefined, undefined, uid),
      );
      const trash = path.join(volume, own);
      expect(fs.statSync(trash).mode & 0o777).toBe(0o700);
      expect(fs.readdirSync(path.join(trash, "files"))).toEqual(["One.mp4"]);
      expect(fs.readFileSync(path.join(trash, "info", "One.mp4.trashinfo"), "utf8")).toContain(
        "Path=Films/One.mp4\n",
      );
      expect(fs.existsSync(path.join(home, ".local"))).toBe(false);
    },
  );

  // The freedesktop.org trash spec: a trash folder that is a link, or that
  // another user owns, could hand what goes in it to someone else.
  it.skipIf(process.platform === "win32").each([
    ["a link to another folder", "link"],
    ["another user's folder", "theirs"],
  ])("leaves a file in place when its drive's trash folder is %s", async (_, what) => {
    const volume = tmp();
    const file = path.join(volume, "One.mp4");
    fs.writeFileSync(file, "one");
    const elsewhere = tmp();
    if (what === "link") fs.symlinkSync(elsewhere, path.join(volume, `.Trash-${uid}`));
    // A folder this user made, read as another user's.
    const as = what === "theirs" ? uid + 1 : uid;
    if (what === "theirs") fs.mkdirSync(path.join(volume, `.Trash-${as}`), { mode: 0o700 });
    await expect(
      Effect.runPromise(
        trashFile(file, "linux", tmp(), onVolume(volume), undefined, undefined, as),
      ),
    ).rejects.toThrow("isn't a trash folder");
    expect(fs.readFileSync(file, "utf8")).toBe("one");
    expect(fs.readdirSync(elsewhere)).toEqual([]);
  });

  it("sends a file to Windows' Recycle Bin, fails when it refuses, keeping the file, and says when its drive has none", async () => {
    const file = path.join(tmp(), "One.mp4");
    fs.writeFileSync(file, "one");
    const sent: Array<string> = [];
    await Effect.runPromise(
      trashFile(file, "win32", tmp(), makeFiles(), undefined, async (f) => {
        sent.push(f);
        fs.rmSync(f);
        return "trashed";
      }),
    );
    expect(sent).toEqual([file]);
    fs.writeFileSync(file, "one");
    await expect(
      Effect.runPromise(
        trashFile(file, "win32", tmp(), makeFiles(), undefined, () =>
          Promise.reject(new Error("refused")),
        ),
      ),
    ).rejects.toThrow("refused");
    expect(fs.existsSync(file)).toBe(true);
    // A drive with no Recycle Bin, where sending it would delete it for
    // good: the file stays, and the caller hears there is no trash.
    expect(
      await Effect.runPromise(
        trashFile(file, "win32", tmp(), makeFiles(), undefined, () => Promise.resolve("no_trash")),
      ),
    ).toBe("no_trash");
  });

  // Bug: the Flatpak moved a file toward a trash of its own sandbox, which no
  // rename from Downloads reaches, so nothing ever went to the trash there.
  it("in the Flatpak, hands a file to the desktop's trash, says it went only once it has, and leaves in place one the desktop refuses", async () => {
    const folder = tmp();
    const trash = (name: string, desktop: (file: string) => void) => {
      const file = path.join(folder, name);
      fs.writeFileSync(file, "one");
      const host = makeHost(() => Effect.void, undefined, {
        sandboxed: true,
        home: tmp(),
        desktopTrash: async (f) => {
          expect(f).toBe(file);
          desktop(f);
        },
      });
      return Effect.runPromise(host.trash(file));
    };
    const left = () => fs.readdirSync(folder);
    expect(await trash("One.mp4", (f) => fs.rmSync(f))).toBe("trashed");
    await expect(
      trash("Two.mp4", () => {
        throw new Error("Trash portal failed");
      }),
    ).rejects.toThrow("Trash portal failed");
    // A desktop that answers yes and leaves the file.
    await expect(trash("Three.mp4", () => {})).rejects.toThrow("is still there");
    expect(left().sort()).toEqual(["Three.mp4", "Two.mp4"]);
  });

  // The desktop's trash takes no file from the folder picker's mount
  // (xdg-desktop-portal 1.18 to 1.21, seen on Ubuntu 26.04).
  it.skipIf(process.platform === "win32")(
    "in the Flatpak, a file in a folder given through the system's folder picker has no trash, by either name of the folder, and one in a shared folder goes to the desktop's",
    async () => {
      const root = fs.realpathSync(tmp());
      const under = (...at: ReadonlyArray<string>) => path.join(root, ...at);
      const put = (...at: ReadonlyArray<string>) => {
        fs.mkdirSync(path.dirname(under(...at)), { recursive: true });
        fs.writeFileSync(under(...at), "one");
        return under(...at);
      };
      const sent: Array<string> = [];
      const host = makeHost(() => Effect.void, undefined, {
        sandboxed: true,
        askPortal,
        home: root,
        mounts: Effect.succeed([
          { point: "/", type: "tmpfs", source: "tmpfs" },
          { point: under("run", "flatpak", "doc"), type: "fuse.portal", source: "portal" },
          { point: under("Downloads"), type: "ext4", source: "/dev/sda2" },
        ]),
        desktopTrash: async (f) => {
          sent.push(f);
          fs.rmSync(f);
        },
      });
      const asked = (file: string) =>
        Effect.runPromise(Effect.all([host.trashLook()(file, 3), host.trash(file)]));
      const picked = put("run", "flatpak", "doc", "4c0ddb03", "Talks", "One.mp4");
      fs.mkdirSync(under("run", "user", "1000"), { recursive: true });
      fs.symlinkSync("../../flatpak/doc", under("run", "user", "1000", "doc"));
      for (const file of [
        picked,
        under("run", "user", "1000", "doc", "4c0ddb03", "Talks", "One.mp4"),
      ])
        expect(await asked(file)).toEqual(["no_trash", "no_trash"]);
      expect(fs.existsSync(picked)).toBe(true);
      const shared = put("Downloads", "One.mp4");
      expect(await asked(shared)).toEqual(["takes", "trashed"]);
      expect(sent).toEqual([shared]);
      // Gone from a folder that opens, and in one that doesn't, as while its
      // stick is away.
      const trashed = (file: string) => Effect.runPromise(host.trash(file));
      fs.rmSync(picked);
      expect(await trashed(picked)).toBe("trashed");
      expect(await trashed(under("run", "flatpak", "doc", "5d1eec14", "Talks", "Two.mp4"))).toBe(
        "no_trash",
      );
    },
  );

  // On Windows only a volume at a drive letter, not a network one,
  // has a Recycle Bin, and the bin's own settings are read from its volume.
  it.skipIf(process.platform !== "win32")(
    "sends a file to the Recycle Bin only from a volume at a drive letter, naming the volume, and never one whose path is too long for it or that it reads as another file's",
    async () => {
      const file = path.join(tmp(), "One.mp4");
      fs.writeFileSync(file, "one");
      const root = path.parse(file).root.toUpperCase();
      const sent: Array<[string, string | undefined]> = [];
      const host = (mounts: ReadonlyArray<Mount>) =>
        makeHost(() => Effect.void, undefined, {
          mounts: Effect.succeed(mounts),
          recycle: async (f, volume) => {
            sent.push([f, volume]);
            fs.rmSync(f);
            return "trashed";
          },
        });
      const volume = "\\\\?\\Volume{6f1d3a2c-0000-0000-0000-100000000000}\\";
      // At a folder: a drive mounted there has no Recycle Bin.
      const atFolder = [
        { point: root, type: "local", source: volume },
        { point: path.dirname(file), type: "local", source: volume },
      ];
      expect(await Effect.runPromise(host(atFolder).trash(file))).toBe("no_trash");
      // A mapped network drive.
      const network = [{ point: root, type: "smb", source: "\\\\nas\\films" }];
      expect(await Effect.runPromise(host(network).trash(file))).toBe("no_trash");
      const drive = host([{ point: root, type: "local", source: volume }]);
      const dir = path.dirname(file);
      const long = (length: number) => path.join(dir, "n".repeat(length - dir.length - 1));
      for (const f of [long(260), `${file}.`, `${file} `, path.join(dir, "Album.", "One.mp4")])
        expect(await Effect.runPromise(drive.trash(f))).toBe("no_trash");
      expect(sent).toEqual([]);
      fs.writeFileSync(long(259), "long");
      for (const f of [file, long(259)])
        expect(await Effect.runPromise(drive.trash(f))).toBe("trashed");
      expect(sent).toEqual(
        [file, long(259)].map((f) => [f, "{6f1d3a2c-0000-0000-0000-100000000000}"]),
      );
    },
  );

  // A person is asked to delete for good by this answer alone.
  it.skipIf(process.platform !== "win32")(
    "says why a drive's Recycle Bin won't take a file: no bin on the drive, one turned off or more than the bin holds, whatever its path, else a path too long or a name that ends in a dot; takes any other where the drive can't tell, asking each drive once",
    async () => {
      const root = path.parse(tmp()).root.toUpperCase();
      const file = path.join(root, "One.mp4");
      const answers = (type: string, limit: () => ReturnType<typeof binLimit>, of = file) => {
        let asked = 0;
        const look = makeHost(() => Effect.void, undefined, {
          mounts: Effect.succeed([{ point: root, type, source: "test-drive" }]),
          binLimit: () => {
            asked++;
            return limit();
          },
        }).trashLook();
        return Effect.runPromise(
          Effect.map(
            Effect.forEach([100, 101], (size) => look(of, size)),
            (takes) => ({ takes, asked }),
          ),
        );
      };
      expect(await answers("local", async () => 100)).toEqual({
        takes: ["takes", "too_large"],
        asked: 1,
      });
      const long = path.join(root, "a".repeat(130), "b".repeat(130));
      for (const of of [file, long])
        for (const why of ["no_trash", "trash_off"] as const)
          expect(await answers("local", async () => why, of)).toEqual({
            takes: [why, why],
            asked: 1,
          });
      for (const of of [file, long])
        expect(await answers("smb", async () => 100, of)).toEqual({
          takes: ["no_trash", "no_trash"],
          asked: 0,
        });
      const untold = () => Promise.reject(new Error("no answer"));
      for (const [why, of] of [
        ["long_path", long],
        ["odd_name", path.join(root, "Album.", "One.mp4")],
      ] as const)
        for (const [limit, larger] of [
          [async () => 100, "too_large"],
          [untold, why],
        ] as const)
          expect((await answers("local", limit, of)).takes).toEqual([why, larger]);
      expect((await answers("local", untold)).takes).toEqual(["takes", "takes"]);
    },
  );
});

describe("usage reports", () => {
  // A collector at `/collect` answering 503, so a setup report stays kept,
  // each hit's query queued; every other path, the tool's archive
  // included, is 404, so a setup starts and backs off.  It also serves a
  // tools host at `/tools/`, holding the files `published` names.
  const collector = Effect.acquireRelease(
    Effect.gen(function* () {
      const hits = yield* Queue.unbounded<Record<string, string>>();
      const seen: Array<Record<string, string>> = [];
      const published = new Map<string, Uint8Array>();
      const s = http.createServer((req, res) => {
        const url = new URL(req.url ?? "", "http://x");
        const file = published.get(url.pathname);
        if (file !== undefined) return void res.writeHead(200).end(file);
        if (url.pathname !== "/collect") return void res.writeHead(404).end();
        const hit = Object.fromEntries(url.searchParams);
        seen.push(hit);
        Queue.offerUnsafe(hits, hit);
        res.writeHead(503).end();
      });
      const port = yield* Effect.callback<number>((resume) => {
        s.listen(0, "127.0.0.1", () => resume(Effect.succeed((s.address() as AddressInfo).port)));
      });
      return { url: `http://127.0.0.1:${port}`, hits, seen, published, s };
    }),
    (c) => Effect.sync(() => c.s.closeAllConnections()),
  );

  // Hosts over one data folder, as the daemon builds one with
  // `--reports-url`, each with its own `usage_reports` setting and one tool
  // to set up, a step waiting for it.  With `published`, the collector's
  // files, the list names the collector's tools host, where `publishNewer`
  // puts a newer list.  `extensionStores`: what the first list names.
  const machine = (
    url: string,
    published?: Map<string, Uint8Array>,
    extensionStores: Manifest["extensionStores"] = [],
  ) =>
    Effect.gen(function* () {
      const dir = tmp();
      const db = yield* openFresh(dir);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const keys = generateKeys();
      const list = encodeList({
        format: 1,
        sequence: 1,
        expires: "2099-01-01T00:00:00Z",
        hosts: published === undefined ? [] : [`${url}/tools`],
        consentRegions: [],
        extensionStores,
        tools: {
          "yt-dlp": {
            versions: [
              {
                version: "1",
                platforms: {
                  "linux-x64": {
                    url: `${url}/yt-dlp.tar.br`,
                    sha256: "0".repeat(64),
                    size: 1,
                    files: { "yt-dlp": "yt-dlp" },
                  },
                },
              },
            ],
          },
        },
        refused: [],
        orders: {},
      });
      const keyQueue = yield* Queue.unbounded<string>();
      // How often the queue's watchers were told its record changed.
      const changes = { n: 0 };
      // Each time the usage reports setting's watchers were told what it
      // ships as may have changed.
      const reportsDefault = yield* Queue.unbounded<void>();
      // Each time the browser extension setting's were told its stores changed.
      const storesTold = yield* Queue.unbounded<void>();
      // `usageReports` is the user's answer, none when undefined; `regions`
      // is where the OS says the computer is, none known when left out.
      // `oldArroxy`: the import's question, open once `db` holds an upgrade
      // record that names a place.
      const host = (
        usageReports: ReportsAnswer | undefined,
        regions?: ReadonlyArray<string>,
        oldArroxy?: OldArroxyQuestion,
      ) =>
        makeHost(
          (k) => Queue.offer(keyQueue, k),
          {
            sql: db.sql,
            tools: {
              folder: path.join(dir, "tools"),
              builtIn: { list, signature: sign(list, keys.privateKey) },
              publicKey: keys.publicKey,
              platform: "linux-x64",
            },
            routeTo: () => Effect.succeed({ _tag: "direct" }),
            wanted: () => Effect.succeed(true),
            stamp: Effect.succeed(0),
            onChange: Effect.sync(() => void changes.n++),
            onReportsDefault: Queue.offer(reportsDefault, undefined),
            onExtensionStores: Queue.offer(storesTold, undefined),
          },
          {
            settings: usageReports === undefined ? {} : { usageReports },
            ...(oldArroxy === undefined ? {} : { oldArroxy }),
            reports: { url: `${url}/collect` },
            feedback: { url: `${url}/feedback` },
            ...(regions === undefined
              ? {}
              : {
                  region: () => Promise.resolve({ locale: "en", regions, timeZone: undefined }),
                }),
          },
        );
      // The setup's attempt ended.
      const attempted = Effect.gen(function* () {
        while ((yield* Queue.take(keyQueue)) !== toolKey("yt-dlp"));
      });
      const kept = Effect.map(
        db.sql<{ n: number }>`SELECT count(*) AS n FROM host_reports`,
        (r) => r[0]?.n,
      );
      // A newer list, which adds `places` to the ones where reports ask first.
      const newer = (places: ReadonlyArray<string>) => {
        const decoded = decodeList(list);
        if (decoded._tag !== "ok") throw new Error("the test's own list doesn't read");
        const newer = encodeList({
          ...decoded.list,
          sequence: 2,
          consentRegions: places,
          extensionStores: [],
        });
        return { list: newer, signature: sign(newer, keys.privateKey) };
      };
      // One an earlier run fetched and stored.
      const storeNewer = (places: ReadonlyArray<string>) => {
        const signed = newer(places);
        fs.mkdirSync(path.join(dir, "tools"), { recursive: true });
        fs.writeFileSync(
          path.join(dir, "tools", "manifest.signed.json"),
          JSON.stringify({
            list: Buffer.from(signed.list).toString("base64"),
            signature: Buffer.from(signed.signature).toString("base64"),
          }),
        );
      };
      // One the tools host publishes, for the core to fetch.
      const publishNewer = (places: ReadonlyArray<string>) => {
        const signed = newer(places);
        published?.set("/tools/manifest.json", signed.list);
        published?.set("/tools/manifest.json.sig", signed.signature);
      };
      return {
        host,
        attempted,
        kept,
        storeNewer,
        publishNewer,
        changes,
        reportsDefault,
        storesTold,
        db,
      };
    });

  // Where the law asks first, the queue's record carries one question
  // and nothing is sent until it is answered; where it only asks that the
  // user is told, one notice, with reports going out; elsewhere neither.
  it.effect(
    "asks where the place asks and sends nothing until the answer, which sends today's heartbeat at once",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        const { host, attempted, kept, changes } = yield* machine(srv.url);
        const asking = host(undefined, ["DE"]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* asking.start;
            expect(yield* asking.notices("none")).toMatchObject([
              {
                id: "usage_reports_unanswered",
                code: "usage_reports_unanswered",
                usageReports: "ask",
              },
            ]);
            yield* asking.ensureTool("yt-dlp", 0);
            yield* attempted;
            expect(yield* kept).toBe(0);
            expect(srv.seen).toEqual([]);
            // The answer, as the setting's value, takes the question off,
            // and tells the clients watching the record.
            const before = changes.n;
            yield* asking.useSettings({ usageReports: { allow: true, words: WORDS } });
            expect(changes.n).toBeGreaterThan(before);
            expect(yield* asking.notices("none")).toEqual([]);
            expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy", by: "answer" });
          }),
        );
      }).pipe(Effect.scoped),
  );

  // A yes given before reports said what was used covers the earlier
  // reports alone: the law wants a yes to what is added, a place that only
  // tells tells it once more, and a no is a no to both.
  it.effect(
    "a yes from before reports said what was used is asked for once more where the place asks, told where it tells, and the earlier reports go on meanwhile, without what was used where it asks",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        const older = { allow: true, words: 1 } as const;
        for (const [place, notice] of [
          ["DE", { code: "usage_reports_uses_unanswered", usageReports: "ask_uses" }],
          ["GB", { code: "usage_reports_on", usageReports: "notice" }],
          ["US", undefined],
        ] as const) {
          const { host, changes, db } = yield* machine(srv.url);
          const core = host(older, [place]);
          const noted = Effect.map(
            Effect.andThen(
              Effect.suspend(() => core.called({ method: "find", payload: {}, client: "cli" })),
              db.sql<{ mark: string }>`SELECT mark FROM host_uses WHERE mark = 'cli'`,
            ),
            (rows) => rows.length,
          );
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* core.start;
              expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy", by: "answer" });
              expect(yield* core.notices("none"), place).toMatchObject(
                notice === undefined ? [] : [notice],
              );
              // What was used waits for the new answer where the place asks.
              expect(yield* noted, place).toBe(place === "DE" ? 0 : 1);
              // The same yes again is the new answer, which ends it for every client.
              const before = changes.n;
              yield* core.useSettings({ usageReports: { allow: true, words: WORDS } });
              expect(changes.n).toBeGreaterThan(before);
              expect(yield* core.notices("none"), place).toEqual([]);
              expect(yield* noted, place).toBe(1);
            }),
          );
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "YouTube's codes are counted where the place asks first only from a yes to words that name them, and elsewhere unless the answer is no",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        for (const [place, answer, counted] of [
          ["DE", undefined, 0],
          ["DE", { allow: true, words: 5 }, 0],
          ["DE", { allow: true, words: WORDS }, 1],
          ["US", { allow: true, words: 5 }, 1],
          ["US", { allow: false, words: WORDS }, 0],
        ] as const) {
          const { host, db } = yield* machine(srv.url);
          const core = host(answer, [place]);
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* core.start;
              yield* core.answered({
                site: "youtube",
                ruled: true,
                downloader: "yt-dlp",
                version: "2026.12.12",
                identity: "anonymous",
                answer: "ok",
                siteProof: "sent",
              });
              expect(
                yield* db.sql`SELECT proof FROM host_proofs`,
                `${place}, ${JSON.stringify(answer)}`,
              ).toHaveLength(counted);
            }),
          );
        }
      }).pipe(Effect.scoped),
  );

  // The share who say yes is what these marks are for, so a yes to the words
  // before them lets out neither half where the place asks.
  it.effect(
    "what came of an ask is noted from the person's own window, never an agent's, and with the first start's end in a place that asks only from a yes to the words that name it",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        const did = (client: string) => ({
          method: "edit",
          payload: { batch: [{ ref: { _tag: "task", id: "t" }, patch: { want: "paused" } }] },
          answer: { results: [{ outcome: "changed" }] },
          client,
        });
        const before = { allow: true, words: 2 } as const;
        for (const [place, answer, asked] of [
          ["DE", before, []],
          ["DE", { allow: true, words: WORDS }, ["star_ask"]],
          ["US", before, ["star_ask"]],
          ["US", { allow: false, words: WORDS }, undefined],
        ] as const) {
          const { host, db } = yield* machine(srv.url);
          const core = host(answer, [place]);
          const noted = Effect.map(
            db.sql<{ mark: string }>`SELECT mark FROM host_uses
              WHERE mark = 'window' OR mark LIKE '%_ask%' OR mark LIKE 'first%' ORDER BY mark`,
            (rows) => rows.map((r) => r.mark),
          );
          const said = `${place}, ${JSON.stringify(answer)}`;
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* core.start;
              yield* core.firstStartDone;
              expect(yield* noted, said).toEqual(asked?.length === 1 ? ["first_start_done"] : []);
              yield* db.sql`DELETE FROM host_uses WHERE mark = 'first_start_done'`;
              yield* db.sql`UPDATE asks SET finished = 25, feedback_answered = 10`;
              yield* core.called(did("mcp"));
              expect(yield* noted, said).toEqual([]);
              yield* core.called(did("renderer"));
              expect(yield* noted, said).toEqual(asked === undefined ? [] : [...asked, "window"]);
              yield* core.dismiss(["star_ask:starred"], false, "person");
              expect(yield* noted, said).toEqual(
                asked === undefined ? [] : [...asked, ...asked.map((m) => `${m}_yes`), "window"],
              );
            }),
          );
        }
      }).pipe(Effect.scoped),
  );

  // What a person used is told to their own window alone (tips.ts): it is kept
  // whatever they said of reports, and a report never tells more for it.
  it.effect(
    "what was used is kept for the tips here also after a no to usage reports, and reports get their own marks alone",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        for (const [allow, marks] of [
          [false, []],
          [true, ["cli", "go_on", "note", "own_file", "translation", "used", "window"]],
        ] as const) {
          const { host, db } = yield* machine(srv.url);
          const core = host({ allow, words: WORDS }, ["US"]);
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* core.start;
              if (allow) yield* Queue.take(srv.hits);
              yield* core.called({
                method: "add",
                client: "cli",
                payload: {
                  inputs: ["1", "2"].map((n) => ({ _tag: "link", url: `https://a.example/${n}` })),
                },
                answer: { outcome: "changed" },
              });
              // A tip the window shows, or ends as its page comes up, is no use of the window.
              for (const patch of [{ tipShown: "file" }, { dismiss: ["tip:part"] }])
                yield* core.called({
                  method: "edit",
                  client: "renderer",
                  payload: { batch: [{ ref: { _tag: "queue" }, patch }] },
                  answer: { results: [{ outcome: "changed" }] },
                });
              // Of texts, that something went into a note, a file of their own was opened and a
              // translation was made, and nothing of which.
              yield* core.called({
                method: "edit",
                client: "renderer",
                payload: {
                  batch: [
                    { ref: { _tag: "result", id: "r" }, patch: { saveNote: { answer: "a" } } },
                    { ref: { _tag: "found_file" }, patch: { path: "/home/anna/Letter.mp4" } },
                  ],
                },
                answer: {
                  results: [
                    { outcome: "changed" },
                    { outcome: "created", created: { _tag: "found_file", id: "f" } },
                  ],
                },
              });
              // That they went on with something in the Library, as its window says, and not with what.
              yield* core.called({
                method: "edit",
                client: "renderer",
                payload: {
                  batch: [{ ref: { _tag: "device", id: "d" }, patch: { opened: "go_on" } }],
                },
                answer: { results: [{ outcome: "unchanged" }] },
              });
              yield* core.used("translation");
              expect(yield* core.tips!.used("person")).toEqual(["several_links"]);
              expect(
                (yield* db.sql<{ mark: string }>`SELECT mark FROM host_uses
                  WHERE mark != 'counted' ORDER BY mark`).map((r) => r.mark),
              ).toEqual(marks);
            }),
          );
        }
      }).pipe(Effect.scoped),
  );

  // One first-start question at a time, the import first: the import
  // carries old Arroxy's reports choice, so its answer may settle the
  // reports question, which waits (nothing sent) until the import is
  // answered, and arrives in the same record as that answer.
  it.effect("holds the reports question back while the import's question is open", () =>
    Effect.gen(function* () {
      const srv = yield* collector;
      const { host, db } = yield* machine(srv.url);
      yield* seedUpgrade(db.sql, { place: "/old", folders: [], days: {} }, 1);
      const nothing = { settings: 0, profiles: 0, signInSource: false };
      const asking = host(undefined, ["DE"], {
        preview: () => Effect.succeed({ groups: [], profiles: [], left: [] }),
        answer: () =>
          Effect.succeed(
            Effect.succeed({ report: { came: nothing, left: [] }, folders: [], brought: false }),
          ),
      });
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* asking.start;
          const codes = () => Effect.map(asking.notices("person"), (ns) => ns.map((n) => n.code));
          expect(yield* codes()).toEqual(["updated_asks"]);
          expect(yield* asking.answerImport({ groups: [], profiles: [] })).toBe("done");
          expect(yield* codes()).toEqual(["usage_reports_unanswered", "updated"]);
        }),
      );
    }).pipe(Effect.scoped),
  );

  // Bug: what the setting ships as was read anew, but its watchers were
  // told only of the core record's change, so Settings kept showing the
  // old default until something else moved the setting.
  it.effect(
    "a fetched list that makes the computer's place ask tells the usage reports setting, which now ships off",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        const { host, publishNewer, reportsDefault } = yield* machine(srv.url, srv.published);
        // Brazil asks first only once the newer list says so.
        publishNewer(["BR"]);
        const brazil = host(undefined, ["BR"]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* brazil.start;
            yield* Queue.take(reportsDefault);
            expect(brazil.reportsOnByDefault()).toBe(false);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "a fetched list that takes a store out while the core runs takes the browser extension's offer back in every open window",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        const { host, publishNewer, storesTold } = yield* machine(srv.url, srv.published, [
          "chrome",
        ]);
        publishNewer([]);
        const running = host(undefined, []);
        expect(running.extensionStores()).toEqual(["chrome"]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* running.start;
            yield* Queue.take(storesTold);
            expect(running.extensionStores()).toEqual([]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "where the place only tells the user, sends from the start with one notice, and anywhere else says nothing",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        for (const place of ["GB", "CH"]) {
          const uk = (yield* machine(srv.url)).host(undefined, [place]);
          yield* Effect.scoped(
            Effect.gen(function* () {
              yield* uk.start;
              expect(yield* uk.notices("none")).toMatchObject([
                { id: "usage_reports_on", code: "usage_reports_on", usageReports: "notice" },
              ]);
              expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy", by: "default" });
              // Turning it off, which is an answer, drops the notice.
              yield* uk.useSettings({ usageReports: { allow: false, words: WORDS } });
              expect(yield* uk.notices("none")).toEqual([]);
            }),
          );
        }
        const silent = yield* machine(srv.url);
        const us = silent.host(undefined, ["US"]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* us.start;
            expect(yield* us.notices("none")).toEqual([]);
            expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy", by: "default" });
          }),
        );
      }).pipe(Effect.scoped),
  );
});

// What's new shows once per version for every client, which the
// database remembers; a new install has seen its own.
describe("What's new", () => {
  // Host over a data folder's database, as the daemon makes it, running
  // `version`, and the changes it tells the queue's watchers of.
  const keys = generateKeys();
  const list = encodeList({
    format: 1,
    sequence: 1,
    expires: "2099-01-01T00:00:00Z",
    hosts: [],
    consentRegions: [],
    extensionStores: [],
    tools: {},
    refused: [],
    orders: {},
  });
  const hostOn = (
    dir: string,
    version: string,
    changes: { n: number },
    upgrade?: Upgrade,
    feedback?: HostOptions["feedback"],
    update?: UpdateCheck,
    notes?: HostOptions["notes"],
  ) =>
    Effect.gen(function* () {
      const db = yield* openDatabase(
        dir,
        1,
        () => Effect.void,
        upgrade === undefined ? {} : { onCreate: (sql) => seedUpgrade(sql, upgrade, 1) },
      );
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      return makeHost(
        () => Effect.void,
        {
          sql: db.sql,
          tools: {
            folder: path.join(dir, "tools"),
            builtIn: { list, signature: sign(list, keys.privateKey) },
            publicKey: keys.publicKey,
            platform: "linux-x64",
          },
          routeTo: () => Effect.succeed({ _tag: "direct" }),
          wanted: () => Effect.succeed(false),
          stamp: Effect.succeed(0),
          onChange: Effect.sync(() => void changes.n++),
          ...(update === undefined ? {} : { update }),
        },
        {
          version,
          ...(feedback === undefined ? {} : { feedback }),
          ...(notes === undefined ? {} : { notes }),
        },
      );
    });

  // The asks are Host's wiring of Asks (ARCHITECTURE.md, What Arroxy asks by
  // itself): a core with no feedback address asks nothing; with one, a sent
  // report answers the ask, and a dismiss answers it beside What's new.
  it.effect(
    "asks for feedback at the 10th finished download only with a feedback address, a sent report or a dismiss answers it",
    () =>
      Effect.gen(function* () {
        const server = yield* Effect.acquireRelease(
          Effect.callback<{ server: http.Server; url: string }>((resume) => {
            const s = http.createServer((_req, res) => res.writeHead(201).end());
            s.listen(0, "127.0.0.1", () =>
              resume(
                Effect.succeed({
                  server: s,
                  url: `http://127.0.0.1:${(s.address() as AddressInfo).port}/feedback`,
                }),
              ),
            );
          }),
          ({ server: s }) =>
            Effect.sync(() => {
              s.closeAllConnections();
              s.close();
            }),
        );
        const changes = { n: 0 };
        const tenth = (h: { readonly itemDone: () => Effect.Effect<void> }) =>
          Effect.forEach(
            Array.from({ length: 10 }, () => h.itemDone()),
            (e) => e,
            { discard: true },
          );
        const askIds = (h: {
          notices: (a: "person") => Effect.Effect<ReadonlyArray<{ id: string }>>;
        }) => Effect.map(h.notices("person"), (ns) => ns.map((n) => n.id));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* hostOn(tmp(), "1.0.0", changes);
            yield* h.start;
            yield* tenth(h);
            expect(yield* askIds(h)).toEqual([]);
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* hostOn(tmp(), "1.0.0", changes, undefined, { url: server.url });
            yield* h.start;
            yield* tenth(h);
            expect(yield* askIds(h)).toEqual(["feedback_ask:10"]);
            const sent = yield* h.feedback!.send(
              {
                message: "Works",
                app: "1.0.0",
                platform: { os: "linux", release: "6", arch: "x64" },
                language: "en-US",
              },
              [],
              undefined,
              "person",
            );
            expect(sent._tag).toBe("sent");
            expect(yield* askIds(h)).toEqual([]);
          }),
        );
        // A database 1.0.0 started on, then 1.1.0's start: the ask and
        // What's new both stand, and one dismiss answers both.
        const dir = tmp();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* hostOn(dir, "1.0.0", changes, undefined, { url: server.url });
            yield* h.start;
          }),
        );
        yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* hostOn(dir, "1.1.0", changes, undefined, { url: server.url });
            yield* h.start;
            yield* tenth(h);
            expect(yield* askIds(h)).toEqual(
              expect.arrayContaining(["feedback_ask:10", "updated:1.1.0"]),
            );
            expect(yield* h.dismiss(["feedback_ask:10", "updated:1.1.0"])).toBe(true);
            expect(yield* askIds(h)).toEqual([]);
          }),
        );
      }),
  );

  it.effect(
    "carries the notes of every release since the version told while What's new stands, and only the running version's after a dismiss or on a new install",
    () =>
      Effect.gen(function* () {
        const changes = { n: 0 };
        const release = (version: string) => ({
          version,
          intro: [`Welcome to ${version}.`],
          sections: [{ kind: "fix" as const, entries: [{ text: `Mended in ${version}.` }] }],
        });
        const notes = ["1.3.0", "1.2.0", "1.1.0", "1.0.0"].map(release);
        const start = <A>(
          dir: string,
          version: string,
          f: (h: Effect.Success<ReturnType<typeof hostOn>>) => Effect.Effect<A>,
        ) =>
          Effect.scoped(
            Effect.flatMap(
              hostOn(dir, version, changes, undefined, undefined, undefined, plainNotes(notes)),
              (h) => Effect.andThen(h.start, f(h)),
            ),
          );
        const shown = (h: Effect.Success<ReturnType<typeof hostOn>>) =>
          Effect.map(h.notes(), (n) => n.releases.map((r) => r.version));
        // A new install has missed nothing.
        expect(yield* start(tmp(), "1.2.0", shown)).toEqual(["1.2.0"]);
        // A database 1.0.0 started on: 1.2.0's start shows what it missed, until a dismiss.
        const dir = tmp();
        yield* start(dir, "1.0.0", () => Effect.void);
        yield* start(dir, "1.2.0", (h) =>
          Effect.gen(function* () {
            expect((yield* h.notes()).releases).toEqual([release("1.2.0"), release("1.1.0")]);
            yield* h.dismiss(["updated:1.2.0"]);
            expect(yield* shown(h)).toEqual(["1.2.0"]);
          }),
        );
        expect(yield* start(dir, "1.2.0", shown)).toEqual(["1.2.0"]);
      }),
  );

  it.effect(
    "tells a person from old Arroxy what is new since it in one list under the running version, every release's highlights newest first, less those old Arroxy had, then the running version's own fixes and notes, past the end of first start and the next update, until a dismiss leaves the running version's alone",
    () =>
      Effect.gen(function* () {
        const changes = { n: 0 };
        const news = (text: string) => ({ lead: "New.", text });
        const release = (version: string, highlights: ReadonlyArray<string>) => ({
          version,
          intro: [`Welcome to ${version}.`],
          sections: [
            { kind: "highlight" as const, entries: highlights.map(news) },
            { kind: "fix" as const, entries: [{ text: `Mended in ${version}.` }] },
            { kind: "note" as const, entries: [{ text: `Know this of ${version}.` }] },
          ],
        });
        const plain = plainNotes([
          release("1.3.0", ["Later."]),
          release("1.2.0", ["Zoom.", "Themes."]),
          release("1.1.0", ["Had before.", "Shows."]),
          release("1.0.0", ["Pictures."]),
        ]);
        const notes = {
          ...plain,
          structure: plain.structure.map((r) => ({
            ...r,
            notes: r.notes.map((n) =>
              r.version === "1.1.0" && n.slug === "highlight-0"
                ? { ...n, oldArroxyHad: true as const }
                : n,
            ),
          })),
        };
        const dir = tmp();
        const start = <A>(
          version: string,
          f: (h: Effect.Success<ReturnType<typeof hostOn>>) => Effect.Effect<A>,
        ) =>
          Effect.scoped(
            Effect.flatMap(
              hostOn(
                dir,
                version,
                changes,
                { days: { first: "2026-01-01", last: "2026-01-02" }, folders: [] },
                undefined,
                undefined,
                notes,
              ),
              (h) => Effect.andThen(h.start, f(h)),
            ),
          );
        yield* start("1.1.0", (h) =>
          Effect.gen(function* () {
            const list = [release("1.1.0", ["Shows.", "Pictures."])];
            expect((yield* h.notes()).releases).toEqual(list);
            yield* h.firstStartDone;
            expect((yield* h.notes()).releases).toEqual(list);
          }),
        );
        yield* start("1.2.0", (h) =>
          Effect.gen(function* () {
            expect((yield* h.notes()).releases).toEqual([
              release("1.2.0", ["Zoom.", "Themes.", "Shows.", "Pictures."]),
            ]);
            yield* h.dismiss(["updated:1.2.0"]);
            expect((yield* h.notes()).releases).toEqual([release("1.2.0", ["Zoom.", "Themes."])]);
          }),
        );
      }),
  );

  // An update the install's feed offers is a notice on the core's record
  // for every client until one dismisses it; the dismissal holds for that
  // version across starts, and a newer version is offered again.
  it.effect(
    "offers the update as a notice every client sees until one dismisses it, for that version alone",
    () =>
      Effect.gen(function* () {
        const changes = { n: 0 };
        const dir = tmp();
        let offered = "2.0.0";
        const update = {
          current: () => ({ version: offered, how: { code: "from_app" } }),
          watch: () => Effect.void,
          routeChanged: Effect.void,
        } as unknown as UpdateCheck;
        const start = <A>(f: (h: Effect.Success<ReturnType<typeof hostOn>>) => Effect.Effect<A>) =>
          Effect.scoped(
            Effect.flatMap(hostOn(dir, "1.1.0", changes, undefined, undefined, update), (h) =>
              Effect.andThen(h.start, f(h)),
            ),
          );
        const told = {
          id: "update_available:2.0.0",
          code: "update_available",
          params: { version: "2.0.0", current: "1.1.0" },
          offersUpdate: true,
          dismiss: true,
        };
        yield* start((h) =>
          Effect.gen(function* () {
            expect(yield* h.notices("none")).toMatchObject([told]);
            // Another version's id, or a dry run, leaves it standing.
            expect(yield* h.dismiss(["update_available:1.9.0"])).toBe(false);
            expect(yield* h.dismiss([told.id], true)).toBe(true);
            expect(yield* h.notices("none")).toMatchObject([told]);
            expect(changes.n).toBe(0);
            expect(yield* h.dismiss([told.id])).toBe(true);
            expect(yield* h.notices("none")).toEqual([]);
            expect(changes.n).toBe(1);
          }),
        );
        // The next start still tells nothing of 2.0.0; a newer version is offered anew.
        expect(yield* start((h) => h.notices("none"))).toEqual([]);
        offered = "2.1.0";
        expect(yield* start((h) => h.notices("none"))).toMatchObject([
          { id: "update_available:2.1.0", params: { version: "2.1.0", current: "1.1.0" } },
        ]);
      }),
  );

  // The upgrade from old Arroxy rides on the first version's What's
  // new; diagnostics keeps what came over as codes and counts.
  it.effect(
    "after an upgrade, What's new carries what came over and Choose sites until dismissed and never on a later version, and diagnostics keeps its codes and counts",
    () =>
      Effect.gen(function* () {
        const changes = { n: 0 };
        const report = {
          came: { settings: 3, profiles: 1, signInSource: true, folder: "/home/ann/Films" },
          left: [
            { code: "profile_subfolder", profile: "Lectures" },
            {
              code: "inside_old_folder",
              setting: "cookies_file",
              path: "/home/ann/.config/arroxy/c.txt",
            },
          ],
          // Host passes on whatever the import reported, whole.
          failed: "timed_out",
        } as const;
        const upgrade = { days: {}, report, browser: "firefox", folders: ["/home/ann/Films"] };
        const imported = {
          settings: 3,
          profiles: 1,
          signInSource: true,
          folder: true,
          left: ["profile_subfolder", "inside_old_folder"],
          failed: "timed_out",
        };
        const dir = tmp();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* hostOn(dir, "1.1.0", changes, upgrade);
            yield* h.start;
            expect(yield* h.notices("none")).toMatchObject([
              {
                id: "updated:1.1.0",
                params: { version: "1.1.0", imported: report },
                releaseNotes: true,
                dismiss: true,
                // By its id; every client words it as its maker writes it.
                chooseSites: { browser: "firefox" },
              },
            ]);
            expect((yield* h.diagnostics).imported).toEqual(imported);
            expect(yield* h.dismiss(["updated:1.1.0"])).toBe(true);
            expect((yield* h.diagnostics).imported).toEqual(imported);
          }),
        );
        // A later version's What's new tells only its own.
        yield* Effect.scoped(
          Effect.gen(function* () {
            const h = yield* hostOn(dir, "1.2.0", changes);
            yield* h.start;
            const [told] = yield* h.notices("none");
            expect(told?.params).toEqual({ version: "1.2.0" });
            expect(told?.chooseSites).toBeUndefined();
            expect((yield* h.diagnostics).imported).toEqual(imported);
          }),
        );
      }),
  );
});

describe("a user's own tools", () => {
  const exe = process.platform === "win32" ? ".exe" : "";
  const runnable = (file: string, text: string) => {
    fs.writeFileSync(file, text);
    fs.chmodSync(file, 0o755);
  };

  it.effect(
    "looks at each own tool as the core starts, runs one from a folder the user can't write, and lifts a missing one's notice once its file is back",
    () =>
      Effect.gen(function* () {
        // As a package manager's, such as /usr/bin's.
        const system = tmp();
        const ytdlp = path.join(system, `yt-dlp${exe}`);
        runnable(ytdlp, "yt-dlp");
        fs.chmodSync(system, 0o555);
        const mine = tmp();
        const ffmpeg = path.join(mine, `ffmpeg${exe}`);
        const host = makeHost(() => Effect.void, undefined, {
          settings: {
            ownTools: { "yt-dlp": ytdlp, ffmpeg },
            ownToolsSince: { "yt-dlp": 5_000_000, ffmpeg: 6_000_000 },
          },
        });
        try {
          yield* Effect.scoped(host.start);
          expect(yield* host.notices("none")).toMatchObject([
            { code: "own_tool", params: { tool: "yt-dlp" }, tool: "yt-dlp", at: 5_000_000 },
            { code: "own_tool_missing", params: { tool: "ffmpeg" }, tool: "ffmpeg", at: 6_000_000 },
          ]);
          expect(yield* host.ensureTool("yt-dlp", 0)).toMatchObject({ _tag: "ready" });
          runnable(ffmpeg, "ffmpeg");
          runnable(path.join(mine, `ffprobe${exe}`), "ffprobe");
          expect(yield* host.ensureTool("ffmpeg", 0)).toMatchObject({ _tag: "ready" });
          expect((yield* host.notices("none")).map((n) => n.code)).toEqual([
            "own_tool",
            "own_tool",
          ]);
        } finally {
          fs.chmodSync(system, 0o755);
        }
      }),
  );

  it.effect("takes a tool's own file only where it runs: FFmpeg with its ffprobe beside it", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void);
      const dir = tmp();
      const ffmpeg = path.join(dir, `ffmpeg${exe}`);
      expect(yield* host.ownToolProblem("ffmpeg", ffmpeg)).toBe("missing");
      expect(yield* host.ownToolProblem("ffmpeg", dir)).toBe("not_a_file");
      expect(yield* host.ownToolProblem("ffmpeg", `ffmpeg${exe}`)).toBe("relative");
      runnable(ffmpeg, "ffmpeg");
      expect(yield* host.ownToolProblem("ffmpeg", ffmpeg)).toBe("no_ffprobe");
      const ffprobe = path.join(dir, `ffprobe${exe}`);
      runnable(ffprobe, "ffprobe");
      expect(yield* host.ownToolProblem("ffmpeg", ffmpeg)).toBeUndefined();
      yield* host.useSettings({ ownTools: { ffmpeg } });
      expect(yield* host.ensureTool("ffmpeg", 0)).toMatchObject({
        _tag: "ready",
        ref: { files: { ffmpeg, ffprobe } },
      });
      // Windows runs any file; elsewhere one without its run bit can't.
      if (process.platform !== "win32") {
        fs.chmodSync(ffprobe, 0o644);
        expect(yield* host.ownToolProblem("ffmpeg", ffmpeg)).toBe("no_ffprobe");
        fs.chmodSync(ffmpeg, 0o644);
        expect(yield* host.ownToolProblem("ffmpeg", ffmpeg)).toBe("not_executable");
      }
    }),
  );
});

it.effect(
  "no download goes to a folder the computer starts things from by itself, inside one or through a link to one, and nothing is made there; the folders around it and others of a like name take downloads",
  () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void);
      const home = path.join(tmp(), "home");
      const agents = path.join(home, "Library", "LaunchAgents");
      fs.mkdirSync(agents, { recursive: true });
      const link = path.join(home, "Films");
      fs.symlinkSync(agents, link, "junction");
      const under = (p: string) => path.join(home, ...p.split("/"));
      // Windows' short name of it (`LAUNCH~1`).
      const short = () =>
        spawnSync("cmd.exe", ["/d", "/c", `for %I in ("${agents}") do @echo %~sI`], {
          encoding: "utf8",
          windowsVerbatimArguments: true,
        }).stdout.trim();
      if (process.platform === "win32") expect(short()).not.toBe(agents);
      for (const folder of [
        agents,
        ...(process.platform === "win32" ? [short()] : []),
        under("library/launchagents/Films"),
        link,
        path.join(link, "Films"),
        under(".config/autostart"),
        under(".config/systemd/user"),
        under(".bashrc.d"),
        under("AppData/Roaming/Microsoft/Windows/Start Menu/Programs/Startup"),
        under("Documents/WindowsPowerShell"),
        // Where a program runs what lies there as it opens
        under(".config/mpv/scripts"),
        under("AppData/Roaming/vlc/lua/extensions"),
        under("AppData/Roaming/Microsoft/Excel/XLSTART"),
        under(".local/lib/python3.14/site-packages"),
        ...(process.platform === "win32" ? [] : ["/etc/cron.d"]),
      ]) {
        const refused = { _tag: "failed", path: folder, state: "starts_things" };
        expect(yield* host.folderState(folder, 0), folder).toMatchObject(refused);
        expect(yield* host.ensureFolder(folder, 0), folder).toMatchObject(refused);
      }
      expect(fs.readdirSync(agents)).toEqual([]);
      expect(fs.existsSync(under(".config"))).toBe(false);
      for (const folder of [
        "Library",
        ".config",
        "Documents",
        "Startup",
        "LaunchAgents",
        "etc",
        "mpv",
        "scripts",
        "Videos/vlc",
        "nvim",
      ])
        expect(yield* host.ensureFolder(under(folder), 0), folder).toMatchObject({ _tag: "ready" });
    }),
);

it.effect(
  "a folder of Arroxy's own, or one inside it, takes no download, by a link to it too, and is left as it was; the folder that holds it does, and so does one the user made in an unpacked app's folder",
  () =>
    Effect.gen(function* () {
      const dir = tmp();
      const own = path.join(dir, "Arroxy Core");
      fs.mkdirSync(path.join(own, "tools"), { recursive: true });
      fs.symlinkSync(own, path.join(dir, "link"), "junction");
      const app = path.join(dir, "Arroxy-linux-x64");
      fs.mkdirSync(app);
      const host = makeHost(() => Effect.void, undefined, {
        own: [{ at: own }, { at: app, alone: true }],
      });
      for (const folder of [
        own,
        path.join(own, "tools", "ffmpeg"),
        path.join(dir, "link", "tools"),
        app,
        // One the disk opens as the same folder.
        ...(process.platform === "linux" ? [] : [path.join(dir, "ARROXY CORE")]),
      ]) {
        const refused = { _tag: "failed", path: folder, state: "arroxys_own" };
        expect(yield* host.folderState(folder, 0), folder).toMatchObject(refused);
        expect(yield* host.ensureFolder(folder, 0), folder).toMatchObject(refused);
      }
      expect(fs.readdirSync(path.join(own, "tools"))).toEqual([]);
      for (const folder of [dir, path.join(dir, "Arroxy Core 2"), path.join(app, "My videos")])
        expect(yield* host.ensureFolder(folder, 0), folder).toMatchObject({ _tag: "ready" });
    }),
);

// What an AI agent may name without asking, on Windows (front.ts, `serversAsked`).
it.effect(
  "the server a drive letter is mapped to counts as one the person uses, and no drive of this computer does",
  () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void, undefined, {
        mounts: Effect.succeed([
          { point: "C:\\", type: "local", source: "\\\\?\\Volume{c}\\" },
          { point: "Z:\\", type: "smb", source: "\\\\NAS\\media" },
        ]),
      });
      expect(serversOf(yield* host.sharesUsed)).toEqual(new Set(["nas"]));
    }),
);

// An app unpacked right into Downloads, as a tar.gz's or a zip's may be, and
// a server's data folder that holds its downloads.
it("the app's folder is not Arroxy's own where a folder downloads usually go to lies in it, and of a data folder someone named only its tools are", () => {
  const at = (...p: ReadonlyArray<string>) => path.join(path.resolve("/home/ann"), ...p);
  const own = (o: {
    readonly app?: { readonly at: string; readonly code?: string };
    readonly usersData?: boolean;
  }) =>
    ownFolders({
      data: at("data"),
      usersData: o.usersData ?? true,
      tools: at("data", "tools"),
      app: o.app,
      usual: [at("Downloads"), at("Videos")],
    });
  const data = { at: at("data") };
  const unpacked = (dir: string) => {
    const file = path.join(dir, "arroxy");
    return appFolder({ kind: "tarball", file }, process.platform, `${file}.bin`)!;
  };
  expect(own({ app: { at: at("Arroxy.app") } })).toEqual([data, { at: at("Arroxy.app") }]);
  expect(own({ app: unpacked(at("Downloads", "arroxy")) })).toEqual([
    data,
    { at: at("Downloads", "arroxy", "resources") },
    { at: at("Downloads", "arroxy"), alone: true },
  ]);
  expect(own({ app: unpacked(at("Downloads")) })).toEqual([
    data,
    { at: at("Downloads", "resources") },
  ]);
  expect(own({ app: { at: at() } })).toEqual([data]);
  expect(own({ usersData: false })).toEqual([{ at: at("data", "tools") }]);
});

describe("mount looks", () => {
  // One turn of the event loop, so every answer already given lands.
  const turn = Effect.promise(() => new Promise<void>((go) => setImmediate(go)));

  // A watch of a folder, run by hand: `event` as the OS tells of a change
  // there, `fail` as the watch breaks; `throws` when it can't start.
  const watcher = (throws = false) => {
    const w: { event?: () => void; fail?: () => void; closed: boolean } = { closed: false };
    const watch: WatchDir = (_dir, changed, failed) => {
      if (throws) throw new Error("ENOENT");
      w.event = () => changed("Disk");
      w.fail = () => {
        failed?.();
        changed(null);
      };
      return { close: () => void (w.closed = true) };
    };
    return { w, watch };
  };

  it.effect(
    "a folder's look moves at each event there, can't tell for 10 s after one or once its watch fails, and tells who listens",
    () =>
      Effect.gen(function* () {
        const timers = manualTimers();
        onTestFinished(timers.restore);
        const { w, watch } = watcher();
        const look = folderLook("/Volumes", watch);
        let heard = 0;
        look.onChange!(() => heard++);
        const first = yield* look.stamp;
        expect(first).toBeDefined();
        // A drive's folder appears; the drive mounts on it a moment later.
        w.event!();
        expect(heard).toBe(1);
        expect(yield* look.stamp).toBeUndefined();
        expect(timers.waits).toEqual([10_000]);
        timers.fireAll();
        const second = yield* look.stamp;
        expect(second).toBeDefined();
        expect(second).not.toBe(first);
        // The watch breaks: it is closed, and every look reads from then on.
        w.fail!();
        timers.fireAll();
        expect(w.closed).toBe(true);
        expect(heard).toBe(2);
        expect(yield* look.stamp).toBeUndefined();
        // A folder that can't be watched can't tell either.
        expect(yield* folderLook("/Volumes", watcher(true).watch).stamp).toBeUndefined();
      }),
  );

  // ARCHITECTURE.md, Library, "A folder watch is a hint, never the truth".
  it.effect(
    "a folder watch watches on macOS only, never a folder on a share or one whose look fails, and nothing when the mount table can't be read",
    () =>
      Effect.gen(function* () {
        const opened: Array<string> = [];
        const tree: WatchTree = (dir) => {
          opened.push(dir);
          return { close: () => {} };
        };
        const table: ReadonlyArray<Mount> = [
          { point: "/", type: "apfs", source: "/dev/disk1" },
          { point: "/Volumes/nas", type: "smbfs", source: "//me@nas/media" },
        ];
        const looked: Array<string> = [];
        const files = {
          access: (f: string) =>
            Effect.suspend(() => {
              looked.push(f);
              return f.includes("stuck")
                ? Effect.fail(new Offline({ path: f }))
                : Effect.succeed(!f.includes("gone"));
            }),
        };
        const folders = [
          "/Users/me/Movies",
          "/Volumes/nas/Movies",
          "/Users/me/gone",
          "/Users/me/stuck",
        ];
        const on = (
          platform: NodeJS.Platform,
          mounts: Effect.Effect<ReadonlyArray<Mount>, unknown> = Effect.succeed(table),
        ) => watchFolders(platform, folders, mounts, files, () => {}, tree);
        expect((yield* on("darwin")).watched).toEqual(["/Users/me/Movies"]);
        expect(opened).toEqual(["/Users/me/Movies"]);
        // A share's folder is never looked at, which could wake it.
        expect(looked).not.toContain("/Volumes/nas/Movies");
        opened.length = 0;
        for (const platform of ["win32", "linux"] as const)
          expect((yield* on(platform)).watched).toEqual([]);
        expect((yield* on("darwin", Effect.fail(new Error("mount failed")))).watched).toEqual([]);
        expect(opened).toEqual([]);
      }),
  );

  it("a folder watch tells the paths that changed gathered for 1 s, and the whole folder when the OS names no file, names the folder itself, or the watch fails, which then tells nothing more; closed, it tells what it gathered", () => {
    const timers = manualTimers();
    onTestFinished(timers.restore);
    const trees = new Map<
      string,
      { name: (n: string | null) => void; fail: () => void; closed: boolean }
    >();
    const tree: WatchTree = (dir, changed, failed) => {
      if (dir.endsWith("gone")) throw new Error("ENOENT");
      const t = { name: changed, fail: failed, closed: false };
      trees.set(dir, t);
      return { close: () => void (t.closed = true) };
    };
    const told: Array<ReadonlyArray<string>> = [];
    const w = folderWatch("darwin", ["/m/a", "/m/b", "/m/gone"], (p) => told.push(p), tree);
    expect(w.watched).toEqual(["/m/a", "/m/b"]);
    const [a, b] = [trees.get("/m/a")!, trees.get("/m/b")!];
    a.name("Show/One.mp4");
    a.name("Show/One.mp4");
    b.name("Two.mp4");
    expect(told).toEqual([]);
    expect(timers.waits).toEqual([1000]);
    timers.fireAll();
    expect(told).toEqual([["/m/a/Show/One.mp4", "/m/b/Two.mp4"]]);
    b.name(null);
    timers.fireAll();
    expect(told[1]).toEqual(["/m/b"]);
    // macOS's event for the folder itself trashed: its own name.
    b.name("b");
    timers.fireAll();
    expect(told[2]).toEqual(["/m/b"]);
    a.fail();
    a.name("Show/Two.mp4");
    expect(a.closed).toBe(true);
    timers.fireAll();
    expect(told[3]).toEqual(["/m/a"]);
    b.name("Three.mp4");
    w.close();
    expect(b.closed).toBe(true);
    expect(told[4]).toEqual(["/m/b/Three.mp4"]);
    b.name("Four.mp4");
    timers.fireAll();
    expect(told).toHaveLength(5);
  });

  it.effect(
    "lists the drive letters that answer, past mapped drives, counting one that gives no answer in 5 s as there and never asking it again until it answers",
    () =>
      Effect.gen(function* () {
        const timers = manualTimers();
        onTestFinished(timers.restore);
        const there = new Set(["C", "D"]);
        const asked: Array<string> = [];
        const stuck = Promise.withResolvers<boolean>();
        const look = lettersLook(
          () => new Set(["Z"]),
          (root) => {
            asked.push(root[0]!);
            if (root === "E:\\") return stuck.promise;
            return Promise.resolve(there.has(root[0]!));
          },
        );
        const first = yield* Effect.forkChild(look.stamp);
        yield* turn;
        // E: gives no answer for 5 s: it counts as there.
        expect(new Set(timers.waits)).toEqual(new Set([5000]));
        timers.fireAll();
        expect(yield* Fiber.join(first)).toBe("CDE");
        expect(asked).not.toContain("Z");
        // A drive at F: changes what the look tells; E:, still stuck, isn't asked.
        asked.length = 0;
        there.add("F");
        expect(yield* look.stamp).toBe("CDEF");
        expect(asked).not.toContain("E");
        // E: answers at last: it is asked again from then on.
        stuck.resolve(true);
        yield* turn;
        asked.length = 0;
        expect(yield* look.stamp).toBe("CDEF");
        expect(asked).toContain("E");
      }),
  );
});
