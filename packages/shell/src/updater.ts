// The app's own update (ARCHITECTURE.md, Updates, "On a desktop the app
// installs an update only when the user picks Install").  Install sends
// the queue record's `update` action when nothing is down yet and follows
// the download on the record, then hands electron-updater a feed served on
// loopback that lists only the core's copy, with its automatic download
// and install-on-quit off, so it only installs that copy.  Electron-free,
// so tests drive it with a fake updater and a fake core.

import * as fs from "node:fs";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as os from "node:os";
import * as path from "node:path";
import { randomUUID } from "node:crypto";
import { Option, Schema } from "effect";
import type { WriteReport } from "@arroxy/contract/calls";
import type { Read } from "@arroxy/contract/codec";
import { actions, type notices } from "@arroxy/contract/codes";
import type { QueueRecord, updateStates } from "@arroxy/contract/records";
import { text } from "@arroxy/client/text";
import { say, translate } from "./say.ts";

/** The part of electron-updater's `AppUpdater` the shell uses. */
export interface AutoUpdater {
  autoDownload: boolean;
  autoInstallOnAppQuit: boolean;
  autoRunAppAfterInstall: boolean;
  allowDowngrade: boolean;
  checkForUpdates(): Promise<{ readonly isUpdateAvailable?: boolean } | null>;
  downloadUpdate(): Promise<unknown>;
  quitAndInstall(isSilent?: boolean, isForceRunAfter?: boolean): void;
  once(event: "error", heard: (error: Error) => void): unknown;
  setFeedURL(options: { readonly provider: "generic"; readonly url: string }): void;
}

type Queue = Read<typeof QueueRecord>;

const CopyParams = Schema.Struct(actions.restart_to_update.params);
/** What `restart_to_update` and `restart_to_install` carry: the core's checked copy. */
export type Copy = typeof CopyParams.Type;

/** The core as the updater reads and drives it. */
export interface CoreUpdate {
  // The queue's record as last seen, and each one after.  A record the
  // watch built before a call's answer can arrive after it.
  readonly latest: () => Queue | undefined;
  readonly onRecord: (cb: (queue: Queue) => void) => () => void;
  // The queue's record read now, so it is the core's after any call
  // already answered.
  readonly read: () => Promise<Queue>;
  // Sends an action's call; an `update` action's is an `edit`.
  readonly send: (call: Record<string, unknown>) => Promise<Read<typeof WriteReport>>;
}

const actionOf = (q: Queue | undefined, code: keyof typeof actions) =>
  q?.actions.find((a) => a.code === code);
// One whose params this app can't read offers it nothing.
const copyOf = (q: Queue | undefined) => {
  const a = actionOf(q, "restart_to_update") ?? actionOf(q, "restart_to_install");
  return a === undefined
    ? undefined
    : Option.getOrUndefined(Schema.decodeUnknownOption(CopyParams)(a.params));
};
const downloading: keyof typeof updateStates = "downloading";
const offered: keyof typeof updateStates = "offered";
const notDownloaded: keyof typeof notices = "update_not_downloaded";
// electron-updater's error for a file whose sha512 isn't the feed's.
const checksumMismatch = "ERR_CHECKSUM_MISMATCH";

/**
 * A feed on loopback that lists only `copy`, at a path no other program
 * guesses, until `close`: electron-updater's generic provider reads any
 * `*.yml` there as the channel's file and fetches the release beside it.
 */
export const serveCopy = (copy: Copy) =>
  new Promise<{ readonly url: string; readonly close: () => void }>((resolve, reject) => {
    const base = `/${randomUUID()}/`;
    const name = encodeURIComponent(copy.file.split(/[\\/]/).at(-1)!);
    const feed = [
      `version: ${copy.version}`,
      "files:",
      `  - url: ${name}`,
      `    sha512: ${copy.sha512}`,
      `    size: ${copy.size}`,
      `path: ${name}`,
      `sha512: ${copy.sha512}`,
      `releaseDate: '${new Date().toISOString()}'`,
      "",
    ].join("\n");
    const server = http.createServer((req, res) => {
      const at = new URL(req.url ?? "/", "http://127.0.0.1").pathname;
      if (at.startsWith(base) && at.endsWith(".yml")) return res.end(feed);
      if (at !== `${base}${name}`) return res.writeHead(404).end();
      res.writeHead(200, { "content-length": copy.size });
      fs.createReadStream(copy.file)
        .on("error", () => res.destroy())
        .pipe(res);
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () =>
      resolve({
        url: `http://127.0.0.1:${(server.address() as AddressInfo).port}${base}`,
        close: () => server.close(),
      }),
    );
  });

/**
 * The OS's cache folder, where electron-updater keeps its own (its
 * `getAppCacheDir`, which a test holds this to).
 */
export const updaterCacheRoot = (
  o: {
    readonly platform?: NodeJS.Platform;
    readonly env?: NodeJS.ProcessEnv;
    readonly home?: string;
  } = {},
) => {
  const env = o.env ?? process.env;
  const home = o.home ?? os.homedir();
  switch (o.platform ?? process.platform) {
    case "win32":
      return env["LOCALAPPDATA"] || path.join(home, "AppData", "Local");
    case "darwin":
      return path.join(home, "Library", "Caches");
    default:
      return env["XDG_CACHE_HOME"] || path.join(home, ".cache");
  }
};

// Old Arroxy's electron-updater cache folder, named after its package name
// `arroxy` (identity.ts).
const OLD_ARROXY_UPDATER = "arroxy-updater";

/**
 * Removes electron-updater's own cache folder for this install: its copy
 * of the last update it installed (`pending`) and, on Windows, the
 * installer the NSIS script keeps there for differential updates.  The
 * app installs only the core's checked copy (see docs/adr/0011-every-request-on-the-users-route.md), so both are a
 * full-size waste once that install is done.  The folder is the
 * `updaterCacheDirName` the install's `app-update.yml` names, under
 * `updaterCacheRoot`;
 * a name that isn't one plain folder name removes nothing of its own.  On
 * Windows it also removes old Arroxy's, `OLD_ARROXY_UPDATER`, which holds
 * the installer of the release that replaced it: only old Arroxy's NSIS
 * install downloaded there, and this app's installer replaces that install
 * (same app id).  On macOS old Arroxy's updater never downloaded (it
 * shipped no zip), and on Linux it moved the AppImage out of its folder
 * while an old copy may still run beside the new one, so its folder stays.  A file still in use, such as an installer
 * that just relaunched the app, stays until the next start.  Call it only
 * while no Install runs: at the app's start, once it holds the
 * single-instance lock.
 */
export const clearUpdaterCache = async (
  config: string,
  o: Parameters<typeof updaterCacheRoot>[0] = {},
) => {
  const text = await fs.promises.readFile(config, "utf8").catch(() => "");
  const name = /^updaterCacheDirName:[ \t]*['"]?([^'"\r\n]*?)['"]?[ \t]*$/m.exec(text)?.[1];
  const own = name === undefined || !/^[\w.-]+$/.test(name) || /^\.+$/.test(name) ? [] : [name];
  const old = (o.platform ?? process.platform) === "win32" ? [OLD_ARROXY_UPDATER] : [];
  await Promise.all(
    [...own, ...old].map((folder) =>
      fs.promises
        .rm(path.join(updaterCacheRoot(o), folder), { recursive: true, force: true })
        .catch(() => {}),
    ),
  );
};

export interface Updater {
  /**
   * Has the core download the offered release, unless its copy is down,
   * then hands that copy to the updater, or throws why it couldn't; every
   * client follows the download on the core's record.  A second call
   * while one runs joins it, and one while the updater has the copy the
   * record offers does nothing.
   */
  install(): Promise<void>;
  /**
   * Runs the downloaded installer silently and relaunches the app: an
   * install that starts ends this process, so an answer is always why none
   * did, as soon as the updater says so or once `within` is over.
   */
  quitAndInstall(): Promise<Error>;
}

// How long the updater has to quit the app for the installer.  Windows' and
// Linux's installers start at once.  On macOS Squirrel first copies, unpacks
// and checks the whole app, seconds on a fast Mac and minutes on a slow or
// busy one, and cutting it short would do so again at each Install; it says
// when it fails, so this ends only one that hangs.
const installerStarts = (platform: NodeJS.Platform) =>
  platform === "darwin" ? WHOLE_INSTALL : 30_000;
/** Longer than a whole install takes, for an updater that says how it ended. */
export const WHOLE_INSTALL = 8 * 60_000;

/** Sets the updater up for this app's rules and wraps it. */
export const makeUpdater = (
  au: AutoUpdater,
  core: CoreUpdate,
  serve: typeof serveCopy = serveCopy,
  platform: NodeJS.Platform = process.platform,
  within: number = installerStarts(platform),
): Updater => {
  au.autoDownload = false;
  au.autoInstallOnAppQuit = false;
  au.autoRunAppAfterInstall = true;
  au.allowDowngrade = false;
  // The version whose copy the updater has; ready only while the core's
  // record still offers that copy, so a newer release is downloaded anew.
  let handed: string | undefined;
  let running: Promise<void> | undefined;
  // The core's copy, once its download is down.
  const downloaded = (
    cancel: { stop?: (why: Error) => void; began?: () => void },
    seen: Queue | undefined,
  ) =>
    new Promise<Copy>((resolve, reject) => {
      cancel.stop = (why) => done(() => reject(why));
      let settled = false;
      let checking = false;
      let began = false;
      // The core accepted Install, so its download has begun even if it
      // failed before any record said it was downloading.
      cancel.began = () => {
        began = true;
        // A failure its record already carried, whose notice this Install cleared.
        const q = core.latest();
        if (q?.notices.some((n) => n.code === notDownloaded)) look(q);
      };
      const look = (q: Queue) => {
        const copy = copyOf(q);
        if (copy !== undefined) return done(() => resolve(copy));
        const u = q.update;
        if (u?.state === downloading) began = true;
        else if (u === undefined) notOfferedNow();
        else if (began && u.state === offered) {
          // Back to offered: the core's notice says why it failed.
          const failed = q.notices.find((n) => n.code === notDownloaded);
          if (failed !== undefined)
            done(() => reject(new Error(text(translate(), "notice", failed))));
          else stoppedNow();
        }
      };
      // Offered with no notice: a client stopped it, or the watch built this
      // record before Install's answer, when the core still offered it.  The
      // record read now, after that answer, tells which.
      const stoppedNow = () => {
        if (checking) return;
        checking = true;
        core.read().then(
          (q) => {
            checking = false;
            if (settled) return;
            if (
              copyOf(q) === undefined &&
              q.update?.state === offered &&
              !q.notices.some((n) => n.code === notDownloaded)
            )
              done(() => reject(new Error(say("update.stopped"))));
            else look(q);
          },
          (e: unknown) => done(() => reject(e instanceof Error ? e : new Error(String(e)))),
        );
      };
      // No offer on the record: it may be one the watch built before the offer
      // existed, so the record read now says whether anything is offered.
      const notOfferedNow = () => {
        if (checking) return;
        checking = true;
        core.read().then(
          (q) => {
            checking = false;
            if (settled) return;
            if (copyOf(q) === undefined && q.update === undefined)
              done(() => reject(new Error(say("update.notOffered"))));
            else look(q);
          },
          (e: unknown) => done(() => reject(e instanceof Error ? e : new Error(String(e)))),
        );
      };
      const done = (f: () => void) => {
        if (settled) return;
        settled = true;
        stop();
        f();
      };
      const stop = core.onRecord(look);
      if (seen !== undefined) look(seen);
    });
  const run = async () => {
    // The record this app's own watch has seen may lag a client that has just
    // shown the offer (a window, a command) and asks for Install, or another
    // client's Install: Install acts on the core's record read now.
    const seen = await core.read();
    let copy = copyOf(seen);
    if (copy === undefined) {
      const offer = actionOf(seen, "update");
      if (offer?.call === undefined) throw new Error(say("update.nothingToInstall"));
      const cancel: { stop?: (why: Error) => void; began?: () => void } = {};
      const waited = downloaded(cancel, seen);
      // A send that fails stops the wait, so no record rejects it unheard.
      waited.catch(() => {});
      const sent = await core.send(offer.call).catch((e: unknown) => {
        cancel.stop?.(e instanceof Error ? e : new Error(String(e)));
        throw e;
      });
      if (sent.results[0]?.outcome === "refused")
        cancel.stop?.(new Error(say("update.notOffered")));
      else cancel.began?.();
      copy = await waited;
    }
    const feed = await serve(copy);
    try {
      au.setFeedURL({ provider: "generic", url: feed.url });
      const found = await au.checkForUpdates();
      if (found?.isUpdateAvailable !== true) throw new Error(say("update.noNewer"));
      await au.downloadUpdate().catch((e: unknown) => {
        // The copy changed on disk in a way the core's guard missed: the
        // next start's hash of it offers Install again (core's update.ts).
        if ((e as { code?: unknown } | null)?.code === checksumMismatch)
          throw new Error(say("update.damaged"));
        throw e;
      });
    } finally {
      feed.close();
    }
    handed = copy.version;
  };
  return {
    install: () =>
      handed !== undefined && handed === copyOf(core.latest())?.version
        ? Promise.resolve()
        : (running ??= run().finally(() => (running = undefined))),
    quitAndInstall: () =>
      new Promise((resolve) => {
        const failed = (e: unknown) => {
          clearTimeout(late);
          resolve(e instanceof Error ? e : new Error(String(e)));
        };
        const late = setTimeout(() => failed("the installer didn't start in time"), within);
        au.once("error", failed);
        try {
          au.quitAndInstall(true, true);
        } catch (e) {
          failed(e);
        }
      }),
  };
};
