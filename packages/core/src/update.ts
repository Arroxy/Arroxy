// Arroxy's own update, part of Host (ARCHITECTURE.md, Updates, "The core's
// record reports the available update to every client"): the newer
// release this install's feed lists, and how this install takes it.
//
// Two facts decide.  The install's `app-update.yml`, which the
// packager writes into its resources and its updater reads, names the feed
// Host checks first, and an install without it has no feed and is offered
// nothing; which package the install is (`@arroxy/os/installKind`) says
// how it takes what the feed lists (`How`).  Windows' installer, an
// AppImage in a folder the user can write and a Developer ID-signed macOS
// bundle moved out of its disk image update from the app, while they have
// the file to update from.  An AppImage needs its folder writable, since
// the new file is put beside the old one and takes its name, so in a folder
// the user can't write, such as `/opt`, Install would fail.  A signed bundle with the file still on its disk
// image or translocated gets the steps to move Arroxy into Applications,
// with the download link beside it for clients that predate the move,
// since the updater can't replace a read-only volume.  Scoop's install and
// the Flatpak get their manager's command, Scoop's marked to run once
// Arroxy quits, since Scoop won't replace a program that runs, which only
// the core, knowing the package, can say.  A portable, a tar.gz, an
// AppImage in a folder the user can't write, a Snap, an unsigned macOS
// build and anything that isn't a package, such as a checkout's daemon, a
// test's or a server's, get the download link: a container never updates
// itself, since only the Docker socket could, and it gives root on the
// host.
//
// Windows won't replace a program's file while it runs, so the portable
// never updates itself.  Beside the link it takes a release in one of two
// ways (`Take`): the installer, which the app runs, and Arroxy is an
// installed app from then on, on the same data folder; or the release's own
// portable file, saved in the user's Downloads folder, which the person
// opens in place of this one.
//
// Host looks at its start, about every hour and when a person asks
// (`lookNow`), on the route the user set, as it does for the tools manifest
// (looks.ts), reading the feeds in turn (ARCHITECTURE.md, Updates, "Host reads
// a list of feeds").  When a user picks Install, Host
// downloads the release file the feed that answered lists for this OS on
// that route, checks its size
// and SHA-512 and keeps it under the data folder, reporting progress, a
// route hold and, when it fails, `update_not_downloaded` on its record to
// every client; the app then installs from that copy (see
// docs/adr/0011-every-request-on-the-users-route.md).  A paused queue
// holds neither, since the user asked for the download; a route that is
// down holds both.

import { execFile } from "node:child_process";
import * as path from "node:path";
import { Deferred, Duration, Effect, Fiber, Option, Queue, Scope, Semaphore } from "effect";
import { updateHow } from "@arroxy/contract/codes";
import { canReplaceFile, FLATPAK_ID, type Install } from "@arroxy/os/installKind";
import { english } from "./english.ts";
import { DOWNLOAD_LINK, RELEASE_FEEDS } from "./feeds.ts";
import { type CurrentRoute, lookAgainAt } from "./routes.ts";
import {
  dataFolderFiles as files,
  type Files,
  type FileStat,
  type WatchDir,
  watchDir as osWatchDir,
} from "./files.ts";
import { type Agents, fetchFile, type FetchFailure, readBody, type Wanted } from "./http.ts";
import { askedGap, untilHourlyLook } from "./looks.ts";
import type { Hold } from "./model.ts";
import { randomId } from "./ids.ts";
import { numbered } from "./names.ts";
import { offeredIn, type OfferedLines, RELEASES_LIMIT, releasesBeside } from "./offered-notes.ts";
import { type Micros, now } from "./time.ts";

/** The page of `version`'s release notes, What's new. */
export const releaseNotesPage = (version: string) => `${DOWNLOAD_LINK}/tag/v${version}`;

/**
 * How this install takes an update: from the app, or the steps a person
 * takes (the contract's `updateHow`): the manager's `command`, with `quit`
 * when Arroxy quits before it runs, or the download `link`, with `move`
 * when moving Arroxy into the Applications folder makes it update from the
 * app, which outranks the link for clients that know it.
 */
export type How =
  | { readonly code: "from_app"; readonly params?: undefined }
  | {
      readonly code: "steps";
      readonly params:
        | { readonly link: string; readonly move?: true }
        | { readonly command: string; readonly quit?: true };
    };

/** A release newer than this build, and how this install takes it. */
export interface AppUpdate {
  readonly version: string;
  readonly how: How;
  /** What it brings, as its release's page says, once a look has read that page. */
  readonly notes?: OfferedLines | undefined;
  // How the portable takes it, `file` only where the feed lists one; absent
  // on every other install.
  readonly portable?: ReadonlyArray<Take>;
}

/**
 * What is downloaded of a release: the file the app installs from, or
 * Windows' portable file for the person to open.
 */
export type Take = "install" | "file";

/** What the latest look at the feeds found while no newer release is offered. */
export type UpdateCheckState = "current" | "unanswered";

/** What the handshake's `update` answers. */
export type UpdateAnswer = How | { readonly code: "up_to_date"; readonly params?: undefined };

/** How an install with no updater of its own updates: by hand. */
export const byHand: How = { code: "steps", params: { link: DOWNLOAD_LINK } };
const FEED_LIMIT = 1 << 20;
// The longest a look waits for the offered release's page before it tells of the offer without.
const NOTES_WAIT = "10 seconds";
// How long the words read there stand before a look reads them again: the page
// lists every release, hundreds of times a feed's size.  Until it has some for
// the version, which it may list a little after the feed does, it is asked at
// most this often in that time, counted anew on a new route.
const NOTES_FOR: Micros = 24 * 60 * 60 * 1_000_000;
const NOTES_TRIES = 3;

/**
 * The install's `app-update.yml`, in the app's resources beside the
 * runtime the daemon runs on, which in the app is the app's own binary:
 * `Contents/Resources` in a macOS bundle, `resources` beside it elsewhere.
 */
export const installUpdateFile = (
  execPath: string = process.execPath,
  platform: NodeJS.Platform = process.platform,
) => {
  const p = platform === "win32" ? path.win32 : path.posix;
  return platform === "darwin"
    ? p.join(p.dirname(execPath), "..", "Resources", "app-update.yml")
    : p.join(p.dirname(execPath), "resources", "app-update.yml");
};

/**
 * Whether the macOS bundle `file` sits in carries a Developer ID signature,
 * which the updater needs to replace it; `codesign` names its authority, on
 * stderr.  `codesign` is the command and its leading arguments, the system's
 * unless a test stands one in.
 */
export const developerIdSigned = (
  file: string,
  codesign: readonly [string, ...Array<string>] = ["/usr/bin/codesign"],
): Effect.Effect<boolean> =>
  Effect.callback<boolean>((resume) => {
    const bundle = path.resolve(path.dirname(file), "..", "..");
    const [command, ...leading] = codesign;
    const child = execFile(
      command,
      [...leading, "-dv", "--verbose=2", bundle],
      { timeout: 5_000 },
      (_e, _out, err) => resume(Effect.succeed(/^Authority=Developer ID Application:/m.test(err))),
    );
    return Effect.sync(() => child.kill());
  });

// The top-level `key: value` lines of the flat YAML the updater's files
// use, unquoted; nested lines are skipped.
const fieldsOf = (text: string): Record<string, string> =>
  Object.fromEntries(
    text.split(/\r?\n/).flatMap((line) => {
      const m = /^([A-Za-z][\w-]*):[ \t]*(.*?)[ \t]*$/.exec(line);
      return m === null ? [] : [[m[1]!, m[2]!.replace(/^(['"])(.*)\1$/, "$2")]];
    }),
  );

/**
 * The feed the install's `app-update.yml` names, as its folder and the
 * release file the updater reads there for this platform: `generic` and
 * `github` feeds; undefined for any other, which Host doesn't check.  A
 * `github` feed reads the newest release, never a pre-release, so it
 * offers no beta.
 */
export const feedOf = (
  config: string,
  platform: NodeJS.Platform,
  arch: string,
): { readonly folder: string; readonly file: string } | undefined => {
  const f = fieldsOf(config);
  const channel = f["channel"] || "latest";
  const suffix =
    platform === "darwin"
      ? "-mac"
      : platform === "linux"
        ? `-linux${arch === "x64" ? "" : `-${arch}`}`
        : "";
  const file = `${channel}${suffix}.yml`;
  if (f["provider"] === "generic" && f["url"])
    return { folder: new URL(f["url"].endsWith("/") ? f["url"] : `${f["url"]}/`).href, file };
  if (f["provider"] === "github" && f["owner"] && f["repo"])
    return {
      folder: `https://${f["host"] || "github.com"}/${f["owner"]}/${f["repo"]}/releases/latest/download/`,
      file,
    };
  return undefined;
};

/**
 * Where the release files of `version` are, for the feed file at `feed`.
 * GitHub's `releases/latest/download/` serves whichever release is newest
 * when a file is asked for, so a release published between a look and
 * Install would hand Install the newer release's bytes, which don't match
 * the look's size and SHA-512: its files are read from the release's own
 * tag's folder, `releases/download/v<version>/`, as electron-updater's
 * GitHub provider does.  Any other feed's files are beside it.
 */
export const releaseFolder = (feed: string, version: string): string =>
  feed.replace(/\/releases\/latest\/download\/[^/]*$/, `/releases/download/v${version}/`);

/**
 * Whether `name` is one plain path part, which a folder's path joined with
 * it can't leave: not empty, `.` or `..`, and without a separator of any OS
 * or a drive's colon.  A feed's version and file name name Install's folder
 * and copy, so a feed host could otherwise have Install write anywhere the
 * user can; the feed is the same on every OS.
 */
const isPathPart = (name: string) =>
  name !== "" && name !== "." && name !== ".." && !/[/\\:]/.test(name);

/** One file a release lists: its name beside the feed, size and SHA-512. */
export interface ReleaseFile {
  readonly name: string;
  readonly size: number;
  readonly sha512: string;
}

// The feed's `files:` list, as electron-builder writes it, or its
// `portable:` one, which our build adds (packages/shell/package/feed.ts):
// `- url:` opens an entry, its indented `sha512:` and `size:` follow.  An
// entry whose name isn't one path part is no file.
const releaseFiles = (text: string, list: "files" | "portable" = "files"): Array<ReleaseFile> => {
  const out: Array<{ name: string; size?: number; sha512?: string }> = [];
  let entry: { name: string; size?: number; sha512?: string } | undefined;
  let inFiles = false;
  for (const line of text.split(/\r?\n/)) {
    const value = (v: string) => v.trim().replace(/^(['"])(.*)\1$/, "$2");
    if (/^\S/.test(line)) {
      inFiles = line.trimEnd() === `${list}:`;
      entry = undefined;
      continue;
    }
    if (!inFiles) continue;
    const url = /^\s*-\s+url:(.*)$/.exec(line);
    if (url !== null) out.push((entry = { name: value(url[1]!) }));
    const field = /^\s+(sha512|size):(.*)$/.exec(line);
    if (field !== null && entry !== undefined)
      if (field[1] === "size") entry.size = Number(value(field[2]!));
      else entry.sha512 = value(field[2]!);
  }
  return out.flatMap((f) =>
    f.size !== undefined &&
    Number.isSafeInteger(f.size) &&
    f.size > 0 &&
    f.sha512 !== undefined &&
    isPathPart(f.name)
      ? [{ name: f.name, size: f.size, sha512: f.sha512 }]
      : [],
  );
};

/**
 * The file of a feed's release that the app's updater installs on
 * `platform` and `arch`, as electron-updater picks it: on macOS the zip
 * (Squirrel.Mac's), the one named for arm64 on arm64 and another
 * elsewhere; on Linux the AppImage; on Windows the installer.
 */
export const releaseFile = (
  feed: string,
  platform: NodeJS.Platform,
  arch: string,
): ReleaseFile | undefined => {
  const all = releaseFiles(feed);
  const ext = (e: string) => all.filter((f) => f.name.toLowerCase().endsWith(e));
  if (platform === "darwin") {
    const zips = ext(".zip");
    const arm = (f: ReleaseFile) => f.name.includes("arm64");
    return arch === "arm64" ? (zips.find(arm) ?? zips[0]) : zips.find((f) => !arm(f));
  }
  return (platform === "linux" ? ext(".appimage") : ext(".exe"))[0];
};

/** Windows' portable file of a feed's release, where the feed lists it. */
export const portableFile = (feed: string): ReleaseFile | undefined =>
  releaseFiles(feed, "portable").find((f) => f.name.toLowerCase().endsWith(".exe"));

/**
 * The name a release's portable file is saved under, its version after the
 * app's name: a release's files carry none, and the person has to tell the
 * new file from the one they started.
 */
export const savedName = (name: string, version: string) =>
  name.replace(/-|(?=\.)/, `-${version}$&`);

// Semantic versions, a pre-release below its release; `build` is whether
// it carries build metadata, which orders nothing.
const parts = (v: string) => {
  const id = "[0-9A-Za-z-]+(?:\\.[0-9A-Za-z-]+)*";
  const m = new RegExp(`^v?(\\d+)\\.(\\d+)\\.(\\d+)(?:-(${id}))?(\\+${id})?$`).exec(v);
  return m === null
    ? undefined
    : {
        core: [Number(m[1]), Number(m[2]), Number(m[3])],
        pre: m[4]?.split(".") ?? [],
        build: m[5] !== undefined,
      };
};
/**
 * Whether a feed's `version` may be offered: SemVer without build
 * metadata, which no release carries and which SemVer orders as the
 * version it builds; so it is one path part.
 */
const offerable = (version: string) => parts(version)?.build === false;
/** Whether version `a` comes after `b`; false when either isn't one. */
export const isNewerVersion = (a: string, b: string): boolean => {
  const x = parts(a);
  const y = parts(b);
  if (x === undefined || y === undefined) return false;
  for (let i = 0; i < 3; i++) if (x.core[i] !== y.core[i]) return x.core[i]! > y.core[i]!;
  if (x.pre.length === 0 || y.pre.length === 0) return x.pre.length < y.pre.length;
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i];
    const q = y.pre[i];
    if (p === q) continue;
    if (p === undefined) return false;
    if (q === undefined) return true;
    const pn = /^\d+$/.test(p);
    const qn = /^\d+$/.test(q);
    if (pn && qn) return Number(p) > Number(q);
    if (pn !== qn) return qn;
    return p > q;
  }
  return false;
};

export interface UpdateConfig {
  // The install's `app-update.yml`; `installUpdateFile()` in the daemon.
  readonly file: string;
  // Which package the install is (`@arroxy/os/installKind`).
  readonly install: Install;
  // This build's version.
  readonly version: string;
  readonly platform?: NodeJS.Platform;
  readonly arch?: string;
  // Whether a macOS install the file sits in can take the updater's
  // updates: `developerIdSigned` by default.
  readonly signed?: (file: string) => Effect.Effect<boolean>;
  // Whether the user may replace an AppImage's file, whose folder the
  // updater needs to write: `canReplaceFile` by default.
  readonly replaceable?: (file: string) => boolean;
  // Where downloaded releases are kept, one folder per version: the data
  // folder's `update`.
  readonly folder: string;
  // The user's Downloads folder, where a portable's new file is saved, read
  // when one is.
  readonly downloads?: Effect.Effect<string>;
  // The wait before a failed download's next try: a minute.
  readonly retry?: Duration.Input;
  // The OS's `watchDir` unless given.
  readonly watchDir?: WatchDir;
  // The folders a release's feed files are published to, in the order
  // they are read: `RELEASE_FEEDS` unless given.  An install whose feed is
  // one of them reads them all; any other, such as a CI or dev build's,
  // reads its own alone.
  readonly feeds?: ReadonlyArray<string>;
}

/** Why an Install's download ended without a checked copy. */
export type NotDownloaded = "fetch_failed" | "corrupt" | "not_saved";

/** Where an update stands, beyond its offer. */
export type UpdateState =
  | {
      readonly phase: "offered";
      // The last Install ended in this, at `at`, until the next one.
      readonly failed?: { readonly why: NotDownloaded; readonly at: number } | undefined;
    }
  | {
      readonly phase: "downloading";
      readonly done: number;
      readonly total: number;
      readonly hold?: Hold | undefined;
    }
  | {
      readonly phase: "ready";
      readonly file: string;
      readonly size: number;
      readonly sha512: string;
    }
  // The portable's new file, at `file` in the Downloads folder.
  | { readonly phase: "saved"; readonly file: string };

/** What `lookNow` did: `under_way`, a look goes on already; `recent`, one just ended. */
export type LookStart = "started" | "under_way" | "recent" | "no_feed";

/** What `install` did. */
export type InstallStart = "started" | "already" | "stale";

/** What `watch` needs: Host's route and agents, and who to tell. */
export interface WatchDeps {
  readonly route: CurrentRoute;
  readonly agents: Agents;
  // Host's guarded service, for the user's Downloads folder.
  readonly files: Files;
  // `current()`, `checked()`, `lookedAt()` or `state()` changed.
  readonly onChange: Effect.Effect<void>;
}

// How many numbered names a portable's new file tries in the Downloads folder.
const NAMES = 100;
// Tries of one download before Install ends in a failure: those in a row that
// brought no more of it, or those whose copy failed its check.
const TRIES = 3;
const RETRY = "1 minute";

/**
 * Host's update check.  Made from the install alone, before the daemon
 * listens, so how this install updates is known from the first hello in
 * every state; `watch` then checks the feed, which needs the route.
 */
export const makeUpdateCheck = (config: UpdateConfig) =>
  Effect.gen(function* () {
    const platform = config.platform ?? process.platform;
    const watchDir = config.watchDir ?? osWatchDir;
    const bytes = yield* Effect.orElseSucceed(files.read(config.file), () => undefined);
    const install = config.install;
    const signed = (config.signed ?? developerIdSigned)(config.file);
    const how: How =
      install.kind === "scoop"
        ? // Scoop won't replace a program that runs: Arroxy quits first.
          { code: "steps", params: { command: "scoop update arroxy", quit: true } }
        : install.kind === "flatpak"
          ? { code: "steps", params: { command: `flatpak update ${FLATPAK_ID}` } }
          : bytes === undefined
            ? byHand
            : install.kind === "installer" ||
                (install.kind === "appimage" &&
                  (config.replaceable ?? canReplaceFile)(install.file))
              ? { code: "from_app" }
              : (install.kind === "mac_app" || install.kind === "mac_not_moved") && (yield* signed)
                ? // Squirrel.Mac can't replace a bundle on a read-only volume:
                  // moved into Applications, it updates from the app.
                  install.kind === "mac_app"
                  ? { code: "from_app" }
                  : { code: "steps", params: { link: DOWNLOAD_LINK, move: true } }
                : byHand;
    const portable = install.kind === "portable";
    const arch = config.arch ?? process.arch;
    const own = bytes === undefined ? undefined : feedOf(bytes.toString("utf8"), platform, arch);
    const published = (config.feeds ?? RELEASE_FEEDS).map((f) => new URL(f).href);
    // The release file's URL in each feed Host reads, in order.
    const folders =
      own === undefined ? [] : published.includes(own.folder) ? published : [own.folder];
    const feeds = folders.map((f) => new URL(own!.file, f).href);
    // The newest version a feed listed, its text and the feed, once a
    // check read one.
    let listed: string | undefined;
    let feedText: string | undefined;
    let answered: string | undefined;
    // What the page of `version` says is new, as last read.
    let notes: { readonly version: string; readonly lines: OfferedLines } | undefined;
    // The asks of that page for `version` since `at`, whatever came of them.
    let asked:
      | { readonly version: string; readonly at: Micros; readonly tries: number }
      | undefined;
    // The latest finished look: when it ended, and whether a feed answered it,
    // with a version or with nothing for this computer; undefined before the
    // first ends.
    let looked: { readonly at: Micros; readonly answered: boolean } | undefined;
    let looking = false;
    // What the last settled look listed, once its settle ended: a look a route
    // change cut short leaves its change to the next.
    let settled: { readonly listed: string | undefined; readonly feedText: string | undefined } = {
      listed: undefined,
      feedText: undefined,
    };
    // Resolved by a route change: a look under way on the old route stops,
    // and the check looks again now. `lookSoon`, by a person's ask or by a
    // downloaded copy that failed its check: the check waiting for its next look looks now, and
    // a look under way goes on and is followed by another, so failed tries
    // never cut short the look they wait for. `downloadWake`, by a route
    // change: a download held by the route tries again.
    let wake = yield* Deferred.make<void>();
    let lookSoon = yield* Deferred.make<void>();
    let downloadWake = yield* Deferred.make<void>();
    // While `watch` runs: its route and agents, and the scope downloads run in.
    let deps: WatchDeps | undefined;
    let scope: Scope.Scope | undefined;
    // The download of `phaseVersion`, which `state()` shows while that is
    // still the offer.
    let phaseVersion: string | undefined;
    let phase: UpdateState = { phase: "offered" };
    let running: Fiber.Fiber<void> | undefined;
    // What `running` downloads.
    let taking: Take = "install";
    // Each download's number: only the latest one's end clears `running`.
    let downloads = 0;
    // Stops the download `f`, and clears it from `running`: one stopped
    // before its first step never clears itself, and Install would then
    // start nothing until a restart.
    const stop = (f: Fiber.Fiber<void>) =>
      Effect.andThen(
        Fiber.interrupt(f),
        Effect.sync(() => {
          if (running === f) running = undefined;
        }),
      );
    const set = (version: string, next: UpdateState) =>
      Effect.suspend(() => {
        phaseVersion = version;
        phase = next;
        return deps?.onChange ?? Effect.void;
      });
    const offer = () =>
      listed !== undefined && isNewerVersion(listed, config.version) ? listed : undefined;
    // `names` joined under the update folder, or undefined when one isn't a
    // path part: every path the update writes is made here.
    const inFolder = (...names: ReadonlyArray<string>) =>
      names.every(isPathPart) ? path.join(config.folder, ...names) : undefined;
    // Removes every downloaded version but `keep`, so a copy outlives
    // neither its offer nor an update that installed it.
    const prune = (keep: string | undefined) =>
      Effect.gen(function* () {
        const there = yield* Effect.orElseSucceed(files.readdir(config.folder), () => []);
        for (const v of there)
          if (v !== keep) yield* Effect.ignore(files.remove(path.join(config.folder, v)));
      });
    // How this install takes the release the feed lists, but by hand.
    const takes = (): ReadonlyArray<Take> =>
      how.code === "from_app"
        ? ["install"]
        : !portable || bytes === undefined
          ? []
          : [
              "install",
              ...(config.downloads !== undefined &&
              feedText !== undefined &&
              portableFile(feedText) !== undefined
                ? (["file"] as const)
                : []),
            ];
    const wanted = (take: Take = "install") => {
      const f =
        feedText === undefined
          ? undefined
          : take === "file"
            ? portableFile(feedText)
            : releaseFile(feedText, platform, arch);
      return f === undefined || answered === undefined || listed === undefined
        ? undefined
        : { file: f, url: new URL(f.name, releaseFolder(answered, listed)).href };
    };
    // The copy `file` of `version`, as `kept` found it on disk, is ready
    // until a change the OS reports in its folder leaves it missing or not
    // as it was, or the watch fails as its folder goes; then the update goes
    // back to Install with the copy not kept (`not_saved`), since only
    // Install makes a new one.  A change the OS never reports, such as the
    // disk corrupting it, fails the app's hand-over in electron-updater's
    // own check (the shell's updater.ts); each start hashes a kept copy
    // before calling it ready and offers Install for one that fails.
    const ready = (version: string, file: string, w: ReleaseFile, kept: FileStat) =>
      Effect.gen(function* () {
        yield* set(version, { phase: "ready", file, size: w.size, sha512: w.sha512 });
        yield* guardWith(guard(version, "ready", file, kept, w.sha512));
      });
    // The portable's new file, at `file` in the Downloads folder as `kept`
    // found it, until the person moves or deletes it: the release is then
    // offered again, which is no failure.
    const saved = (version: string, file: string, kept: FileStat) =>
      Effect.gen(function* () {
        yield* set(version, { phase: "saved", file });
        yield* guardWith(guard(version, "saved", file, kept));
      });
    // The one guard of the copy that is down, which the next replaces.
    let guarding: Fiber.Fiber<void> | undefined;
    const guardWith = (next: Effect.Effect<void>) =>
      Effect.gen(function* () {
        const before = guarding;
        guarding = scope === undefined ? undefined : yield* Effect.forkIn(next, scope);
        if (before !== undefined) yield* Fiber.interrupt(before);
      });
    // `sha512` for a copy the app will run; without it only whether the file
    // is there unchanged is looked at, since the user's Downloads folder
    // changes often and each look would read the whole file.
    const guard = (
      version: string,
      as: "ready" | "saved",
      file: string,
      kept: FileStat,
      sha512?: string,
    ) =>
      Effect.gen(function* () {
        const changed = yield* Queue.unbounded<void>();
        const look = () => void Queue.offerUnsafe(changed, undefined);
        yield* Effect.acquireRelease(
          Effect.sync(() => {
            try {
              return watchDir(path.dirname(file), look);
            } catch {
              // Its folder is gone already: the first look sees that.
              return { close: () => {} };
            }
          }),
          (watch) => Effect.sync(() => watch.close()),
        );
        const guarded = () => phaseVersion === version && phase.phase === as && phase.file === file;
        // Whether the copy is as it was kept: its size, mtime and inode,
        // and then its sha512, as a rewrite in place may keep them.
        const asKept = Effect.gen(function* () {
          const by = as === "saved" ? (deps?.files ?? files) : files;
          const st = yield* Effect.orElseSucceed(by.stat(file), () => undefined);
          if (st?.size !== kept.size || st.mtime !== kept.mtime || st.ino !== kept.ino)
            return false;
          if (sha512 === undefined) return true;
          const hash = yield* Effect.orElseSucceed(files.hash(file, "sha512"), () => "");
          return hash === sha512;
        });
        // A change before the watch began counts too, so the first look
        // reads the copy whole as well.
        for (;;) {
          if (!guarded()) return;
          const intact = yield* asKept;
          // A hash takes a while, in which the copy may stop being ready.
          if (!guarded()) return;
          if (!intact && as === "saved") return yield* set(version, { phase: "offered" });
          if (!intact) {
            yield* Effect.logWarning(`The update ${version}'s copy was removed or changed on disk`);
            return yield* set(version, {
              phase: "offered",
              failed: { why: "not_saved", at: yield* now },
            });
          }
          // A burst of changes is looked at once.
          yield* Queue.takeAll(changed);
        }
      }).pipe(Effect.scoped);
    // `file` as it lies on disk, where it is the release's `f` whole.
    const whole = (file: string, f: ReleaseFile, by: Files = files) =>
      Effect.gen(function* () {
        const st = yield* Effect.orElseSucceed(by.stat(file), () => undefined);
        if (st?.size !== f.size) return undefined;
        const hash = yield* Effect.orElseSucceed(by.hash(file, "sha512"), () => "");
        return hash === f.sha512 ? st : undefined;
      });
    // Where the portable's new file of `version` is in the Downloads folder
    // (`kept`), or the first name it may take there, which no file has.
    const placeOf = (version: string, f: ReleaseFile) =>
      Effect.gen(function* () {
        if (config.downloads === undefined || deps === undefined) return undefined;
        const theirs = deps.files;
        const folder = yield* config.downloads;
        const { name, ext } = path.parse(savedName(f.name, version));
        for (let n = 1; n <= NAMES; n++) {
          const file = path.join(folder, `${numbered(name, n)}${ext}`);
          if (!(yield* Effect.orElseSucceed(theirs.exists(file), () => false))) return { file };
          const kept = yield* whole(file, f, theirs);
          if (kept !== undefined) return { file, kept };
        }
        return undefined;
      });
    // Puts the checked file at `from` in the Downloads folder, never in
    // another file's place, and answers where; a disk's refusal fails.  Its
    // name is taken before anything can be replaced: by the link itself on
    // the same drive, and on another once a copy beside it is whole.
    const save = (from: string, version: string, f: ReleaseFile, folder: string, theirs: Files) =>
      Effect.suspend(() => {
        const beside = path.join(folder, `${randomId("arroxy")}.partial`);
        let copied = false;
        return Effect.gen(function* () {
          yield* theirs.mkdir(folder);
          for (let tries = 0; tries < NAMES; tries++) {
            const place = yield* placeOf(version, f);
            if (place === undefined) break;
            if (place.kept !== undefined) return { file: place.file, kept: place.kept };
            let put: string = copied ? "no_links" : yield* theirs.link(from, place.file);
            if (put === "no_links") {
              if (!copied) yield* theirs.copy(from, beside);
              copied = true;
              put = yield* theirs.createNew(place.file);
              if (put === "made")
                yield* theirs
                  .rename(beside, place.file)
                  .pipe(Effect.onError(() => Effect.ignore(theirs.remove(place.file))));
            }
            if (put === "taken") continue;
            if (put === "too_long") return yield* Effect.fail("its path is too long");
            const kept = yield* theirs.stat(place.file);
            if (kept === undefined) return yield* Effect.fail("the file was gone once saved");
            return { file: place.file, kept };
          }
          return yield* Effect.fail("no name is free for it");
        }).pipe(Effect.ensuring(Effect.ignore(theirs.remove(beside))));
      });
    // A copy a former start finished, which the offer still lists: ready, or
    // saved while the portable's new file is where it was put.
    const settle = Effect.gen(function* () {
      const version = offer();
      // Where the download of a version the feed no longer offers stood goes
      // with that offer, so a version offered again, as when the release
      // after it is pulled, starts from Install.  Its download and the guard
      // of its copy stop before its folder goes.
      if (phaseVersion !== version) {
        const stale = running;
        const unguarded = guarding;
        phaseVersion = undefined;
        phase = { phase: "offered" };
        guarding = undefined;
        if (stale !== undefined) yield* stop(stale);
        if (unguarded !== undefined) yield* Fiber.interrupt(unguarded);
      }
      yield* prune(version);
      const w = wanted();
      if (version === undefined || w === undefined || running !== undefined) return;
      const final = inFolder(version, w.file.name);
      const kept = final === undefined ? undefined : yield* whole(final, w.file);
      if (final !== undefined && kept !== undefined)
        return yield* ready(version, final, w.file, kept);
      const file = takes().includes("file") ? wanted("file")?.file : undefined;
      const place = file === undefined ? undefined : yield* placeOf(version, file);
      // A way the person took while the file was read goes on.
      if (place?.kept !== undefined && running === undefined)
        yield* saved(version, place.file, place.kept);
    });
    // Waits until the route is to be looked at again, or changes.
    const heldUntil = (hold: Hold, at: number) =>
      Effect.raceFirst(
        Effect.sleep(untilLook(hold, at)),
        Effect.suspend(() => Deferred.await(downloadWake)),
      );

    const download = (
      version: string,
      first: { file: ReleaseFile; url: string },
      d: WatchDeps,
      take: Take,
    ) =>
      Effect.gen(function* () {
        let w = first;
        // A disk error ends the download as a failure, like the network's.
        const notSaved = (e: unknown) =>
          Effect.gen(function* () {
            yield* Effect.logWarning(`The update ${version} couldn't be saved: ${String(e)}`);
            return yield* set(version, {
              phase: "offered",
              failed: { why: "not_saved", at: yield* now },
            });
          });
        const final = inFolder(version, w.file.name);
        if (final === undefined) return yield* notSaved("its name leaves the update folder");
        yield* prune(version);
        const unmade = yield* Effect.flip(
          files.mkdir(path.dirname(final)).pipe(Effect.as(undefined)),
        ).pipe(Effect.orElseSucceed(() => undefined));
        if (unmade !== undefined) return yield* notSaved(unmade);
        // Down already, as where the person took the release the other way since.
        const place = take === "file" ? yield* placeOf(version, w.file) : undefined;
        if (place?.kept !== undefined) return yield* saved(version, place.file, place.kept);
        const there = take === "install" ? yield* whole(final, w.file) : undefined;
        if (there !== undefined) return yield* ready(version, final, w.file, there);
        const partial = `${final}.partial`;
        let total = w.file.size;
        let done = 0;
        yield* set(version, { phase: "downloading", done, total });
        let tries = 0;
        let damaged = 0;
        // The most of the file a try has held since a copy last failed its check.
        let most = (yield* Effect.orElseSucceed(files.stat(partial), () => undefined))?.size ?? 0;
        for (;;) {
          // Each try reads the file where the offer lists it now: a look
          // since may have moved it to another feed for the same version,
          // as GitHub once it lists a release our host listed first.
          const listedNow = wanted(take);
          if (offer() === version && listedNow?.file.name === w.file.name) {
            w = listedNow;
            total = w.file.size;
          }
          const at = yield* now;
          const held = yield* d.route.gate([w.url], at);
          if (held !== undefined) {
            yield* set(version, { phase: "downloading", done, total, hold: held });
            yield* heldUntil(held, at);
            continue;
          }
          let shown = Math.floor((done * 100) / total);
          const tried = yield* Effect.flip(
            fetchFile(
              (url, headers) => Effect.mapError(d.agents.request(url, headers), (f) => f.reason),
              { url: w.url, size: total, sha512: w.file.sha512 } satisfies Wanted,
              partial,
              {
                progress: (have) => {
                  done = have;
                  const pct = Math.floor((have * 100) / total);
                  if (pct === shown) return Effect.void;
                  shown = pct;
                  return set(version, { phase: "downloading", done, total });
                },
              },
            ).pipe(Effect.as(undefined)),
          ).pipe(Effect.orElseSucceed(() => undefined));
          if (tried === undefined && take === "file") {
            const folder = config.downloads === undefined ? "" : yield* config.downloads;
            const at = yield* Effect.result(save(partial, version, w.file, folder, d.files));
            if (at._tag === "Failure") return yield* notSaved(at.failure);
            // An installer downloaded before is no longer what the person wants.
            yield* Effect.ignore(files.remove(path.dirname(final)));
            return yield* saved(version, at.success.file, at.success.kept);
          }
          if (tried === undefined) {
            const unmoved = yield* Effect.flip(
              files.rename(partial, final).pipe(Effect.as(undefined)),
            ).pipe(Effect.orElseSucceed(() => undefined));
            if (unmoved !== undefined) return yield* notSaved(unmoved);
            const kept = yield* Effect.orElseSucceed(files.stat(final), () => undefined);
            if (kept === undefined) return yield* notSaved("the copy was gone once moved");
            return yield* ready(version, final, w.file, kept);
          }
          const failure: FetchFailure = tried;
          // A full disk has nothing to wait for; another refusal of the disk's
          // may pass, as while antivirus holds the file.
          if (failure._tag === "disk" && failure.reason.includes("ENOSPC"))
            return yield* notSaved(failure.reason);
          // Counted before the route's hold, since the copy is gone by now.
          if (failure._tag === "check") {
            damaged++;
            most = 0;
            tries = 0;
          }
          const later = yield* now;
          const down = yield* d.route.downAfter([w.url], later);
          if (down !== undefined) {
            yield* set(version, { phase: "downloading", done, total, hold: down });
            yield* heldUntil(down, later);
            continue;
          }
          // A copy unlike the one listed may be a release published since
          // the look, as our host's feed, whose file names carry no
          // version, serves the newest one's: the feeds are looked at again
          // soon, and a newer offer stops this download (`settle`). The next
          // try takes the file where the latest finished look lists it; a
          // look still under way then serves only the try after.
          if (failure._tag === "check") {
            yield* Effect.logInfo(
              `A copy of the update ${version} didn't match the feed's listing (${failure.reason}): looking at the feeds again`,
            ).pipe(Effect.annotateLogs("update", "feeds"));
            yield* Deferred.succeed(lookSoon, undefined);
          } else {
            tries = done > most ? 0 : tries + 1;
            most = Math.max(most, done);
          }
          if (tries >= TRIES || damaged >= TRIES) {
            if (failure._tag === "disk") return yield* notSaved(failure.reason);
            // What went wrong, for the daemon's log; the record says it plainly.
            yield* Effect.logWarning(`The update ${version} didn't download: ${failure.reason}`);
            return yield* set(version, {
              phase: "offered",
              failed: { why: failure._tag === "check" ? "corrupt" : "fetch_failed", at: later },
            });
          }
          done = 0;
          yield* Effect.sleep(config.retry ?? RETRY);
        }
      });

    // The first of the feeds to list a version and this OS's file.  Each look logs one line: the feed that answered, if one did,
    // and each feed before it with why it was passed over, so a user's log
    // shows which feed an offer came from and why a fallback was read.
    const firstAnswer = (deps: WatchDeps) =>
      Effect.gen(function* () {
        const passed: Array<string> = [];
        // A feed that answered with nothing for this computer still says
        // no newer release is out for it.
        let reached = false;
        const look = (answered: string) =>
          Effect.logInfo([answered, ...passed.map((p) => `passed over ${p}`)].join("; ")).pipe(
            Effect.annotateLogs("update", "feeds"),
          );
        for (const url of feeds) {
          const body = yield* Effect.result(
            Effect.flatMap(
              Effect.mapError(deps.agents.request(url), (f) => f.reason),
              (res) => readBody(res, FEED_LIMIT),
            ),
          );
          if (body._tag === "Failure") {
            passed.push(`${url}: ${body.failure}`);
            continue;
          }
          const text = new TextDecoder().decode(body.success);
          const version = fieldsOf(text)["version"];
          // A page with no version, as a network's own page in place of
          // the feed, is no feed's answer.
          if (version !== undefined) reached = true;
          if (version !== undefined && offerable(version) && releaseFile(text, platform, arch)) {
            yield* look(`Update feed ${url} answered ${version}`);
            return { _tag: "listed" as const, url, text, version };
          }
          passed.push(
            `${url}: ${
              version === undefined || !offerable(version)
                ? "it lists no version Arroxy offers"
                : "it lists no file for this computer"
            }`,
          );
        }
        yield* look(
          reached ? "No update feed listed a release for this computer" : "No update feed answered",
        );
        return reached ? ({ _tag: "nothing" } as const) : undefined;
      });
    // One look at the feeds: when to look again.  Clients are told once a
    // look ends.
    const check = (deps: WatchDeps) =>
      Effect.gen(function* () {
        // From before the gate, which may ask a proxy whether it is back.
        looking = true;
        const at = yield* now;
        const held = yield* deps.route.gate(feeds, at);
        if (held !== undefined) return untilLook(held, at);
        const answer = yield* firstAnswer(deps);
        // `took` may wait on the route's probe, which a route change cuts
        // short: until it ends, the look isn't finished.
        const noted = Effect.flatMap(notesFor(deps, answer), (said) => took(deps, answer, said));
        // No answer has no page to read, and its probe may hang: a client's read never waits on it.
        const after = yield* answer === undefined ? noted : reading.withPermits(1)(noted);
        if (settled.listed !== listed || settled.feedText !== feedText) {
          const now_ = { listed, feedText };
          // A settle cut short has changed what clients see all the same, so
          // the next look settles, whatever it lists.
          settled = { listed: undefined, feedText: undefined };
          yield* settle;
          settled = now_;
        }
        // Ended and told of in one step: an ask that reads this look's time
        // is never answered as if the look still went on.
        const ended = yield* now;
        looked = { at: ended, answered: answer !== undefined };
        looking = false;
        yield* deps.onChange;
        return after;
      }).pipe(Effect.ensuring(Effect.sync(() => void (looking = false))));
    // One read of the page at a time, a look's or a client's; `reads` counts those ended.
    const reading = yield* Semaphore.make(1);
    let reads = 0;
    // `version`'s notes as its page now reads; the notes held where it doesn't answer.
    const pageNotes = (deps: WatchDeps, version: string, url: string) =>
      Effect.gen(function* () {
        const read = yield* Effect.result(
          Effect.flatMap(
            Effect.mapError(deps.agents.request(url), (f) => f.reason),
            (res) => readBody(res, RELEASES_LIMIT),
          ).pipe(Effect.timeoutOption(NOTES_WAIT)),
        );
        reads++;
        const without = (why: string) =>
          Effect.logInfo(`What's new in ${version} wasn't read from ${url}: ${why}`).pipe(
            Effect.annotateLogs("update", "notes"),
          );
        if (read._tag === "Failure") {
          yield* without(read.failure);
          return notes;
        }
        if (Option.isNone(read.success)) {
          yield* without("no answer in time");
          return notes;
        }
        const lines = offeredIn(new TextDecoder().decode(read.success.value), version);
        if (lines === undefined) yield* without("it has none for that version");
        return lines === undefined ? undefined : { version, lines };
      });
    // A client's read of the offered release's page, where no look has its
    // notes; one that waited for another's read takes what that one found.
    const readNotes = Effect.suspend(() => {
      const before = reads;
      return reading.withPermits(1)(
        Effect.gen(function* () {
          const version = offer();
          const [folder] = folders;
          if (reads !== before || deps === undefined || folder === undefined) return;
          if (version === undefined || notes?.version === version) return;
          const url = releasesBeside(folder);
          if ((yield* deps.route.gate([url], yield* now)) !== undefined) return;
          notes = yield* pageNotes(deps, version, url);
        }),
      );
    });
    // What the page of the release `answer` lists says is new, where that is
    // an update; the notes held where it isn't or the page doesn't answer.
    // Read for a new version, and again once a day (`NOTES_FOR`), since a page may be edited
    // after its release, and before anything of the look counts: an offer, its
    // notes and the end of the download it replaces come at once, so nobody can
    // install one whose look goes on.
    const notesFor = (deps: WatchDeps, answer: Effect.Success<ReturnType<typeof firstAnswer>>) =>
      Effect.gen(function* () {
        const [folder] = folders;
        if (
          answer?._tag !== "listed" ||
          folder === undefined ||
          !isNewerVersion(answer.version, config.version) ||
          lowers(answer)
        )
          return notes;
        const { version } = answer;
        const at = yield* now;
        const before =
          asked?.version === version && at >= asked.at && at - asked.at < NOTES_FOR
            ? asked
            : undefined;
        if (before !== undefined && (notes?.version === version || before.tries >= NOTES_TRIES))
          return notes;
        const url = releasesBeside(folder);
        if ((yield* deps.route.gate([url], at)) !== undefined) return notes;
        asked = { version, at: before?.at ?? at, tries: (before?.tries ?? 0) + 1 };
        return yield* pageNotes(deps, version, url);
      });
    // A feed other than the one the offer came from never lowers it: a feed
    // that lags would otherwise take back the offer, and the copy downloaded
    // for it, until the next look.
    const lowers = (answer: { readonly url: string; readonly version: string }) =>
      answer.url !== answered && listed !== undefined && isNewerVersion(listed, answer.version);
    // What one look's `answer` changes: the listing, from the feed that
    // listed a version; when to look again.
    const took = (
      deps: WatchDeps,
      answer: Effect.Success<ReturnType<typeof firstAnswer>>,
      said: typeof notes,
    ) =>
      Effect.gen(function* () {
        if (answer === undefined) {
          const later = yield* now;
          const down = yield* deps.route.downAfter(feeds, later);
          return down === undefined ? yield* untilHourlyLook : untilLook(down, later);
        }
        if (answer._tag === "nothing") return yield* untilHourlyLook;
        if (lowers(answer)) return yield* untilHourlyLook;
        answered = answer.url;
        listed = answer.version;
        feedText = answer.text;
        notes = said;
        return yield* untilHourlyLook;
      });

    return {
      /** This is Windows' portable version, which never updates itself. */
      portable,
      /** The newer release the feed lists, if any. */
      current: (): AppUpdate | undefined =>
        listed !== undefined && isNewerVersion(listed, config.version)
          ? {
              version: listed,
              how,
              ...(portable ? { portable: takes() } : {}),
              ...(notes?.version === listed ? { notes: notes.lines } : {}),
            }
          : undefined,
      /**
       * Reads the offered release's page where Arroxy holds no notes of it,
       * on the user's route and within 10 seconds.  It never fails: `current`
       * then has `notes`, or still none.
       */
      readNotes,
      /** The queue record's `updateCheck`, from the latest finished look. */
      checked: (): UpdateCheckState | undefined =>
        looked === undefined || offer() !== undefined
          ? undefined
          : looked.answered
            ? "current"
            : "unanswered",
      /** The queue record's `updateLookedAt`: when the latest finished look ended. */
      lookedAt: (): Micros | undefined => looked?.at,
      /** Whether this install reads a feed at all, so whether `lookNow` can look. */
      looks: feeds.length > 0,
      /**
       * Looks now, for a person who asks, as by opening the page that says
       * whether Arroxy is up to date.  Returns at once: what the look finds
       * comes as any other's.  However many ask, one look runs: one asked for
       * during a look is that look (`under_way`), and one asked for too soon
       * after it (`askedGap`) does nothing.  While the route is held it looks
       * once that lifts.  A dry run answers the same and starts nothing.
       */
      lookNow: (dryRun = false): Effect.Effect<LookStart> =>
        Effect.flatMap(now, (at) => {
          if (feeds.length === 0) return Effect.succeed("no_feed" as const);
          if (looking) return Effect.succeed("under_way" as const);
          // A clock set back since makes the last look no recent one.
          const since = looked === undefined ? undefined : at - looked.at;
          if (since !== undefined && since >= 0 && since < askedGap(looked!.answered))
            return Effect.succeed("recent" as const);
          const started = Effect.succeed("started" as const);
          return dryRun ? started : Effect.andThen(Deferred.succeed(lookSoon, undefined), started);
        }),
      /** What the handshake's `update` answers. */
      answer: (): UpdateAnswer =>
        looked?.answered === true && offer() === undefined ? { code: "up_to_date" } : how,
      /** Where the offer's download stands. */
      state: (): UpdateState =>
        offer() !== undefined && phaseVersion === offer() ? phase : { phase: "offered" },
      /**
       * Downloads the release of `version`, the offer's, on the route,
       * ending in `ready`; `stale` when the offer is no longer `version`,
       * this install doesn't take it so (`take`), or the feed lists no file
       * for it.  With `take` a portable's `file`, it ends in `saved`.  A
       * second call while one runs, or once its copy is down,
       * changes nothing.  A dry run answers the same and starts nothing.
       */
      install: (
        version: string,
        dryRun = false,
        take: Take = "install",
      ): Effect.Effect<InstallStart> =>
        Effect.suspend(() => {
          const w = wanted(take);
          if (
            !takes().includes(take) ||
            offer() !== version ||
            w === undefined ||
            deps === undefined ||
            scope === undefined
          )
            return Effect.succeed("stale" as const);
          // The other way waits for this one's end or Stop.
          if (phaseVersion === version && running !== undefined && taking !== take)
            return Effect.succeed("stale" as const);
          const down = take === "file" ? "saved" : "ready";
          if (phaseVersion === version && (running !== undefined || phase.phase === down))
            return Effect.succeed("already" as const);
          if (dryRun) return Effect.succeed("started" as const);
          const d = deps;
          taking = take;
          phaseVersion = version;
          phase = { phase: "downloading", done: 0, total: w.file.size };
          const mine = ++downloads;
          const ours = <A>(f: () => A) => Effect.sync(() => void (downloads === mine && f()));
          return Effect.forkIn(
            download(version, w, d, take).pipe(Effect.ensuring(ours(() => (running = undefined)))),
            scope,
          ).pipe(
            Effect.tap((f) => ours(() => (running = f))),
            Effect.as("started" as const),
          );
        }),
      /** Stops a download under way; its bytes are kept for the next Install. */
      cancel: Effect.suspend(() => {
        const f = running;
        const version = phaseVersion;
        return f === undefined || version === undefined
          ? Effect.void
          : Effect.andThen(stop(f), set(version, { phase: "offered" }));
      }),
      /**
       * Checks the feeds, if the install names one Host reads, forever.  A
       * route change stops a check still waiting on the old route and
       * looks again at once.
       */
      watch: (d: WatchDeps): Effect.Effect<void> =>
        feeds.length === 0
          ? Effect.void
          : Effect.scoped(
              Effect.gen(function* () {
                deps = d;
                scope = yield* Effect.scope;
                yield* Effect.forever(
                  Effect.gen(function* () {
                    const woken = yield* Deferred.make<void>();
                    wake = woken;
                    const soon = yield* Deferred.make<void>();
                    lookSoon = soon;
                    const after = yield* Effect.raceFirst(
                      check(d),
                      Effect.as(Deferred.await(woken), Duration.zero),
                    );
                    yield* Effect.raceFirst(
                      Effect.sleep(after),
                      Effect.raceFirst(Deferred.await(woken), Deferred.await(soon)),
                    );
                  }),
                );
              }),
            ),
      /** The route changed: look again now, and try a held download again. */
      routeChanged: Effect.suspend(() =>
        Effect.gen(function* () {
          // The new route may reach the notes the old one couldn't.
          if (asked !== undefined && notes?.version !== asked.version) asked = undefined;
          const held = downloadWake;
          downloadWake = yield* Deferred.make<void>();
          yield* Deferred.succeed(held, undefined);
          yield* Deferred.succeed(wake, undefined);
        }),
      ),
    };
  });
export type UpdateCheck = Effect.Success<ReturnType<typeof makeUpdateCheck>>;

// From `at` (in microseconds) until the route that `hold` is about is to be
// looked at again.
const untilLook = (hold: Hold, at: number) =>
  Duration.micros(BigInt(lookAgainAt(hold, at as Micros) - at));

/** The update as the queue's record and the hello carry it. */
export const offerOf = (u: AppUpdate) => ({
  version: u.version,
  how: {
    code: u.how.code,
    ...(u.how.params === undefined ? {} : { params: u.how.params }),
    message: english(updateHow[u.how.code], u.how.params),
  },
});
