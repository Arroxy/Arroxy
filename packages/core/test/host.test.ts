import { execFileSync } from "node:child_process";
import { Path, placeNames } from "@arroxy/contract/base";
import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { onTestFinished } from "vitest";
import { Deferred, Effect, Fiber, Queue, Schema } from "effect";
import { TestClock } from "effect/testing";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { decodeList, encodeList } from "@arroxy/manifest/manifest";
import { generateKeys, sign } from "@arroxy/manifest/sign";
import { openDatabase } from "../src/db.ts";
import { fileOps, makeFiles, Offline, type WatchDir } from "../src/files.ts";
import { manualTimers } from "./timers.ts";
import {
  folderLook,
  homesOf,
  registryLines,
  lettersLook,
  type Lease,
  makeHost,
  type Mount,
  pacer,
  pathOps,
  parseMountInfo,
  parseMountOutput,
  parseMountvol,
  parseNetUse,
  slotKey,
  trashFile,
  markDownloaded,
  mountAt,
  mountsKey,
  followedFrom,
  vacated,
  placesIn,
  placesOffered,
  shareOf,
  redact,
  seedUpgrade,
  type HostOptions,
  type OldArroxyQuestion,
  type FolderState,
  type Upgrade,
} from "../src/host.ts";
import type { Hold } from "../src/model.ts";
import { plainNotes } from "../src/release-notes.ts";
import { toolKey } from "../src/tools.ts";
import type { UpdateCheck } from "../src/update.ts";
import { tempFolder } from "@arroxy/dev/temp";

const isLease = (l: Lease | Hold): l is Lease => "release" in l;

const recorder = () => {
  const keys: Array<string> = [];
  return { keys, onKey: (k: string) => Effect.sync(() => void keys.push(k)) };
};

describe("slots", () => {
  it.effect(
    "holds for a slot once a resource's slots are taken, and a release emits its slot key",
    () =>
      Effect.gen(function* () {
        const { keys, onKey } = recorder();
        const host = makeHost(onKey);
        const leases = yield* Effect.forEach([1, 2, 3], () => host.lease("network", 0));
        expect(leases.every(isLease)).toBe(true);
        expect(yield* host.lease("network", 5)).toMatchObject({
          code: "slot",
          since: 5,
          keys: [slotKey("network")],
        });
        const first = leases[0] as Lease;
        yield* first.release;
        yield* first.release;
        expect(keys).toEqual([slotKey("network")]);
        expect(isLease(yield* host.lease("network", 6))).toBe(true);
      }),
  );

  it.effect("gives probes two slots of their own, apart from downloads'", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void);
      yield* Effect.forEach([1, 2, 3], () => host.lease("network", 0));
      expect(isLease(yield* host.lease("probe", 0))).toBe(true);
      expect(isLease(yield* host.lease("probe", 0))).toBe(true);
      expect(yield* host.lease("probe", 0)).toMatchObject({
        code: "slot",
        params: { resource: "probe" },
        keys: [slotKey("probe")],
      });
    }),
  );

  it.effect("lets start now run past the network's and the probe's slots, never the CPU's", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void);
      yield* Effect.forEach([1, 2, 3], () => host.lease("network", 0));
      expect(yield* host.lease("network", 0)).toMatchObject({ code: "slot", startNow: true });
      const past = yield* Effect.forEach([1, 2, 3], () => host.lease("network", 0, 3));
      expect(past.every(isLease)).toBe(true);
      expect(yield* host.lease("network", 0, 3)).toMatchObject({ code: "slot" });
      yield* Effect.forEach([1, 2], () => host.lease("probe", 0));
      expect(yield* host.lease("probe", 0)).toMatchObject({ code: "slot", startNow: true });
      expect(isLease(yield* host.lease("probe", 0, 3))).toBe(true);
      yield* Effect.forEach([1, 2], () => host.lease("cpu", 0));
      expect(yield* host.lease("cpu", 0, 3)).toMatchObject({ code: "slot", startNow: false });
    }),
  );

  it.effect("reads each resource's slots from the settings, at least one, unset automatic", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void, undefined, {
        settings: { slots: { network: 1, probe: 0 } },
      });
      expect(isLease(yield* host.lease("network", 0))).toBe(true);
      expect(yield* host.lease("network", 0)).toMatchObject({ code: "slot" });
      expect(isLease(yield* host.lease("probe", 0))).toBe(true);
      expect(yield* host.lease("probe", 0)).toMatchObject({ code: "slot" });
      // Unset: the CPU takes what the machine can, two.
      expect(isLease(yield* host.lease("cpu", 0))).toBe(true);
      expect(isLease(yield* host.lease("cpu", 0))).toBe(true);
      expect(yield* host.lease("cpu", 0)).toMatchObject({ code: "slot" });
    }),
  );

  it.effect("wakes the steps held on a resource when its slots rise, and only then", () =>
    Effect.gen(function* () {
      const { keys, onKey } = recorder();
      const host = makeHost(onKey, undefined, { settings: { slots: { network: 1 } } });
      yield* host.lease("network", 0);
      expect(yield* host.lease("network", 0)).toMatchObject({ code: "slot" });
      yield* host.useSettings({ slots: { network: 2, cpu: 1 } });
      expect(keys).toEqual([slotKey("network")]);
      expect(isLease(yield* host.lease("network", 0))).toBe(true);
      // Unset again is automatic: three downloads and two conversions.
      keys.length = 0;
      yield* host.useSettings({});
      expect(keys).toEqual([slotKey("network"), slotKey("cpu")]);
    }),
  );

  it.effect("lets running steps finish when slots fall, while new ones wait", () =>
    Effect.gen(function* () {
      const { keys, onKey } = recorder();
      const host = makeHost(onKey);
      const running = (yield* Effect.forEach([1, 2, 3], () =>
        host.lease("network", 0),
      )) as Array<Lease>;
      yield* host.useSettings({ slots: { network: 1 } });
      expect(keys).toEqual([]);
      yield* running[0]!.release;
      expect(yield* host.lease("network", 0)).toMatchObject({ code: "slot" });
      yield* running[1]!.release;
      expect(yield* host.lease("network", 0)).toMatchObject({ code: "slot" });
      yield* running[2]!.release;
      expect(isLease(yield* host.lease("network", 0))).toBe(true);
    }),
  );
});

describe("the speed limit", () => {
  it.effect("gives each download the limit divided by its slots, fixed for the attempt", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void, undefined, {
        settings: { slots: { network: 4 }, speedLimit: 1_000_000 },
      });
      const first = (yield* host.lease("network", 0)) as Lease;
      expect(first.rate).toBe(250_000);
      yield* host.useSettings({ slots: { network: 4 }, speedLimit: 400_000 });
      expect(first.rate).toBe(250_000);
      expect(((yield* host.lease("network", 0)) as Lease).rate).toBe(100_000);
    }),
  );

  it.effect("gives start now's extra downloads the same share, and probes none", () =>
    Effect.gen(function* () {
      const host = makeHost(() => Effect.void, undefined, {
        settings: { slots: { network: 1 }, speedLimit: 900 },
      });
      yield* host.lease("network", 0);
      expect(((yield* host.lease("network", 0, 3)) as Lease).rate).toBe(900);
      expect((yield* host.lease("probe", 0)) as Lease).not.toHaveProperty("rate");
    }),
  );

  it.effect("sets no share while there is no limit", () =>
    Effect.gen(function* () {
      expect((yield* makeHost(() => Effect.void).lease("network", 0)) as Lease).not.toHaveProperty(
        "rate",
      );
    }),
  );

  it.effect("paces Host's own downloads to the share, read as each chunk comes", () =>
    Effect.gen(function* () {
      const rate = { now: 1000 as number | undefined };
      const pace = pacer(() => rate.now);
      yield* pace(1000);
      const second = yield* Effect.forkChild(pace(500));
      yield* TestClock.adjust("999 millis");
      expect(second.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 millis");
      yield* Fiber.join(second);
      // With no limit, the next chunk goes at once.
      rate.now = undefined;
      yield* pace(1_000_000);
    }),
  );
});

const tmp = () => fs.realpathSync(tempFolder("host"));

describe("folders", () => {
  it.effect("reads a missing folder's state on a volume that is there, and makes nothing", () =>
    Effect.gen(function* () {
      const folder = path.join(tmp(), "Music", "Albums");
      expect(yield* makeHost(() => Effect.void).folderState(folder, 0)).toMatchObject({
        _tag: "ready",
      });
      expect(fs.existsSync(folder)).toBe(false);
    }),
  );

  it.effect("makes a missing folder on a volume that is there when asked to", () =>
    Effect.gen(function* () {
      const folder = path.join(tmp(), "Music", "Albums");
      expect(yield* makeHost(() => Effect.void).ensureFolder(folder, 0)).toMatchObject({
        _tag: "ready",
      });
      expect(fs.existsSync(folder)).toBe(true);
    }),
  );

  // Bug: a folder on a drive this core never saw mounted was held as
  // offline, so a profile written for another machine waited forever; it
  // is a failure whose fix is picking a folder (host.ts, "A folder on a
  // volume never seen mounted").
  it.effect("fails a folder on a drive never seen as one to pick, and makes nothing", () =>
    Effect.gen(function* () {
      // A drive that isn't mounted, under where drives mount.
      const parent = tmp();
      const drive = path.join(parent, "arroxy-unplugged-drive");
      const folder = path.join(drive, "Downloads");
      const host = makeHost(() => Effect.void, undefined, { mountParents: [parent] });
      expect(yield* host.ensureFolder(folder, 0)).toMatchObject({
        _tag: "failed",
        code: "pick_folder",
        state: "never_seen",
      });
      expect(fs.existsSync(drive)).toBe(false);
    }),
  );

  it.effect("holds a folder without room for what the fetch will write", () =>
    Effect.gen(function* () {
      expect(
        yield* makeHost(() => Effect.void).folderState(tmp(), 0, Number.MAX_SAFE_INTEGER),
      ).toMatchObject({
        _tag: "hold",
        state: "full",
        hold: { code: "folder_full", params: { need: Number.MAX_SAFE_INTEGER } },
      });
    }),
  );

  it.effect("answers a folder that is a file as one to pick again", () =>
    Effect.gen(function* () {
      const file = path.join(tmp(), "file");
      fs.writeFileSync(file, "");
      expect(yield* makeHost(() => Effect.void).folderState(file, 0)).toMatchObject({
        _tag: "failed",
        code: "pick_folder",
      });
    }),
  );
});

// Bug: a data folder moved to another OS named each file on a drive it
// recorded there in this OS's style, `\Users\…` on Windows for a Mac's
// root, which is no path the contract takes, so every read of its
// downloads failed.
describe("a data folder recorded on another OS", () => {
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside it.effect.each's Effect.gen
  it.effect.each([
    {
      system: "macOS's root",
      mount: "/",
      // A Mac records no filesystem ID for its root.
      id: null,
      within: "Users/ana/Movies/a.mkv",
      file: "/Users/ana/Movies/a.mkv",
    },
    {
      system: "a Mac's drive",
      id: "there",
      mount: "/Volumes/Drive",
      within: "Music/a.mkv",
      file: "/Volumes/Drive/Music/a.mkv",
    },
    {
      system: "a Windows drive",
      id: "there",
      mount: "C:\\",
      within: "Users\\ana\\Videos\\a.mkv",
      file: "C:\\Users\\ana\\Videos\\a.mkv",
    },
    {
      system: "a Windows share",
      id: "there",
      mount: "\\\\nas\\media",
      within: "Music\\a.mkv",
      file: "\\\\nas\\media\\Music\\a.mkv",
    },
  ])("names a file on $system as the OS that recorded it does", ({ mount, id, within, file }) =>
    Effect.gen(function* () {
      const db = yield* openDatabase(tmp(), 1, () => Effect.void);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      yield* db.sql`INSERT INTO host_volumes (key, fs_id, mount, seen_at)
        VALUES ('v_1', ${id}, ${mount}, 0)`;
      const host = makeHost(() => Effect.void, undefined, {
        sql: db.sql,
        mounts: Effect.succeed([]),
        fsId: () => Effect.succeed(undefined),
      });
      const at = yield* host.at("v_1", within, 0);
      expect(at.path).toBe(file);
      expect(Schema.is(Path)(at.path)).toBe(true);
    }),
  );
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

  // Bug: a macOS or Linux core took a Windows drive path, which the
  // contract takes on every OS, and made a folder named `C:\x` in its
  // working folder.
  it.effect(
    "fails a Windows drive path on a macOS or Linux core as a folder to pick again, making nothing",
    () =>
      Effect.gen(function* () {
        const host = hostOf(machine());
        const folder = "C:\\Videos";
        expect(yield* host.ensureFolder(folder, 0)).toMatchObject({
          _tag: "failed",
          code: "pick_folder",
          state: "invalid",
        });
        expect(fs.existsSync(path.resolve(folder))).toBe(false);
      }),
  );

  it.effect("holds a folder offline once its drive is unplugged, never making it under it", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      const music = path.join(drive, "Music");
      const key = readyKey(yield* host.folderState(music, 0));
      expect(yield* host.mounted(key)).toBe(true);
      // Unplugged, its empty mount point is still there: never a folder on
      // the volume under it.
      t.unplug(drive);
      yield* later;
      expect(yield* host.ensureFolder(music, 0)).toMatchObject({
        _tag: "hold",
        state: "offline",
        hold: { code: "folder_offline", keys: [mountsKey] },
      });
      expect(fs.existsSync(music)).toBe(false);
      expect(yield* host.mounted(key)).toBe(false);
    }),
  );

  // Bug: a folder made after a look found its drive there, as the drive
  // went, was made at the drive's old mount point, on the disk beneath it;
  // where that point is gone or unwritable the make failed, which
  // read as a defect.  Host's table still lists the drive until the make's
  // own fresh read.
  // oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
  it.effect.each([
    ["is made beneath the old mount point", false],
    ["is refused where the old mount point was", true],
  ] as const)(
    "a folder made as its drive goes %s reads offline, leaving nothing there",
    ([, refused]) =>
      Effect.gen(function* () {
        const t = machine();
        const drive = t.at("drive");
        t.plug("disk-1", drive);
        const host = hostOf(t);
        readyKey(yield* host.folderState(drive, 0));
        t.unplug(drive);
        const dir = path.join(drive, "Music", "Live");
        if (refused) {
          // A file where the old mount point was, which no user may make a
          // folder under, as for any when the point's parent refuses it.
          fs.rmdirSync(drive);
          fs.writeFileSync(drive, "");
          expect(() => fs.mkdirSync(dir, { recursive: true })).toThrow(/ENOTDIR|EEXIST/);
        }
        const made = yield* Effect.flip(host.files.mkdir(dir));
        expect(made).toBeInstanceOf(Offline);
        expect(fs.existsSync(path.join(drive, "Music"))).toBe(false);
        expect(fs.statSync(drive).isDirectory()).toBe(!refused);
      }),
  );

  // Bug: a make that hit a name too long, where a static mount point let it
  // make folders on the disk under a drive that was gone, read as too long.
  it.effect("a make that finds a name too long as its drive goes reads offline", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      readyKey(yield* host.folderState(drive, 0));
      t.unplug(drive);
      const made = yield* Effect.flip(host.files.mkdir(path.join(drive, "Music", "x".repeat(300))));
      expect(made).toBeInstanceOf(Offline);
    }),
  );

  it.effect("reads the mount table again for a folder made on a drive, never on the root", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      let reads = 0;
      const host = hostOf({
        ...t,
        mounts: Effect.suspend(() => {
          reads++;
          return t.mounts;
        }),
      });
      readyKey(yield* host.folderState(drive, 0));
      yield* host.volumeOf(t.at("plain"));
      const before = reads;
      yield* host.files.mkdir(t.at("plain"));
      expect(reads).toBe(before);
      yield* host.files.mkdir(path.join(drive, "Music"));
      expect(reads).toBe(before + 1);
    }),
  );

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

  // The reverse state of the row above: the drive is there, so a file that
  // isn't reads as it always did.
  it.effect("a file call that finds nothing on a drive still there answers as it did", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      readyKey(yield* host.folderState(drive, 0));
      const missing = path.join(drive, "Music", "a.mkv");
      const f = host.files;
      expect(yield* f.stat(missing)).toBeUndefined();
      expect(yield* f.exists(missing)).toBe(false);
      expect(yield* f.access(missing)).toBe(false);
      expect(yield* f.readdir(path.dirname(missing))).toEqual([]);
      expect(yield* f.read(missing)).toBeUndefined();
      expect(yield* Effect.flip(f.hash(missing))).toMatchObject({ code: "ENOENT" });
      yield* f.remove(missing);
    }),
  );

  // A writer opened while the drive was there: each piece is a call of its
  // own, so a piece that fails after the drive left fails offline too.  The
  // piece fails here on a closed handle, as a write to a drive that left
  // fails at the OS.
  it.effect("a writer's piece that fails after its drive left fails offline", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      readyKey(yield* host.folderState(drive, 0));
      const w = yield* host.files.writer(path.join(drive, "a.part"), false);
      yield* w.write(new Uint8Array([1]));
      t.unplug(drive);
      yield* w.close;
      expect(yield* Effect.flip(w.write(new Uint8Array([2])))).toBeInstanceOf(Offline);
    }),
  );

  // The root volume can't leave: a file that isn't there reads missing with
  // no read of the mount table, as a folder made on it is never checked.
  it.effect("a file call that finds nothing on the root volume starts no mount read", () =>
    Effect.gen(function* () {
      const t = machine();
      let reads = 0;
      const host = hostOf({
        ...t,
        mounts: Effect.suspend(() => {
          reads++;
          return t.mounts;
        }),
      });
      const missing = t.at("plain/a.mkv");
      yield* host.volumeOf(missing);
      const before = reads;
      expect(yield* host.files.stat(missing)).toBeUndefined();
      expect(yield* host.files.exists(missing)).toBe(false);
      yield* host.files.remove(missing);
      expect(yield* Effect.flip(host.files.hash(missing))).toMatchObject({ code: "ENOENT" });
      expect(reads).toBe(before);
    }),
  );

  // Windows gives a drive letter to another disk: its point holds a drive
  // again, but not the volume that was there.
  it.effect("a file call that finds nothing under a point another disk took reads offline", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      const music = path.join(drive, "Music", "a.mkv");
      const key = (yield* host.volumeOf(music)).key;
      expect(yield* host.mountOf(key)).toBe(drive);
      t.unplug(drive);
      t.plug("disk-2", drive);
      expect(yield* Effect.flip(host.files.stat(music))).toBeInstanceOf(Offline);
    }),
  );

  // Once Host has looked at the folder of the disk that took the point, a
  // missing file on it is missing: a hold that never lifted would be worse.
  it.effect(
    "a file call that finds nothing under a point another disk took, once looked at, reads missing",
    () =>
      Effect.gen(function* () {
        const t = machine();
        const drive = t.at("drive");
        t.plug("disk-1", drive);
        const host = hostOf(t);
        const music = path.join(drive, "Music", "a.mkv");
        yield* host.volumeOf(music);
        t.unplug(drive);
        t.plug("disk-2", drive);
        yield* later;
        readyKey(yield* host.folderState(drive, 0));
        expect(yield* host.files.stat(music)).toBeUndefined();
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

  it.effect("names a path under a drive's old mount point by the drive that left it", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      const key = readyKey(yield* host.folderState(drive, 0));
      t.unplug(drive);
      yield* later;
      expect(yield* host.volumeOf(path.join(drive, "Music", "a.mkv"))).toMatchObject({
        key,
        mount: drive,
        within: path.join("Music", "a.mkv"),
      });
    }),
  );

  // Bug: a folder under a drive's old mount point stayed held offline for
  // good while the drive sat at another point.
  it.effect(
    "follows a folder choice to its drive's new mount point, never making it at the old",
    () =>
      Effect.gen(function* () {
        const t = machine();
        const [a, b] = [t.at("A"), t.at("A 1")];
        t.plug("disk-1", a);
        const host = hostOf(t);
        const key = readyKey(yield* host.folderState(path.join(a, "Music"), 0));
        t.unplug(a);
        t.plug("disk-1", b);
        yield* later;
        const live = yield* host.follow(path.join(a, "Music", "Live"));
        expect(live).toBe(path.join(b, "Music", "Live"));
        expect(readyKey(yield* host.ensureFolder(live, 0))).toBe(key);
        expect(fs.existsSync(live)).toBe(true);
        // A path as given, such as a work folder recorded there, stays
        // offline: nothing is made at the old point.
        expect(yield* host.ensureFolder(path.join(a, "Music"), 0)).toMatchObject({
          _tag: "hold",
          state: "offline",
        });
        expect(fs.existsSync(path.join(a, "Music"))).toBe(false);
      }),
  );

  // A change Host saw after a caller's look and before its wait still ends
  // the wait: none is lost between the two.
  it.effect("ends a wait for a change at once when one came since the caller looked", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t);
      readyKey(yield* host.folderState(drive, 0));
      const since = host.mountsSeen();
      const waiting = yield* Effect.forkChild(host.untilMountsChange(since));
      t.unplug(drive);
      yield* later;
      // The look that reads the table again sees the change.
      yield* host.folderState(drive, 0);
      yield* Fiber.join(waiting);
      expect(host.mountsSeen()).toBe(since + 1);
      yield* host.untilMountsChange(since);
    }),
  );

  it.effect("follows the drive last seen at a point, staying put while it is away", () =>
    Effect.gen(function* () {
      const t = machine();
      const [a, b] = [t.at("A"), t.at("A 1")];
      t.plug("disk-1", a);
      const host = hostOf(t);
      readyKey(yield* host.folderState(path.join(a, "Music"), 0));
      t.unplug(a);
      t.plug("disk-2", a);
      yield* later;
      readyKey(yield* host.folderState(path.join(a, "Music"), 0));
      t.unplug(a);
      t.plug("disk-1", b);
      yield* later;
      expect(yield* host.follow(path.join(a, "Music"))).toBe(path.join(a, "Music"));
      expect(yield* host.folderState(path.join(a, "Music"), 0)).toMatchObject({
        state: "offline",
      });
    }),
  );

  // Bug: a volume was keyed by its mount point, so a disk mounted again
  // elsewhere was a new volume, its files offline, and another disk at its
  // old mount point took its key, its files not found.
  it.effect("knows a disk by its filesystem ID wherever it is mounted", () =>
    Effect.gen(function* () {
      const t = machine();
      const [a, b] = [t.at("A"), t.at("A 1")];
      t.plug("disk-1", a);
      const host = hostOf(t);
      const key = readyKey(yield* host.folderState(path.join(a, "Music"), 0));
      // Another disk at its mount point is another volume.
      t.unplug(a);
      t.plug("disk-2", a);
      yield* later;
      expect(yield* host.mountOf(key)).toBeUndefined();
      expect(readyKey(yield* host.folderState(path.join(a, "Music"), 0))).not.toBe(key);
      // It, mounted elsewhere, is still itself.
      t.plug("disk-1", b);
      yield* later;
      expect(yield* host.mountOf(key)).toBe(b);
      expect((yield* host.volumeOf(path.join(b, "Music", "a.mkv"))).key).toBe(key);
    }),
  );

  // What a task or a journal recorded on a volume is a volume key and
  // a path within it, which `at` turns back into a path wherever the drive is.
  it.effect("puts a path recorded within a volume where its drive is mounted now", () =>
    Effect.gen(function* () {
      const t = machine();
      const [a, b] = [t.at("A"), t.at("A 1")];
      t.plug("disk-1", a);
      const host = hostOf(t);
      const music = yield* host.volumeOf(path.join(a, "Music", "a.mkv"));
      expect(yield* host.at(music.key, music.within, 0)).toEqual({
        _tag: "mounted",
        path: path.join(a, "Music", "a.mkv"),
      });
      // Away: the folder's offline hold, named by the last mount point.
      t.unplug(a);
      yield* later;
      expect(yield* host.at(music.key, music.within, 0)).toMatchObject({
        _tag: "offline",
        hold: {
          code: "folder_offline",
          params: { path: path.join(a, "Music", "a.mkv") },
          keys: [mountsKey],
        },
      });
      // Back at another point.
      t.plug("disk-1", b);
      yield* later;
      expect(yield* host.at(music.key, music.within, 0)).toEqual({
        _tag: "mounted",
        path: path.join(b, "Music", "a.mkv"),
      });
    }),
  );

  it.effect("knows a disk swapped in at the same point and device as another volume", () =>
    Effect.gen(function* () {
      const t = machine();
      const a = t.at("A");
      t.plug("disk-1", a);
      // `a` is where removable drives mount, as `/Volumes/NO NAME` is; the
      // OS's look sees each swap there, as macOS's events in /Volumes do.
      let events = 0;
      const host = hostOf(t, {
        mountParents: [t.at("")],
        look: { stamp: Effect.sync(() => String(events)) },
      });
      const key = readyKey(yield* host.folderState(a, 0));
      // Swapped while Host looked away.
      t.swap(a, "disk-2");
      events++;
      yield* later;
      expect(yield* host.mountOf(key)).toBeUndefined();
      const second = readyKey(yield* host.folderState(a, 0));
      expect(second).not.toBe(key);
      // Swapped with Host looking: the table is read between the two.
      t.unplug(a);
      expect(yield* host.mountOf(second, true)).toBeUndefined();
      t.replug(a, "disk-3");
      expect(yield* host.mountOf(second, true)).toBeUndefined();
      // Swapped between two looks 2 s apart, which the look saw.
      const third = readyKey(yield* host.folderState(a, 0));
      t.swap(a, "disk-4");
      events++;
      yield* TestClock.adjust("2 seconds");
      expect(yield* host.mountOf(third)).toBeUndefined();
    }),
  );

  // Bug: a mount table that couldn't be read read as one with no drives,
  // so every drive's results read offline until the next read.
  it.effect("keeps the mount table read before while it can't be read", () =>
    Effect.gen(function* () {
      const t = machine();
      const a = t.at("A");
      t.plug("disk-1", a);
      let fails = false;
      const host = hostOf(
        {
          ...t,
          mounts: Effect.suspend(() => (fails ? Effect.fail(new Error("no answer")) : t.mounts)),
        },
        { look: { stamp: Effect.succeed("C") } },
      );
      const key = readyKey(yield* host.folderState(a, 0));
      fails = true;
      expect(yield* host.mountOf(key, true)).toBe(a);
      // The next look reads it again, though the OS's look saw no change.
      fails = false;
      t.unplug(a);
      yield* TestClock.adjust("2 seconds");
      expect(yield* host.mountOf(key)).toBeUndefined();
    }),
  );

  it.effect("of two disks with one filesystem ID, keeps the volume at its last mount point", () =>
    Effect.gen(function* () {
      const t = machine();
      const [a, b] = [t.at("A"), t.at("B")];
      t.plug("disk-1", a);
      const host = hostOf(t);
      const key = readyKey(yield* host.folderState(a, 0));
      // A clone of it plugged in beside it.
      t.plug("disk-1", b);
      yield* later;
      expect(yield* host.mountOf(key)).toBe(a);
      const clone = readyKey(yield* host.folderState(b, 0));
      expect(clone).not.toBe(key);
      // Plugged in again, the original is listed after its clone.
      t.unplug(a);
      t.plug("disk-1", a);
      yield* later;
      expect(yield* host.mountOf(key)).toBe(a);
      expect(yield* host.mountOf(clone)).toBe(b);
    }),
  );

  it.effect("a disk first seen with no filesystem ID takes one later, keeping its volume", () =>
    Effect.gen(function* () {
      const t = machine();
      const [a, b] = [t.at("A"), t.at("B")];
      t.plug(undefined, a);
      const host = hostOf(t);
      const key = readyKey(yield* host.folderState(a, 0));
      // Its ID can be read now, and the table changes.
      t.readable(a, "disk-1");
      t.plug("disk-2", t.at("C"));
      yield* later;
      expect(yield* host.mountOf(key)).toBe(a);
      t.unplug(a);
      t.plug("disk-1", b);
      yield* later;
      expect(yield* host.mountOf(key)).toBe(b);
    }),
  );

  // Bug: an automounter's entry counted as its volume mounted, though it
  // only mounts what it names when a path under it is opened.
  it.effect("never counts an automounter's entry as the volume mounted", () =>
    Effect.gen(function* () {
      const t = machine();
      const data = t.at("data");
      const mounts: Array<Mount> = [
        { point: "/", type: "ext4", source: "/dev/sda1" },
        { point: data, type: "autofs", source: "systemd-1" },
        { point: data, type: "exfat", source: "/dev/sdb1" },
      ];
      fs.mkdirSync(data);
      const host = hostOf(
        { ...t, mounts: Effect.sync(() => [...mounts]) },
        { fsId: (m) => Effect.succeed(m.source === "/dev/sdb1" ? "disk-1" : undefined) },
      );
      const key = readyKey(yield* host.folderState(data, 0));
      mounts.pop();
      yield* later;
      expect(yield* host.mounted(key)).toBe(false);
    }),
  );

  it.effect("knows a share by its server and share wherever it is mounted", () =>
    Effect.gen(function* () {
      const t = machine();
      const [a, b] = [t.at("media"), t.at("media-1")];
      t.share(a, "//me@nas.local/media");
      const host = hostOf(t);
      const key = readyKey(yield* host.folderState(a, 0));
      t.unplug(a);
      t.share(b, "//guest@NAS.local/Media");
      yield* later;
      expect(yield* host.mountOf(key)).toBe(b);
    }),
  );

  // Bug: macOS ran `/sbin/mount` on every volume lookup.
  it.effect("reads the mount table again only once it is a while old", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      let reads = 0;
      const host = hostOf({
        ...t,
        mounts: Effect.suspend(() => {
          reads++;
          return t.mounts;
        }),
      });
      const music = path.join(drive, "Music");
      const key = readyKey(yield* host.folderState(music, 0));
      yield* host.volumeOf(music);
      yield* host.mounted(key);
      expect(reads).toBe(1);
      yield* later;
      yield* host.mounted(key);
      expect(reads).toBe(2);
      // A caller that must not answer from an old table asks for a fresh one.
      yield* host.mountOf(key, true);
      expect(reads).toBe(3);
    }),
  );

  // Bug: a drive that came back was looked for again only every 30 s, so
  // its downloads waited that long to go on.
  it.effect("a drive that comes back lets go of what waits on it within 2 s", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const { keys, onKey } = recorder();
      const host = hostOf(t, { waiting: Effect.succeed(true) }, onKey);
      yield* Effect.forkScoped(host.watch);
      readyKey(yield* host.folderState(drive, 0));
      t.unplug(drive);
      yield* TestClock.adjust("2 seconds");
      expect(keys).toEqual([mountsKey]);
      expect(host.mountsSeen()).toBe(1);
      t.plug("disk-1", drive);
      yield* TestClock.adjust("2 seconds");
      expect(keys).toEqual([mountsKey, mountsKey]);
      expect(host.mountsSeen()).toBe(2);
      // Nothing changed: nothing to tell.
      yield* TestClock.adjust("10 seconds");
      expect(keys).toEqual([mountsKey, mountsKey]);
    }).pipe(Effect.scoped),
  );

  it.effect("reads the mount table only while something waits on a drive", () =>
    Effect.gen(function* () {
      const t = machine();
      let reads = 0;
      let waiting = false;
      const host = hostOf(
        {
          ...t,
          mounts: Effect.suspend(() => {
            reads++;
            return t.mounts;
          }),
        },
        { waiting: Effect.sync(() => waiting) },
      );
      yield* Effect.forkScoped(host.watch);
      yield* TestClock.adjust("1 minute");
      expect(reads).toBe(0);
      waiting = true;
      yield* TestClock.adjust("6 seconds");
      expect(reads).toBe(3);
      // A fiber waiting on a change, as a delivery a drive held up, too,
      // and only while it waits.
      waiting = false;
      const wait = yield* Effect.forkChild(host.untilMountsChange(host.mountsSeen()));
      yield* TestClock.adjust("6 seconds");
      expect(reads).toBe(6);
      yield* Fiber.interrupt(wait);
      yield* TestClock.adjust("1 minute");
      expect(reads).toBe(6);
    }).pipe(Effect.scoped),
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

  it.effect("a change the OS tells of is read at once, not at the next look", () =>
    Effect.gen(function* () {
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      let stamp = 0;
      const heard: Array<() => void> = [];
      const host = hostOf(t, {
        look: { stamp: Effect.sync(() => String(stamp)), onChange: (f) => void heard.push(f) },
      });
      yield* Effect.forkScoped(host.watch);
      readyKey(yield* host.folderState(drive, 0));
      const wait = yield* Effect.forkChild(host.untilMountsChange(host.mountsSeen()));
      t.unplug(drive);
      stamp++;
      for (const f of heard) f();
      // No clock moves: only the OS's word can end the wait.
      yield* Fiber.join(wait);
      expect(host.mountsSeen()).toBe(1);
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

  it.effect("keeps the volumes it saw, and the name limits it learned, in the database", () =>
    Effect.gen(function* () {
      const dir = tmp();
      const db = yield* openDatabase(dir, 1, () => Effect.void);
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

  // Bug: a read's write of a volume it came across copied the volume, then
  // waited for the database; a name limit learned and committed meanwhile
  // was written over with the copy, so the next start lost it.
  it.effect("keeps a name limit learned while a read's write of its volume waits", () =>
    Effect.gen(function* () {
      const dir = tmp();
      const db = yield* openDatabase(dir, 1, () => Effect.void);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const t = machine();
      const drive = t.at("drive");
      t.plug("disk-1", drive);
      const host = hostOf(t, { sql: db.sql });
      // Another write holds the database until the read has answered.
      const holding = yield* Deferred.make<void>();
      const answered = yield* Deferred.make<string>();
      const learning = yield* Effect.forkChild(
        db.sql.withTransaction(
          Effect.gen(function* () {
            yield* Deferred.succeed(holding, undefined);
            yield* host.lowerNameLimit(yield* Deferred.await(answered), 143);
          }),
        ),
      );
      yield* Deferred.await(holding);
      const { key } = yield* db.snapshot(host.volumeOf(path.join(drive, "a.mkv")));
      // One turn puts the read's write ahead of the learn: it has copied the
      // volume by now, and waits for the database the other write holds.
      yield* Effect.yieldNow;
      yield* Deferred.succeed(answered, key);
      yield* Fiber.join(learning);
      // The read's write waited for the database before this one did.
      yield* db.sql.withTransaction(Effect.void);
      expect(yield* hostOf(t, { sql: db.sql }).volumeOf(drive)).toMatchObject({
        key,
        nameLimit: 143,
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "saves a volume first seen in a transaction with it, or by the next write if it rolls back",
    () =>
      Effect.gen(function* () {
        const dir = tmp();
        const db = yield* openDatabase(dir, 1, () => Effect.void);
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        const t = machine();
        const [one, two] = [t.at("drive"), t.at("drive 1")];
        t.plug("disk-1", one);
        t.plug("disk-2", two);
        const host = hostOf(t, { sql: db.sql });
        // The transaction that first sees disk-1 rolls back, row and all.
        const rolled = yield* db.sql
          .withTransaction(
            Effect.gen(function* () {
              const v = yield* host.volumeOf(path.join(one, "a.mkv"));
              return yield* Effect.fail(v.key);
            }),
          )
          .pipe(Effect.flip);
        // One first seen in a transaction that commits has its row at once.
        const other = yield* db.sql.withTransaction(
          Effect.map(host.volumeOf(path.join(two, "b.mkv")), (v) => v.key),
        );
        const rows = yield* db.sql<{ key: string }>`SELECT key FROM host_volumes`;
        expect(rows.map((r) => r.key)).toContain(other);
        // That write saved the rolled-back one as well, under its own key.
        const next = hostOf(t, { sql: db.sql });
        expect((yield* next.volumeOf(path.join(one, "a.mkv"))).key).toBe(rolled);
        expect((yield* next.volumeOf(path.join(two, "b.mkv"))).key).toBe(other);
      }).pipe(Effect.scoped),
  );
});

// Bug: on Windows Host read no mount table, so a mapped drive whose share
// didn't answer was a folder on a drive never seen, failing at once.
describe.runIf(process.platform === "win32")("Windows drives", () => {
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
      const folder = tmp();
      expect(path.parse(folder).root.toUpperCase()).toBe(`${system}\\`.toUpperCase());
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

  it("reads Linux's mountinfo, octal escapes and optional fields included", () => {
    const text = [
      "22 1 259:2 / / rw,relatime shared:1 - ext4 /dev/nvme0n1p2 rw",
      "40 22 8:17 / /media/me/My\\040Drive rw,nosuid,nodev shared:30 master:2 - exfat /dev/sdb1 rw",
      "41 22 0:50 / /mnt/nas rw,relatime - cifs //192.168.1.10/Media rw,vers=3.1.1",
      "42 22 0:51 /@data /mnt/nfs rw - nfs4 nas:/volume1 rw",
      "",
    ].join("\n");
    const mounts = parseMountInfo(text);
    expect(mounts).toEqual([
      { point: "/", type: "ext4", source: "/dev/nvme0n1p2", root: "/", instance: "22" },
      {
        point: "/media/me/My Drive",
        type: "exfat",
        source: "/dev/sdb1",
        root: "/",
        instance: "40",
      },
      {
        point: "/mnt/nas",
        type: "cifs",
        source: "//192.168.1.10/Media",
        root: "/",
        instance: "41",
      },
      { point: "/mnt/nfs", type: "nfs4", source: "nas:/volume1", root: "/@data", instance: "42" },
    ]);
    expect(mountAt("/media/me/My Drive/Films", mounts, "linux").point).toBe("/media/me/My Drive");
    expect(mountAt("/mnt/nas/Shows", mounts, "linux").point).toBe("/mnt/nas");
    expect(mountAt("/mnt/nassy", mounts, "linux").point).toBe("/");
  });

  // Bug: on Windows Host read no mount table, so a mapped drive whose share
  // is offline was a folder never seen rather than an offline drive.
  // Hand-written, modeled on Windows 11's `mountvol` and `net use` output.
  it("reads Windows' volumes and mapped drives, whatever their status", () => {
    const volume = (n: number) =>
      `\\\\?\\Volume{a2b4c6d8-${n}${n}${n}${n}-4ccc-9ddd-000000000000}\\`;
    const mountvol = [
      "Creates, deletes, or lists a volume mount point.",
      "",
      "MOUNTVOL [drive:]path VolumeName",
      "",
      "Possible values for VolumeName along with current mount points are:",
      "",
      `    ${volume(1)}`,
      "        C:\\",
      "",
      `    ${volume(2)}`,
      "        *** NO MOUNT POINTS ***",
      "",
      `    ${volume(3)}`,
      "        e:\\",
      "        C:\\Mounts\\Archive\\",
      "",
    ].join("\r\n");
    expect(parseMountvol(mountvol)).toEqual([
      { point: "C:\\", type: "local", source: volume(1) },
      { point: "E:\\", type: "local", source: volume(3) },
      { point: "C:\\Mounts\\Archive", type: "local", source: volume(3) },
    ]);
    const netUse = [
      "New connections will be remembered.",
      "",
      "",
      "Status       Local     Remote                    Network",
      "",
      "-------------------------------------------------------------------------------",
      "OK           Z:        \\\\nas\\media               Microsoft Windows Network",
      "Unavailable  y:        \\\\nas\\My Music            Microsoft Windows Network",
      "Disconnected X:        \\\\fileserver.example.com\\a-very-long-share-name",
      "                                                Microsoft Windows Network",
      "OK                     \\\\nas\\IPC$                 Microsoft Windows Network",
      "The command completed successfully.",
      "",
    ].join("\r\n");
    expect(parseNetUse(netUse)).toEqual([
      { point: "Z:\\", type: "smb", source: "\\\\nas\\media" },
      { point: "Y:\\", type: "smb", source: "\\\\nas\\My Music" },
      { point: "X:\\", type: "smb", source: "\\\\fileserver.example.com\\a-very-long-share-name" },
    ]);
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

  // Bug: on Windows every drive letter the table doesn't list, though there,
  // read as one its drive had left, so every folder on it read offline.
  it("reads a folder offline only by a point deeper than its mount, never its own drive letter", () => {
    const e = mountAt("e:\\Music", [], "win32");
    expect(vacated("e:\\Music", e, ["E:\\"], "win32")).toBeUndefined();
    expect(vacated("e:\\Music\\x", e, ["E:\\", "E:\\Music"], "win32")).toBe("E:\\Music");
  });
});

describe("home folders", () => {
  it("puts each role in the OS's usual folder", () => {
    expect(homesOf("darwin", "/Users/me")).toEqual({
      downloads: "/Users/me/Downloads",
      music: "/Users/me/Music",
      videos: "/Users/me/Movies",
      pictures: "/Users/me/Pictures",
      documents: "/Users/me/Documents",
      desktop: "/Users/me/Desktop",
    });
    expect(homesOf("win32", "C:\\Users\\me").videos).toBe("C:\\Users\\me\\Videos");
    expect(homesOf("linux", "/home/me").videos).toBe("/home/me/Videos");
  });

  it("the Flatpak offers the places its sandbox can write, as its flatpak-info lists them, Downloads always, and a place not offered is the Downloads folder", () => {
    const here = homesOf("linux", "/home/me");
    expect(placesOffered(undefined)).toEqual(placeNames);
    expect(placesIn(here, undefined)).toEqual(here);
    // The manifest's grants (packages/shell/package/flatpak.ts).
    const granted = "[Context]\nfilesystems=xdg-download;xdg-videos;xdg-music;\n";
    expect(placesOffered(granted)).toEqual(["downloads", "music", "videos"]);
    expect(placesIn(here, granted)).toEqual({
      downloads: "/home/me/Downloads",
      music: "/home/me/Music",
      videos: "/home/me/Videos",
      pictures: "/home/me/Downloads",
      documents: "/home/me/Downloads",
      desktop: "/home/me/Downloads",
    });
    // Only Downloads granted, a grant read-only or denied, and a user's override adding one.
    expect(placesOffered("[Context]\nfilesystems=xdg-download;\n")).toEqual(["downloads"]);
    expect(
      placesOffered(
        "[Context]\nfilesystems=xdg-download;xdg-videos:ro;!xdg-music;xdg-pictures:create;\n",
      ),
    ).toEqual(["downloads", "pictures"]);
    expect(placesOffered("[Context]\nfilesystems=home;\n")).toEqual(placeNames);
    expect(placesOffered("")).toEqual(["downloads"]);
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
  "marks a file as downloaded from the internet, as browsers do, and gives up quietly where it can't",
  async () => {
    const file = path.join(tmp(), "One.mp4");
    fs.writeFileSync(file, "one");
    const at = new Date("2026-11-16T12:00:00Z");
    await Effect.runPromise(
      markDownloaded(file, "https://fixture.test/one", process.platform, makeFiles(), at),
    );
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
    // A file it can't mark, as one moved away meanwhile, is left as it is,
    // never made again, and the delivery goes on.
    const gone = path.join(tmp(), "gone.mp4");
    await Effect.runPromise(
      markDownloaded(gone, "https://fixture.test/one", process.platform, makeFiles()),
    );
    expect(fs.existsSync(gone)).toBe(false);
  },
);

// Bug: on Windows a file "moved to the trash" was deleted outright, and a
// trash that refused a file threw where nothing could catch it.
describe("trash", () => {
  const tmp = () => tempFolder("trash");
  // Trashes One.mp4 on `platform` under a home of its own.
  const trashed = async (platform: "darwin" | "linux") => {
    const home = tmp();
    const file = path.join(tmp(), "One.mp4");
    fs.writeFileSync(file, "one");
    await Effect.runPromise(trashFile(file, platform, home, makeFiles()));
    return { home, file };
  };

  it("moves a file into the home's trash on macOS", async () => {
    const { home, file } = await trashed("darwin");
    expect(fs.readdirSync(path.join(home, ".Trash"))).toEqual(["One.mp4"]);
    expect(fs.existsSync(file)).toBe(false);
  });

  it("moves a file into the home's trash on Linux, with the note its file managers read, and leaves no note when the move is refused", async () => {
    const { home, file } = await trashed("linux");
    const trash = path.join(home, ".local", "share", "Trash");
    expect(fs.readdirSync(path.join(trash, "files"))).toEqual(["One.mp4"]);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readFileSync(path.join(trash, "info", "One.mp4.trashinfo"), "utf8")).toContain(
      `Path=${encodeURI(file)}`,
    );
    // Bug: the note, written first to claim the name, stayed when the move
    // failed, so the file managers listed a file the trash didn't hold.
    const kept = path.join(tmp(), "Two.mp4");
    fs.writeFileSync(kept, "two");
    const refusing = { ...makeFiles(), rename: () => Effect.fail(new Error("EXDEV")) };
    const exit = await Effect.runPromiseExit(trashFile(kept, "linux", home, refusing));
    expect(exit._tag).toBe("Failure");
    expect(fs.existsSync(kept)).toBe(true);
    expect(fs.readdirSync(path.join(trash, "info"))).toEqual(["One.mp4.trashinfo"]);
  });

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

  // Bug: a file counted as on the home trash's drive by the home's device,
  // though $XDG_DATA_HOME, which holds that trash, may be on another drive.
  it.skipIf(process.platform === "win32")(
    "moves a file on the drive that holds XDG_DATA_HOME into the home trash there on Linux",
    async () => {
      const volume = tmp();
      const file = path.join(volume, "Films", "One.mp4");
      fs.mkdirSync(path.dirname(file));
      fs.writeFileSync(file, "one");
      const dataHome = path.join(volume, "share");
      await Effect.runPromise(
        trashFile(file, "linux", tmp(), onVolume(volume), dataHome, undefined, uid),
      );
      expect(fs.existsSync(path.join(volume, `.Trash-${uid}`))).toBe(false);
      expect(fs.readdirSync(path.join(dataHome, "Trash", "files"))).toEqual(["One.mp4"]);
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

  // On Windows only a volume at a drive letter, not a network one,
  // has a Recycle Bin, and the bin's own settings are read from its volume.
  it.skipIf(process.platform !== "win32")(
    "sends a file to the Recycle Bin only from a volume at a drive letter, naming the volume",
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
      expect(sent).toEqual([]);
      expect(
        await Effect.runPromise(host([{ point: root, type: "local", source: volume }]).trash(file)),
      ).toBe("trashed");
      expect(sent).toEqual([[file, "{6f1d3a2c-0000-0000-0000-100000000000}"]]);
    },
  );
});

// A long read, such as a large file's hash on a slow share, never runs
// out while the drive keeps answering.
it.effect("a call that keeps answering is never cut short", () =>
  Effect.gen(function* () {
    const host = makeHost(() => Effect.void);
    const timers = manualTimers();
    const real = fileOps.hash;
    let read: { alive: () => void; done: (h: string) => void } | undefined;
    fileOps.hash = (_file, alive) =>
      new Promise<string>((done) => void (read = { alive: alive!, done }));
    try {
      const hash = yield* Effect.forkChild(host.files.hash(path.join(tmp(), "big.mkv")));
      yield* timers.armed(1);
      read!.alive();
      // Its 5 s pass with something read: it waits 5 s more.
      timers.fireAll();
      expect(hash.pollUnsafe()).toBeUndefined();
      expect(timers.live.size).toBe(1);
      read!.done("abc");
      expect(yield* Fiber.join(hash)).toBe("abc");
    } finally {
      fileOps.hash = real;
      timers.restore();
    }
  }),
);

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
  // puts a newer list.
  const machine = (url: string, published?: Map<string, Uint8Array>) =>
    Effect.gen(function* () {
      const dir = tmp();
      const db = yield* openDatabase(dir, 1, () => Effect.void);
      if (db._tag !== "open") return yield* Effect.die(db.failure);
      const keys = generateKeys();
      const list = encodeList({
        format: 1,
        sequence: 1,
        expires: "2099-01-01T00:00:00Z",
        hosts: published === undefined ? [] : [`${url}/tools`],
        consentRegions: [],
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
      // `usageReports` is the user's answer, none when undefined; `regions`
      // is where the OS says the computer is, none known when left out.
      // `oldArroxy`: the import's question, open once `db` holds an upgrade
      // record that names a place.
      const host = (
        usageReports: boolean | undefined,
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
            route: Effect.succeed({ _tag: "direct" }),
            wanted: () => Effect.succeed(true),
            stamp: Effect.succeed(0),
            onChange: Effect.sync(() => void changes.n++),
            onReportsDefault: Queue.offer(reportsDefault, undefined),
          },
          {
            settings: usageReports === undefined ? {} : { usageReports },
            ...(oldArroxy === undefined ? {} : { oldArroxy }),
            reports: { url: `${url}/collect` },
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
        const newer = encodeList({ ...decoded.list, sequence: 2, consentRegions: places });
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
      return { host, attempted, kept, storeNewer, publishNewer, changes, reportsDefault, db };
    });

  it.effect(
    "sends a tool setup's report only while the setting is on, and turning it off drops the reports waiting",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        const { host, attempted, kept } = yield* machine(srv.url);
        // Off: a setup starts and stops with the core, and no report, nor
        // the heartbeat, goes out or waits for the next start.
        const off = host(false);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* off.start;
            expect(yield* off.ensureTool("yt-dlp", 0)).toMatchObject({
              hold: { code: "tool_setup" },
            });
            yield* attempted;
          }),
        );
        expect(yield* kept).toBe(0);
        expect(srv.seen).toEqual([]);
        // On: today's heartbeat, then the setup's start, kept as the
        // collector refused it; turned off, it is dropped, and so is the
        // report the core's stop makes.
        const on = host(true);
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* on.start;
            expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy" });
            yield* on.ensureTool("yt-dlp", 0);
            expect(yield* Queue.take(srv.hits)).toMatchObject({
              sid: "arroxy-warmup",
              p: `/${APP_VERSION}/first/a1/started`,
            });
            expect(yield* kept).toBe(1);
            yield* on.useSettings({ usageReports: false });
            expect(yield* kept).toBe(0);
          }),
        );
        expect(yield* kept).toBe(0);
        expect(srv.seen).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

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
            yield* asking.useSettings({ usageReports: true });
            expect(changes.n).toBeGreaterThan(before);
            expect(yield* asking.notices("none")).toEqual([]);
            expect(yield* Queue.take(srv.hits)).toMatchObject({ sid: "arroxy", by: "answer" });
          }),
        );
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
          Effect.succeed(Effect.succeed({ report: { came: nothing, left: [] }, folders: [] })),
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

  // Where reports already go out the notice stays, since they are sent and
  // the user is told; only the question waits.
  it.effect(
    "keeps the reports notice where reports go out while the import's question is open",
    () =>
      Effect.gen(function* () {
        const srv = yield* collector;
        const { host, db } = yield* machine(srv.url);
        yield* seedUpgrade(db.sql, { place: "/old", folders: [], days: {} }, 1);
        const open = host(undefined, ["GB"], {
          preview: () => Effect.succeed({ groups: [], profiles: [], left: [] }),
          answer: () => Effect.die("not answered"),
        });
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* open.start;
            expect((yield* open.notices("person")).map((n) => n.code)).toEqual([
              "usage_reports_on",
              "updated_asks",
            ]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  // A place a fetched list added asks, from the first start after it was
  // stored.
  it.effect("asks in a place the stored list added, and sends nothing until the answer", () =>
    Effect.gen(function* () {
      const srv = yield* collector;
      const { host, attempted, kept, storeNewer } = yield* machine(srv.url);
      storeNewer(["BR"]);
      const asking = host(undefined, ["BR"]);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* asking.start;
          expect(yield* asking.notices("none")).toMatchObject([
            { code: "usage_reports_unanswered" },
          ]);
          yield* asking.ensureTool("yt-dlp", 0);
          yield* attempted;
          expect(yield* kept).toBe(0);
          expect(srv.seen).toEqual([]);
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
              yield* uk.useSettings({ usageReports: false });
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
          route: Effect.succeed({ _tag: "direct" }),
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

  // The asks are Host's wiring of Asks (asks.ts has the rules): a core with
  // no feedback address asks nothing; with one, a sent report answers the
  // ask, and a dismiss answers it beside What's new.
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
            const sent = yield* h.feedback!.send({
              message: "Works",
              app: "1.0.0",
              platform: { os: "linux", release: "6", arch: "x64" },
              language: "en-US",
            });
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
    "tells a new install nothing, and a newer version once until a client dismisses it, after which no start of it tells it, and the next version does",
    () =>
      Effect.gen(function* () {
        const changes = { n: 0 };
        // Each start in a scope of its own, as the daemon starts Host, the
        // database closed after it.
        const start = <A>(
          dir: string,
          version: string,
          f: (h: Effect.Success<ReturnType<typeof hostOn>>) => Effect.Effect<A>,
        ) =>
          Effect.scoped(
            Effect.flatMap(hostOn(dir, version, changes), (h) => Effect.andThen(h.start, f(h))),
          );
        // A new install tells nothing.
        expect(yield* start(tmp(), "1.1.0", (h) => h.notices("none"))).toEqual([]);
        // A database 1.0.0 started on, no client asking, then 1.1.0's start.
        const dir = tmp();
        yield* start(dir, "1.0.0", () => Effect.void);
        const told = {
          id: "updated:1.1.0",
          code: "updated",
          params: { version: "1.1.0" },
          releaseNotes: true,
          dismiss: true,
        };
        yield* start(dir, "1.1.0", (h) =>
          Effect.gen(function* () {
            expect(yield* h.notices("none")).toMatchObject([told]);
            expect(h.releaseNotes).toEqual({
              version: "1.1.0",
              page: "https://github.com/Arroxy/arroxy/releases/tag/v1.1.0",
            });
            // Another notice's id, or a dry run, leaves it standing.
            expect(yield* h.dismiss(["tool_blocked:yt-dlp"])).toBe(false);
            expect(yield* h.dismiss(["updated:1.1.0"], true)).toBe(true);
            expect(yield* h.notices("none")).toMatchObject([told]);
            expect(changes.n).toBe(0);
            expect(yield* h.dismiss(["updated:1.1.0"])).toBe(true);
            expect(yield* h.notices("none")).toEqual([]);
            expect(changes.n).toBe(1);
          }),
        );
        // The next start of 1.1.0 tells nothing; 1.2.0's tells its own.
        expect(yield* start(dir, "1.1.0", (h) => h.notices("none"))).toEqual([]);
        expect(yield* start(dir, "1.2.0", (h) => h.notices("none"))).toMatchObject([
          { id: "updated:1.2.0", params: { version: "1.2.0" } },
        ]);
      }),
  );

  it.effect(
    "carries the notes of every release since the version told while What's new stands, and only the running version's after a dismiss, a new install or an upgrade from old Arroxy",
    () =>
      Effect.gen(function* () {
        const changes = { n: 0 };
        const release = (version: string) => ({
          version,
          intro: [],
          sections: [{ kind: "fix" as const, entries: [{ text: `Mended in ${version}.` }] }],
        });
        const notes = ["1.2.0", "1.1.0", "1.0.0"].map(release);
        const start = <A>(
          dir: string,
          version: string,
          f: (h: Effect.Success<ReturnType<typeof hostOn>>) => Effect.Effect<A>,
          upgrade?: Upgrade,
        ) =>
          Effect.scoped(
            Effect.flatMap(
              hostOn(dir, version, changes, upgrade, undefined, undefined, plainNotes(notes)),
              (h) => Effect.andThen(h.start, f(h)),
            ),
          );
        const shown = (h: Effect.Success<ReturnType<typeof hostOn>>) =>
          Effect.map(h.notes(), (n) => n.releases.map((r) => r.version));
        // A new install has missed nothing.
        expect(yield* start(tmp(), "1.2.0", shown)).toEqual(["1.2.0"]);
        // An upgrade from old Arroxy, whose version no release follows.
        expect(
          yield* start(tmp(), "1.2.0", shown, {
            days: { first: "2026-01-01", last: "2026-01-02" },
            folders: [],
          }),
        ).toEqual(["1.2.0"]);
        // A database 1.0.0 started on: 1.2.0's start shows what it missed, until a dismiss.
        const dir = tmp();
        yield* start(dir, "1.0.0", () => Effect.void);
        yield* start(dir, "1.2.0", (h) =>
          Effect.gen(function* () {
            expect(yield* shown(h)).toEqual(["1.2.0", "1.1.0"]);
            yield* h.dismiss(["updated:1.2.0"]);
            expect(yield* shown(h)).toEqual(["1.2.0"]);
          }),
        );
        expect(yield* start(dir, "1.2.0", shown)).toEqual(["1.2.0"]);
      }),
  );

  it.effect(
    "words the notes in the language it is asked for, English where the build has none",
    () =>
      Effect.gen(function* () {
        const english = plainNotes([
          {
            version: "1.2.0",
            intro: [],
            sections: [{ kind: "fix", entries: [{ text: "Mended." }] }],
          },
        ]);
        const data = {
          structure: english.structure,
          words: { ...english.words, de: { notes: { v1_2_0: { "fix-0": "Behoben." } } } },
        };
        const changes = { n: 0 };
        const texts = (language?: string) =>
          Effect.scoped(
            Effect.flatMap(
              hostOn(tmp(), "1.2.0", changes, undefined, undefined, undefined, data),
              (h) =>
                Effect.andThen(
                  h.start,
                  Effect.map(h.notes(language), (n) => [
                    n.language,
                    n.releases[0]?.sections[0]?.entries[0]?.text,
                  ]),
                ),
            ),
          );
        // The language answered is the one the words are in, which a region doesn't change and a stranger falls back from.
        expect(yield* texts("de-AT")).toEqual(["de", "Behoben."]);
        expect(yield* texts("fr")).toEqual(["en", "Mended."]);
        expect(yield* texts("xx")).toEqual(["en", "Mended."]);
        expect(yield* texts()).toEqual(["en", "Mended."]);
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

// What a person sends to get help names no one: their home folder
// however a tool wrote its path, and no link's user or password.
it("leaves the home folder and a link's user and password out of diagnostics, however a path is written", () => {
  const rows: ReadonlyArray<[platform: string, home: string, text: string, redacted: string]> = [
    ["linux", "/home/ann", "open '/home/ann/.local/arroxy/x'", "open '~/.local/arroxy/x'"],
    ["linux", "/home/ann", "/home/ann", "~"],
    // Another user whose name starts with the same letters.
    ["linux", "/home/ann", "/home/anna/x", "/home/anna/x"],
    ["darwin", "/Users/Ann", "rename '/Users/Ann/Library/x'", "rename '~/Library/x'"],
    // A Mac's disk ignores case, so a tool may write the path in any.
    ["darwin", "/Users/Ann", "/users/ann/Library/x", "~/Library/x"],
    [
      "win32",
      "C:\\Users\\Ann",
      "EBUSY: rm 'C:\\Users\\Ann\\AppData\\x'",
      "EBUSY: rm '~\\AppData\\x'",
    ],
    ["win32", "C:\\Users\\Ann", "c:/users/ann/AppData/x", "~/AppData/x"],
    // As JSON writes a Windows path.
    ["win32", "C:\\Users\\Ann", '{"path":"C:\\\\Users\\\\Ann\\\\x"}', '{"path":"~\\\\x"}'],
    [
      "linux",
      "/home/ann",
      "connect ECONNREFUSED http://me:p@ss@proxy.lan:8080/",
      "connect ECONNREFUSED http://…@proxy.lan:8080/",
    ],
    ["linux", "/home/ann", "socks5://proxy.lan:1080", "socks5://proxy.lan:1080"],
  ];
  for (const [platform, home, text, redacted] of rows)
    expect(redact({ lines: [text] }, home, platform), `${platform} ${text}`).toEqual({
      lines: [redacted],
    });
});

// What a person sends to get help names no one, nor the machine: the
// account's name as a folder wherever it stands, and the machine's own name.
it("leaves the account's name and the machine's own name out of diagnostics", () => {
  const host = makeHost(() => Effect.void, undefined, {
    names: { user: "annsmith", host: "Anns-MacBook" },
  });
  expect(host.redact({ l: "mounted /media/annsmith/disk on Anns-MacBook" })).toEqual({
    l: "mounted /media/<user>/disk on <host>",
  });
});

describe("a user's own tools", () => {
  const exe = process.platform === "win32" ? ".exe" : "";
  const runnable = (file: string, text: string) => {
    fs.writeFileSync(file, text);
    fs.chmodSync(file, 0o755);
  };

  it.effect(
    "runs the user's own file instead of the listed tool, a replaced file as another version, and says what it costs until it is unset",
    () =>
      Effect.gen(function* () {
        const file = path.join(tmp(), `yt-dlp${exe}`);
        runnable(file, "one");
        const keys: Array<string> = [];
        const host = makeHost((k) => Effect.sync(() => void keys.push(k)));
        yield* host.useSettings({ ownTools: { "yt-dlp": file } });
        // A step waiting on the tool takes the new file at once.
        expect(keys).toEqual([toolKey("yt-dlp")]);
        const first = yield* host.ensureTool("yt-dlp", 0);
        expect(first).toMatchObject({
          _tag: "ready",
          ref: { tool: "yt-dlp", dir: path.dirname(file), files: { "yt-dlp": file } },
        });
        expect(host.tools()).toEqual([{ tool: "yt-dlp", state: "ready", path: file }]);
        expect(yield* host.notices("none")).toMatchObject([
          { code: "own_tool", params: { tool: "yt-dlp", path: file }, reset: "yt-dlp" },
        ]);
        expect(yield* host.notices("none")).not.toMatchObject([{ needsPerson: true }]);
        // The user updates their own file: a warm tool takes it as newer.
        runnable(file, "two, longer");
        const second = yield* host.ensureTool("yt-dlp", 0);
        expect(second._tag === "ready" && first._tag === "ready" && second.ref.version).not.toBe(
          first._tag === "ready" && first.ref.version,
        );
        // Gone, it fails the step with its fix, and the core's record says
        // a person must act.
        fs.rmSync(file);
        expect(yield* host.ensureTool("yt-dlp", 0)).toEqual({
          _tag: "failed",
          failure: { code: "own_tool_missing", params: { tool: "yt-dlp", path: file } },
        });
        expect(host.tools()).toEqual([{ tool: "yt-dlp", state: "missing", path: file }]);
        expect(yield* host.notices("none")).toMatchObject([
          { code: "own_tool_missing", needsPerson: true, reset: "yt-dlp" },
        ]);
        // Unset, Arroxy's own runs again: here, with no tools list, none.
        yield* host.useSettings({ ownTools: {} });
        expect(yield* host.notices("none")).toEqual([]);
        expect(host.tools()).toEqual([]);
        expect(yield* host.ensureTool("yt-dlp", 0)).toMatchObject({
          failure: { code: "no_tool_for_platform" },
        });
      }),
  );

  it.effect(
    "a tool Arroxy has no build of for this computer runs the user's own file of it, and while that is set the core's record tells only of that file, however it stands, and of Arroxy's build again once it is unset",
    () =>
      Effect.gen(function* () {
        const dir = tmp();
        const db = yield* openDatabase(dir, 1, () => Effect.void);
        if (db._tag !== "open") return yield* Effect.die(db.failure);
        const keys = generateKeys();
        // yt-dlp built only for another computer than this Linux one.
        const list = encodeList({
          format: 1,
          sequence: 1,
          expires: "2099-01-01T00:00:00Z",
          hosts: [],
          consentRegions: [],
          tools: {
            "yt-dlp": {
              versions: [
                {
                  version: "1",
                  platforms: {
                    "darwin-arm64": {
                      url: "https://example.test/yt-dlp.tar.br",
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
        const host = makeHost(() => Effect.void, {
          sql: db.sql,
          tools: {
            folder: path.join(dir, "tools"),
            builtIn: { list, signature: sign(list, keys.privateKey) },
            publicKey: keys.publicKey,
            platform: "linux-x64",
          },
          route: Effect.succeed({ _tag: "direct" }),
          wanted: () => Effect.succeed(false),
          stamp: Effect.succeed(0),
        });
        // The downloads may run yt-dlp, as the daemon tells at its start.
        yield* host.setUpAhead(["yt-dlp"]);
        const noBuild = { code: "no_tool_for_platform", tool: "yt-dlp", needsPerson: true };
        expect(yield* host.notices("none")).toMatchObject([noBuild]);

        const file = path.join(tmp(), `yt-dlp${exe}`);
        runnable(file, "yt-dlp");
        yield* host.useSettings({ ownTools: { "yt-dlp": file } });
        expect(yield* host.ensureTool("yt-dlp", 0)).toMatchObject({ _tag: "ready" });
        expect(yield* host.notices("none")).toMatchObject([{ code: "own_tool", tool: "yt-dlp" }]);
        // Gone, the file's own notice is the one that asks a person.
        fs.rmSync(file);
        expect(yield* host.ensureTool("yt-dlp", 0)).toMatchObject({
          failure: { code: "own_tool_missing" },
        });
        expect(yield* host.notices("none")).toMatchObject([
          { code: "own_tool_missing", tool: "yt-dlp", needsPerson: true },
        ]);

        yield* host.useSettings({ ownTools: {} });
        expect(yield* host.notices("none")).toMatchObject([noBuild]);
      }),
  );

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
