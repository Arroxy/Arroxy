// The app's update (see docs/adr/0011-every-request-on-the-users-route.md): Install has the core download the release,
// follows that download on the queue's record, and hands the updater only
// the core's checked copy; the updater never downloads or installs by itself.

import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, expect, it } from "vitest";
import {
  type AutoUpdater,
  clearUpdaterCache,
  type CoreUpdate,
  makeUpdater,
  updaterCacheRoot,
} from "../src/updater.ts";
import { getAppCacheDir } from "electron-updater/out/AppAdapter.js";

const dirs: Array<string> = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

// The core's copy of a release, as `restart_to_update` carries it.
const copy = (version = "1.2.0") => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-updater-"));
  dirs.push(dir);
  const bytes = Buffer.alloc(4096, 3);
  const file = path.join(dir, "Arroxy-linux-x64.AppImage");
  fs.writeFileSync(file, bytes);
  const sha512 = createHash("sha512").update(bytes).digest("base64");
  return { version, file, size: bytes.length, sha512, bytes };
};
type Copy = ReturnType<typeof copy>;

// Hand-written stand-in for electron-updater's `autoUpdater`, with the
// surface the shell uses: it reads the generic feed it is pointed at and
// fetches the file that feed lists, as the real one does, on an app at
// 1.1.0: a listed release is available when its version is newer.
const fake = (over: Partial<AutoUpdater> = {}) => {
  const calls: Array<string> = [];
  let feed = "";
  const fetched: Array<Buffer> = [];
  const au: AutoUpdater = {
    autoDownload: true,
    autoInstallOnAppQuit: true,
    autoRunAppAfterInstall: false,
    allowDowngrade: true,
    setFeedURL: ({ url }) => void (feed = url),
    checkForUpdates: async () => {
      calls.push("check");
      const yml = await (await fetch(`${feed}latest-linux.yml?noCache=1`)).text();
      const listed = /^version: (\S+)$/m.exec(yml)?.[1] ?? "0";
      return {
        isUpdateAvailable: listed.localeCompare("1.1.0", undefined, { numeric: true }) > 0,
      };
    },
    downloadUpdate: async () => {
      calls.push("download");
      const yml = await (await fetch(`${feed}latest-linux.yml`)).text();
      const name = /^path: (.*)$/m.exec(yml)![1]!;
      const bytes = Buffer.from(await (await fetch(`${feed}${name}`)).arrayBuffer());
      // Its check of the file against the feed, with builder-util-runtime
      // 9.7.0's error (httpExecutor.js, DigestTransform).
      const expected = /^sha512: (.*)$/m.exec(yml)![1]!;
      const actual = createHash("sha512").update(bytes).digest("base64");
      if (actual !== expected)
        throw Object.assign(
          new Error(`sha512 checksum mismatch, expected ${expected}, got ${actual}`),
          { code: "ERR_CHECKSUM_MISMATCH" },
        );
      fetched.push(bytes);
    },
    quitAndInstall: (silent, run) => calls.push(`install ${silent} ${run}`),
    ...over,
  };
  return { au, calls, fetched, feedUrl: () => feed };
};

// The core: a queue record offering Install, which `send` answers by
// downloading with progress until `restart_to_update` carries the copy.
// `fail` ends it with the core's notice, `fast` before the answer and
// without a record of it downloading; `lost` fails the send itself;
// `late` delivers a record built before the answer, still offering
// Install, after it, as the core's watch may; `behind` has the watch yet to
// see the offer; `stopped` has another client
// stop the download; `offer` has the feed list a newer release, whose
// Install downloads it.  `read` answers the core's record now, which a
// late record lags behind.
// Hand-written, modeled on the contract's queue record (records.ts) and
// the app update's actions (codes.ts), with only the fields the updater reads.
const core = (
  c: Copy,
  o: {
    ready?: boolean;
    behind?: boolean;
    refuse?: boolean;
    fail?: boolean;
    fast?: boolean;
    lost?: boolean;
    late?: boolean;
    stopped?: boolean;
  } = {},
) => {
  const watchers = new Set<(q: never) => void>();
  const sent: Array<unknown> = [];
  const installOf = (version: string) => ({
    code: "update",
    call: { _tag: "edit", batch: [{ patch: { update: version } }] },
  });
  const restartOf = (r: Copy) => ({
    code: "restart_to_update",
    params: { version: r.version, file: r.file, size: r.size, sha512: r.sha512 },
  });
  let install = installOf(c.version);
  let restart = restartOf(c);
  const first: Record<string, unknown> = o.ready
    ? { update: { state: "ready" }, actions: [restart], notices: [] }
    : { update: { state: "offered" }, actions: [install], notices: [] };
  // `behind`: the app's own watch has not seen the offer yet.
  let latest: Record<string, unknown> = o.behind ? { actions: [], notices: [] } : first;
  // The core's record now, which `show` delivers unless a late one lags it.
  let now = first;
  const show = (q: Record<string, unknown>, late = false) => {
    if (!late) now = q;
    latest = q;
    for (const f of watchers) f(q as never);
  };
  const api: CoreUpdate = {
    latest: () => latest as never,
    read: async () => now as never,
    onRecord: (f) => (watchers.add(f), () => void watchers.delete(f)),
    send: async (call) => {
      sent.push(call);
      if (o.refuse)
        return { dryRun: false, results: [{ outcome: "refused" }], notices: [] } as never;
      if (o.lost) {
        // The core went away; a record the app reads later finds no one waiting.
        setImmediate(() => show({ update: { state: "offered" }, actions: [install], notices: [] }));
        throw new Error("The Arroxy core went away");
      }
      // The Install clears the last download's notice (front.ts, updateNotDownloaded).
      latest = { ...latest, notices: [] };
      const failed = {
        update: { state: "offered" },
        actions: [install],
        notices: [
          {
            code: "update_not_downloaded",
            message: "Arroxy 1.2.0 didn't download: the file didn't match the release",
          },
        ],
      };
      const before = latest;
      const downloading = {
        update: { state: "downloading", progress: { done: 1024, total: 4096 } },
        actions: [],
        notices: [],
      };
      // The core's record says downloading before it answers (update.ts, `install`).
      if (!o.fast) now = downloading;
      // A download that fails at once is on the record before the answer.
      if (o.fast) show(failed);
      else
        setImmediate(() => {
          if (o.late) show(before, true);
          show(downloading);
          if (o.stopped)
            return show({ update: { state: "offered" }, actions: [install], notices: [] });
          setImmediate(() =>
            show(o.fail ? failed : { update: { state: "ready" }, actions: [restart], notices: [] }),
          );
        });
      return { dryRun: false, results: [{ outcome: "changed" }], notices: [] } as never;
    },
  };
  const offer = (newer: Copy) => {
    install = installOf(newer.version);
    restart = restartOf(newer);
    show({ update: { state: "offered" }, actions: [install], notices: [] });
  };
  return { api, sent, offer };
};

it("sets nothing to download or install by itself, and the installer to run silently and relaunch the app", () => {
  const { au, calls } = fake();
  const u = makeUpdater(au, core(copy()).api);
  expect([au.autoDownload, au.autoInstallOnAppQuit]).toEqual([false, false]);
  expect(au.autoRunAppAfterInstall).toBe(true);
  u.quitAndInstall();
  expect(calls).toEqual(["install true true"]);
});

it("Install has the core download the release and hands the updater only the core's copy on loopback; an Install under way is joined, and asking again once ready downloads nothing", async () => {
  const c = copy();
  const k = core(c);
  const f = fake();
  const u = makeUpdater(f.au, k.api);
  await Promise.all([u.install(), u.install()]);
  await u.install();
  expect({
    sent: k.sent,
    feed: new URL(f.feedUrl()).hostname,
    fetched: f.fetched.map((b) => b.equals(c.bytes)),
    calls: f.calls,
  }).toEqual({
    sent: [{ _tag: "edit", batch: [{ patch: { update: "1.2.0" } }] }],
    feed: "127.0.0.1",
    fetched: [true],
    calls: ["check", "download"],
  });
});

it("an Install once the feed lists a newer release downloads that one, though the updater has an older one's copy", async () => {
  const k = core(copy());
  const f = fake();
  const u = makeUpdater(f.au, k.api);
  await u.install();
  const newer = copy("1.3.0");
  k.offer(newer);
  await u.install();
  expect({ sent: k.sent, calls: f.calls }).toEqual({
    sent: [
      { _tag: "edit", batch: [{ patch: { update: "1.2.0" } }] },
      { _tag: "edit", batch: [{ patch: { update: "1.3.0" } }] },
    ],
    calls: ["check", "download", "check", "download"],
  });
});

it.each([
  ["", false],
  [", then delivers a record built before the offer, after the answer", true],
])(
  "an Install a client asks for before the app's own watch has seen the offer reads the record now and downloads the release%s",
  async (_n, late) => {
    const c = copy();
    const k = core(c, { behind: true, late });
    const f = fake();
    await makeUpdater(f.au, k.api).install();
    expect({ sent: k.sent, fetched: f.fetched.map((b) => b.equals(c.bytes)) }).toEqual({
      sent: [{ _tag: "edit", batch: [{ patch: { update: "1.2.0" } }] }],
      fetched: [true],
    });
  },
);

it("an Install the record read now says has nothing offered fails as nothing to install, whatever the app's own watch shows", async () => {
  const k = core(copy());
  const api: CoreUpdate = { ...k.api, read: async () => ({ actions: [], notices: [] }) as never };
  await expect(makeUpdater(fake().au, api).install()).rejects.toThrow(
    "No update this app can install",
  );
  expect(k.sent).toEqual([]);
});

it("a copy another client's Install already had the core download installs with nothing sent", async () => {
  const c = copy();
  const k = core(c, { ready: true });
  const f = fake();
  const u = makeUpdater(f.au, k.api);
  await u.install();
  expect({ sent: k.sent, fetched: f.fetched.map((b) => b.equals(c.bytes)) }).toEqual({
    sent: [],
    fetched: [true],
  });
});

it("an Install the core refuses, a download that ends in the core's notice, a send that fails, or the updater failing other than on a damaged copy, fails with why and can be asked again", async () => {
  const unread = makeUpdater(
    fake({
      downloadUpdate: async () => {
        throw new Error("connect ECONNREFUSED 127.0.0.1:1");
      },
    }).au,
    core(copy(), { ready: true }).api,
  );
  await expect(unread.install()).rejects.toThrow("connect ECONNREFUSED 127.0.0.1:1");
  const refused = makeUpdater(fake().au, core(copy(), { refuse: true }).api);
  await expect(refused.install()).rejects.toThrow("That update is no longer offered");
  const failOnce = { fail: true };
  const again = fake();
  const failing = makeUpdater(again.au, core(copy(), failOnce).api);
  await expect(failing.install()).rejects.toThrow(
    "Arroxy 1.2.0 didn't download: the file didn't match the release",
  );
  failOnce.fail = false;
  await failing.install();
  expect(again.calls).toEqual(["check", "download"]);
  const lost = makeUpdater(fake().au, core(copy(), { lost: true }).api);
  await expect(lost.install()).rejects.toThrow("The Arroxy core went away");
  await new Promise((r) => setImmediate(r));
});

it("a record from before Install's answer that still offers Install, arriving after it, leaves Install waiting until the core's copy is down, which it installs; a download another client stops fails Install as stopped", async () => {
  const c = copy();
  const f = fake();
  await makeUpdater(f.au, core(c, { late: true }).api).install();
  expect({ fetched: f.fetched.map((b) => b.equals(c.bytes)), calls: f.calls }).toEqual({
    fetched: [true],
    calls: ["check", "download"],
  });
  const stopped = fake();
  await expect(
    makeUpdater(stopped.au, core(copy(), { stopped: true }).api).install(),
  ).rejects.toThrow("The update's download was stopped");
  expect(stopped.calls).toEqual([]);
});

it("a download that fails before the core publishes it downloading still fails Install with the core's notice, and Install can be asked again", async () => {
  const failing = makeUpdater(fake().au, core(copy(), { fast: true }).api);
  await expect(failing.install()).rejects.toThrow(
    "Arroxy 1.2.0 didn't download: the file didn't match the release",
  );
  await expect(failing.install()).rejects.toThrow("didn't download");
});

it("a copy damaged on disk after the core checked it fails Install, saying it is damaged and that Install downloads it again once Arroxy is reopened, and installs nothing", async () => {
  const c = copy();
  fs.writeFileSync(c.file, Buffer.alloc(c.size, 4));
  const f = fake();
  const u = makeUpdater(f.au, core(c, { ready: true }).api);
  await expect(u.install()).rejects.toThrow(
    "The downloaded update is damaged. Quit and reopen Arroxy, then Install downloads it again.",
  );
  expect(f.calls).toEqual(["check", "download"]);
});

// Hand-written, modeled on the `app-update.yml` electron-builder writes into
// a package's resources, and on where electron-updater keeps its copies and
// old Arroxy's left the installer of the release that replaced it.
it("electron-updater's own copies of the last update are removed from its cache folder on each OS, and on Windows old Arroxy's, and nothing else", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-updater-cache-"));
  dirs.push(root);
  const config = (name: string) => {
    const file = path.join(root, "app-update.yml");
    fs.writeFileSync(
      file,
      `provider: generic\nurl: https://example.invalid/feed\nupdaterCacheDirName: ${name}\n`,
    );
    return file;
  };
  // A cache folder as electron-updater leaves it after installing 1.2.0.
  const seed = (cache: string) => {
    fs.mkdirSync(path.join(cache, "arroxy-app-updater", "pending"), { recursive: true });
    fs.writeFileSync(
      path.join(cache, "arroxy-app-updater", "pending", "Arroxy-Setup-1.2.0.exe"),
      "x",
    );
    fs.writeFileSync(path.join(cache, "arroxy-app-updater", "installer.exe"), "x");
    fs.mkdirSync(path.join(cache, "arroxy-updater", "pending"), { recursive: true });
    fs.writeFileSync(
      path.join(cache, "arroxy-updater", "pending", "Arroxy-win-x64-Setup.exe"),
      "x",
    );
    fs.writeFileSync(path.join(cache, "arroxy-updater", "installer.exe"), "x");
    fs.mkdirSync(path.join(cache, "another-app"), { recursive: true });
  };
  const left = (cache: string) => fs.readdirSync(cache).sort();
  const home = path.join(root, "home");
  const win = path.join(root, "LocalAppData");
  const mac = path.join(home, "Library", "Caches");
  const linux = path.join(home, ".cache");
  const winBadName = path.join(root, "LocalAppDataBadName");
  for (const cache of [win, mac, linux, winBadName]) seed(cache);
  // Not one plain folder name: on Windows only old Arroxy's goes.
  await clearUpdaterCache(config(".."), {
    platform: "win32",
    env: { LOCALAPPDATA: winBadName },
    home,
  });
  await clearUpdaterCache(config("arroxy-app-updater"), {
    platform: "win32",
    env: { LOCALAPPDATA: win },
    home,
  });
  await clearUpdaterCache(config("arroxy-app-updater"), { platform: "darwin", env: {}, home });
  // Not one plain folder name: nothing goes.
  await clearUpdaterCache(config(".."), { platform: "linux", env: {}, home });
  const kept = left(linux);
  await clearUpdaterCache(config("arroxy-app-updater"), { platform: "linux", env: {}, home });
  expect({
    win: left(win),
    winBadName: left(winBadName),
    mac: left(mac),
    kept,
    linux: left(linux),
  }).toEqual({
    win: ["another-app"],
    winBadName: ["another-app", "arroxy-app-updater"],
    mac: ["another-app", "arroxy-updater"],
    kept: ["another-app", "arroxy-app-updater", "arroxy-updater"],
    linux: ["another-app", "arroxy-updater"],
  });
});

// electron-updater's own rule, which a newer version may change.
it("electron-updater's cache folder is where the app looks for it", () => {
  expect(updaterCacheRoot()).toBe(getAppCacheDir());
});
