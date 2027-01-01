// Host's tools: one signed manifest for every tool and model Host
// installs, and the sites Arroxy refuses
// (docs/adr/0012-tools-pinned-by-a-signed-list.md): yt-dlp, gallery-dl,
// BgUtils, FFmpeg, aria2-next, `vibe-server` and the models, naming each one's
// versions and checksums, signed by Arroxy and checked with a key built
// into the app (manifest.ts).  Sites reads the refused sites from it
// (`refuses`; ARCHITECTURE.md, Engines, "The core refuses the sites its
// manifest names"), and Host the places where usage reports ask first
// beyond those the core is built with (`consentRegions`).  Each build
// ships its release's manifest, so a first start offline knows what to
// install and what to refuse.  A fetched manifest replaces it only when
// newer by sequence and unexpired, and while a newer listed version can't
// be fetched, the newest installed version still listed runs.
//
// Arroxy serves each tool and platform as one `.tar.br` holding exactly
// the files it runs, which Host unpacks with `node:zlib` and a tar reader
// of its own (manifest's tar.ts), from the hosts the list names, which
// nothing trusts (manifest.ts, `hosts`).
// From them Host fetches the next list and each build in turn, a build's
// own `url` first, then its file on each host, so moving hosts is a list
// update, never a release.  It looks for a newer list at its start, about
// every hour while it runs, each install at times of its own, and when asked
// (`lookForNewerTools`).  A look reads each host's signature first, some 90 bytes,
// and the list only where that isn't the signature of the one in force, so
// an unchanged list costs its hosts next to nothing.  Any network failure of a setup leaves
// its build unserved, so when every host fails a second try in a row and
// no version runs, the tool is unreachable, with the install of the
// user's own (found-tools.ts); never on the first, so one passing outage
// or server error offers no install.
//
// All its state is on disk or rebuilt from it, so no table holds it:
//
//   <tools>/manifest.signed.json   the last good manifest fetched, with its signature
//   <tools>/<tool>/<version>/      an installed version, renamed in whole,
//                                  with the size and mtime of every file
//   <tools>/.partial/<sha256>      a download in progress, resumed by Range
//   <tools>/.tmp-*                 an unpack in progress, deleted at start
//
// `ensureTool` is the one question a step asks: the newest listed version,
// ready, or the hold to wait on while Host sets it up.  Each attempt, a
// resumed one included, starts on the newest listed version, the hold
// showing the setup's progress and never the tool's name, and a warm tool
// takes a newer one between attempts.  A tool that works keeps working:
// while the newest version can't be readied, retrying or failed, the
// newest installed version still listed answers.  An old version is
// deleted once a newer one is ready and nothing runs from it (`inUse`).
// Every hold and failure carries the key `tool:<tool>`, which Host emits
// when a setup ends or fails.
//
// Host also sets up ahead (`setUpAhead`), at each start and as soon as the
// manifest names a newer version, the newest listed version of every tool
// the core's downloads may run, which their engines declare: every
// downloader's and the site-proof minter's, since a link, which picks its
// downloader, comes only with an add, and Media's FFmpeg, which every
// video, audio or picture pass runs; a tool no engine declares waits for a
// step to ask.  A version set up ahead that is found broken at rest,
// removed or changed, is set up again, or told blocked or changed, as a
// step's ask would find it.  It downloads nothing no step waits for while
// the daemon forbids it (`allowUnasked`; ARCHITECTURE.md, Subprocesses and
// files, "While the queue is paused").
//
// A download no source answered at all holds its steps `no_connection`
// and shows its tool offline, retrying on the same backoff as a failed
// one; one a source answered without serving it, as when a build is
// withdrawn, holds `tool_retry`, since the computer isn't offline.  A
// version whose file is changed, as by a person's own edit, is set up
// again, until a third change within a day of the first fails it as
// changed, blaming nothing; one whose file is removed, or can't be read,
// again within a day of being set up again, as antivirus quarantine does,
// is blocked, and so is one found broken right after its own setup.
// Either names the tools folder, which an antivirus exclusion takes, with
// Show folder, which the desktop app opens and other clients print.  A
// failure only a person can fix (blocked, changed, damaged five times in a
// row, no build for this computer) is a notice on the core's record with
// its fix (`notices`), told at once whether or not a step waits, and
// marked as needing a person, which the desktop app also notifies, while
// no older version of the tool works; a task that failed on it offers Set
// up again and Retry in one edit.
//
// Why: a download rarely waits for a tool, and the first one never
// surprises the user with a setup it didn't expect; a fix in a new release
// reaches a retried or resumed task without the next download waiting for
// it; only a release Arroxy tested and signed ever runs unless the user
// picks their own; and a fix to a tool ships without an Arroxy release.
//
// The JS runtime is the daemon's own binary in Node mode and is never
// downloaded.

import * as crypto from "node:crypto";
import * as path from "node:path";
import { Duration, Effect, Fiber, type Scope, Semaphore } from "effect";
import type { ToolName, ToolRef } from "@arroxy/engine/values";
import {
  type Build,
  buildSources,
  buildsFor,
  DIR,
  decodeList,
  droppedPlaces,
  forCore,
  isExpired,
  isNewer,
  listSources,
  refuses,
  type Platform,
  readVersion,
  thisPlatform,
  type Manifest,
  type Verdict,
} from "@arroxy/manifest/manifest";
import { verify } from "@arroxy/manifest/sign";
import { unpackTarBr } from "@arroxy/manifest/tar";
import { unpackedSize } from "@arroxy/manifest/unpackedSize";
import type { noInstallReasons } from "@arroxy/contract/outcomes";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { ownToolWords } from "@arroxy/contract/values";
import type { Failed, Hold, Progress } from "./model.ts";
import { type CurrentRoute, lookAgainAt } from "./routes.ts";
import { now, type Micros } from "./time.ts";
import { dataFolderFiles as files, type FileStat, type Files } from "./files.ts";
import { makeAgents, readBody } from "./http.ts";
import { askedGap, untilHourlyLook } from "./looks.ts";

export interface SignedList {
  readonly list: Uint8Array;
  readonly signature: Uint8Array;
}

export interface ToolsConfig {
  readonly folder: string; // <data>/tools
  readonly builtIn: SignedList; // the list this build shipped with
  readonly publicKey: string; // PEM; the key built into the build
  readonly platform?: Platform; // this machine's by default
  readonly version?: string; // the Arroxy that runs, `APP_VERSION` by default
}

export interface ToolsDeps {
  // The route Host's own downloads go out on, and whether it answers:
  // a setup or a manifest fetch on one found down waits for it.
  readonly route: CurrentRoute;
  // Whether a ready step waits on `tool:<tool>`; Host downloads a tool no
  // step waits for only as a setup ahead (`setUpAhead`).
  readonly wanted: (tool: ToolName) => Effect.Effect<boolean>;
  // The core's stamp time (clock.ts), which Try now's `tryAt` is read on.
  readonly stamp: Effect.Effect<Micros, unknown>;
  readonly onKey: (key: string) => Effect.Effect<void>;
  // `tools()` or `notices` changed, progress included.
  readonly onChange?: Effect.Effect<void>;
  // A tool's setup moved on by a percent: the steps held on it show it
  // (`progress`).
  readonly onProgress?: (tool: ToolName) => Effect.Effect<void>;
  // A newer manifest changed the sites `refuses` names, the downloaders' order
  // at a site, or a tool's newest version.
  readonly onRefused?: Effect.Effect<void>;
  // A newer manifest changed the places where usage reports ask first
  // (`consentRegions`), which may change what the setting ships as.
  readonly onConsentPlaces?: Effect.Effect<void>;
  // Each setup that downloads, as it starts and as it ends (usage
  // reports, reports.ts): in a fiber of its own, so no setup waits for
  // it, except as the core stops (`quit`), when it is awaited.
  readonly onSetup?: (report: SetupReport) => Effect.Effect<void>;
  // A tool's download failed twice in a row for want of a server.
  readonly onUnreachable?: Effect.Effect<void>;
}

// What one setup that downloads did, in raw facts.  A setup is one
// version's, from its first download to its end: `ok`, `failed` for good,
// `stopped` (no step wants it any more, or a newer version replaced it)
// or `quit` (the core stopped first); `started` as its first download
// begins.
export interface SetupReport {
  readonly tool: ToolName;
  readonly version: string;
  // `update` when another version of the tool was set up as it began.
  readonly kind: "first" | "update";
  readonly tries: number; // its downloads so far
  readonly outcome: "started" | "ok" | "failed" | "stopped" | "quit";
  readonly elapsed: Micros; // since its first download began
  // Where the list in force came from: the build, the tools folder, or a
  // fetch since this start.
  readonly manifest: "built_in" | "stored" | "fetched";
  // Its largest download: the bytes from the response to the last chunk,
  // and the time they took.
  readonly transfer?: { readonly bytes: number; readonly micros: Micros };
  readonly firstFailure?: FailureKind; // its first failed download's
  // Its last failed download's error as the OS or the server worded it,
  // for the diagnostics record alone: it may name the user's folders.
  readonly error?: string;
}

export type Readied =
  | { readonly _tag: "ready"; readonly ref: ToolRef }
  | { readonly _tag: "hold"; readonly hold: Hold }
  | { readonly _tag: "failed"; readonly failure: ToolFailure };

// The failures a tool's readying ends in, which only a person gets past.
export type ToolFailure = Extract<
  Failed,
  {
    readonly code:
      | "tool_check_failed"
      | "tool_blocked"
      | "tool_changed"
      | "no_tool_for_platform"
      | "own_tool_missing";
  }
>;

// `setting_up`: no version of it is ready yet; `updating`: an older one
// runs while the newest is set up.  `update_held` and `setup_held`: Host
// may not download it now (`allowUnasked`), with an older version ready
// or none.  `offline`: its download got no answer, and it tries again.
export type ToolState =
  | "ready"
  | "update_held"
  | "setup_held"
  | "setting_up"
  | "updating"
  | "offline"
  | "missing"
  | "failed";
// As the contract's `ToolRow`.  `path`'s `version` is the one the
// user's own file says it is (found-tools.ts).
export interface ToolRow {
  readonly tool: string;
  readonly version?: string;
  readonly newest?: string;
  readonly state: ToolState;
  readonly progress?: Progress;
  readonly path?: string;
}

// The core record's notices about the list and the tools: a list refused
// or stale, and a tool that can't be set up, which needs a person while no
// version of it works (`needsPerson`).  `at`: since when.
export interface ToolsNotice {
  readonly id: string; // the same while it stands, whoever reads it
  readonly code:
    | "manifest_rejected"
    | "manifest_stale"
    | "tool_blocked"
    | "tool_changed"
    | "tool_check_failed"
    | "no_tool_for_platform"
    | "tool_unreachable"
    | "tool_no_room";
  readonly params: { readonly [k: string]: unknown };
  // The tool it is about.
  readonly tool?: string;
  readonly at: Micros;
  readonly needsPerson?: true;
  // On a tool no user may run their own of, with no build for this
  // computer: why the core offers no Install.
  readonly noInstall?: keyof typeof noInstallReasons;
  // Set up again: forgets the tool's failures and sets it up again.
  readonly fix?: { readonly retryTool: string };
  // A folder a person must reach, as an antivirus exclusion's.
  readonly show?: string;
  // A setting a person may need to change: the route, for a download
  // that got no answer, which a VPN or proxy may be needed for.
  readonly showSetting?: "route";
  // The address that gave no answer, which a proxy found is tried with.
  readonly unanswered?: string;
}

export const toolKey = (tool: string) => `tool:${tool}`;

// The tools a user may run their own file of, each the `tools.<tool>`
// setting's: those Homebrew, WinGet or their own projects ship.
export const ownToolNames = ["yt-dlp", "gallery-dl", "ffmpeg"] as const satisfies ReadonlyArray<
  keyof typeof ownToolWords
>;
export type OwnToolName = (typeof ownToolNames)[number];
export type OwnTools = { readonly [T in OwnToolName]?: string };
export const isOwnTool = (tool: string): tool is OwnToolName =>
  (ownToolNames as ReadonlyArray<string>).includes(tool);
// What can't run without each tool a user may not run their own of, said
// on its notice when it has no build for this computer.  Only BgUtils is
// set up ahead today, so only it can have that notice.
const ownOnly: {
  readonly [T in Exclude<ToolName, OwnToolName>]: keyof typeof noInstallReasons | undefined;
} = {
  bgutils: "site_proofs",
  "js-runtime": undefined,
  "aria2-next": undefined,
  "vibe-server": undefined,
};

// Each tool's name for people and what it does for them, which the core
// serves and its English messages carry; records keep the key.
// Typed by `ToolName`, so a new tool can't ship unnamed.
export const toolWords: {
  readonly [T in ToolName]: { readonly name: string; readonly about: string };
} = {
  "yt-dlp": {
    name: ownToolWords["yt-dlp"],
    about: "Downloads video and sound from YouTube and many other sites",
  },
  "gallery-dl": {
    name: ownToolWords["gallery-dl"],
    about: "Downloads pictures and posts from galleries and social sites",
  },
  ffmpeg: { name: ownToolWords.ffmpeg, about: "Merges, converts and cuts video and sound" },
  "aria2-next": {
    name: "aria2-next",
    about: "Downloads large files over several connections",
  },
  bgutils: { name: "BgUtils", about: "Makes the site proofs YouTube asks for" },
  "js-runtime": {
    name: "JavaScript runtime",
    about: "Runs the scripts YouTube's player and site proofs need",
  },
  "vibe-server": { name: "vibe-server", about: "Makes transcripts from speech" },
};
const isToolName = (key: string): key is ToolName => Object.hasOwn(toolWords, key);
// A tool's name for people; a key that names no tool reads as itself.
export const toolName = (key: string): string => (isToolName(key) ? toolWords[key].name : key);

// A user's own file for `tool` as it is now: the files the engines run,
// by the names they ask for (FFmpeg's `ffprobe` beside its `ffmpeg`), and
// a version that is a key of the file, so a warm tool and a fetch's data
// take a replaced file for another version; or why it can't run.  A
// volume that doesn't answer fails `Offline` (files.ts).
export type OwnLook =
  | { readonly _tag: "ready"; readonly ref: ToolRef }
  | {
      readonly _tag: "bad";
      readonly why: "missing" | "not_a_file" | "not_executable" | "relative" | "no_ffprobe";
    };
const OWN = "own:";
/** Whether a tool's version is a user's own file's, which Arroxy never updates. */
export const isOwnVersion = (version: string | undefined) => version?.startsWith(OWN) === true;
export const lookOwn = (
  on: Pick<Files, "stat" | "realpath">,
  tool: OwnToolName,
  file: string,
  platform: NodeJS.Platform = process.platform,
): Effect.Effect<OwnLook, unknown> =>
  Effect.gen(function* () {
    const bad = (why: Extract<OwnLook, { _tag: "bad" }>["why"]) => ({ _tag: "bad", why }) as const;
    if (!path.isAbsolute(file)) return bad("relative");
    const runnable = (s: FileStat | undefined) =>
      s === undefined
        ? bad("missing")
        : !s.file
          ? bad("not_a_file")
          : platform !== "win32" && (s.mode & 0o111) === 0
            ? bad("not_executable")
            : undefined;
    const s = yield* on.stat(file);
    const problem = runnable(s);
    if (problem !== undefined || s === undefined) return problem ?? bad("missing");
    const named: Record<string, string> = { [tool]: file };
    const hash = crypto
      .createHash("sha256")
      .update(`${yield* on.realpath(file)}\0${s.size}\0${s.mtime}`);
    if (tool === "ffmpeg") {
      const probe = path.join(path.dirname(file), platform === "win32" ? "ffprobe.exe" : "ffprobe");
      const p = yield* on.stat(probe);
      if (runnable(p) !== undefined || p === undefined) return bad("no_ffprobe");
      named["ffprobe"] = probe;
      hash.update(`\0${p.size}\0${p.mtime}`);
    }
    const key = hash.digest("hex").slice(0, 12);
    return {
      _tag: "ready",
      ref: { tool, version: `${OWN}${key}`, dir: path.dirname(file), files: named },
    } as const;
  });

const BACKOFFS = [5, 30, 120, 600].map((s) => s * 1_000_000);
const CHECKS = 5; // failed checks in a row before a person must act
/** The key told as a look for a newer list starts and ends, and once the next one's time is known. */
export const LOOK_KEY = "tools:look";
const LIST_LIMIT = 1 << 20;
// How long at least an old version outlives its last use, and the setup of the
// one that takes its place: whoever was answered with it just before has begun by then
// (`inUse`), and Windows has let go of its files.
const TIDY_AFTER: Micros = 60_000_000;
// Each tool's newest listed version, which a newer list changes when a
// downloader has a new one.
const newestVersions = (list: Manifest): string =>
  JSON.stringify(
    Object.entries(list.tools)
      .map(([tool, t]) => [tool, t.versions[0]?.version])
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  );
const FILES_RECORD = ".arroxy-files.json";

export const jsRuntime = (): ToolRef => ({
  tool: "js-runtime",
  version: process.version,
  dir: path.dirname(process.execPath),
  files: { node: process.execPath },
  env: { ELECTRON_RUN_AS_NODE: "1" },
});

type FailureKind = "network" | "disk" | "check" | "blocked";
// `answered`: whether any server answered at all; a download no server
// answered is what being offline looks like, one a server refused isn't.
type Failure =
  | { readonly _tag: "network"; readonly reason: string; readonly answered: boolean }
  | { readonly _tag: "disk"; readonly reason: string } // full, or a scanner holding a file
  | { readonly _tag: "check"; readonly reason: string }
  | { readonly _tag: "unwanted" }
  | { readonly _tag: "blocked" };

type SetupFailed = {
  readonly _tag: "failed";
  readonly at: Micros;
  readonly failure: Extract<
    ToolFailure,
    { readonly code: "tool_check_failed" | "tool_blocked" | "tool_changed" }
  >;
};

// A tool's setup of one version, the newest listed when a step last asked.
// A newer listed version gets a state of its own, so nothing that happened
// to an older one, a failure or a count, carries over to it.
interface Setup {
  readonly version: string;
  phase:
    | { readonly _tag: "idle" }
    | {
        readonly _tag: "running";
        readonly fiber: Fiber.Fiber<void>;
        done: number;
        readonly total: number;
      }
    // Until a step asks after `until` or Try now passes it; at `until` it
    // ends by itself, so a tool no step waits for shows as missing.  `since`
    // and `until` are on the wall clock, `stamp` the core's stamp time as it
    // began, which Try now's `tryAt` is read against (ARCHITECTURE.md,
    // Waits, "A held step is offered again").
    // `offline`: its last download got no answer.
    | {
        readonly _tag: "retry";
        readonly since: Micros;
        readonly until: Micros;
        readonly stamp: Micros;
        readonly offline: boolean;
      }
    | SetupFailed; // until a person retries
  tries: number; // failed downloads in a row, for the backoff
  // Since when, and over how many failed tries in a row, no source served
  // its build, for any network failure: unserved until one does,
  // between tries too, which `toolNotice` reads.  A check failure or any
  // other ends it, so bytes that never check fail as `tool_check_failed`.
  unserved?: { readonly since: Micros; readonly tries: number } | undefined;
  // Since when its tries have failed for want of room on the tools' drive, and
  // how many bytes the last one lacked.
  full?: { readonly since: Micros; readonly missing: number } | undefined;
  // The bytes it needs free, once a try has run out of room: until then, `leastRoom`.
  needs?: number;
  checks: number; // failed checks in a row
  // The most bytes of the build a try has held since one last ended in a failed
  // check (`download`).
  most: number;
  // When this version was last deleted to be set up again because its files went missing.
  reinstalled?: Micros | undefined;
  // The times this version was set up again because a file was changed,
  // since the first of them, within a day of which `CHANGES` fail it.
  changes?: { readonly since: Micros; count: number } | undefined;
  asked: boolean; // a step asked since the download last looked at `wanted`
  // A caller that is no step asked, which no wait keeps wanted: wanted
  // until this setup ends.
  kept?: boolean;
  // The setup's usage report (`SetupReport`), from its first download.
  report?:
    | {
        readonly kind: SetupReport["kind"];
        readonly began: Micros;
        tries: number;
        firstFailure?: FailureKind;
        error?: string;
        transfer?: { readonly bytes: number; readonly micros: Micros };
      }
    | undefined;
}
// Only from the second failed try, so one passing outage says nothing.
const unreachable = (s: Setup) => (s.unserved?.tries ?? 0) >= 2;
const idle = { _tag: "idle" } as const;

type Installed =
  | { readonly _tag: "ready"; readonly ref: ToolRef }
  | { readonly _tag: "absent" }
  // `gone`: a file it runs was removed, as antivirus quarantine does,
  // rather than changed, as a person's own edit is.
  | { readonly _tag: "broken"; readonly path: string; readonly gone: boolean };

// The list as this core runs it (`forCore`), none unless `key` signed it.
const verified = (s: SignedList, key: string, core = APP_VERSION): Manifest | undefined => {
  if (!verify(s.list, s.signature, key)) return undefined;
  const d = decodeList(s.list);
  return d._tag === "ok" ? forCore(d.list, core) : undefined;
};

// The list a build ships in `folder`: `manifest.json`, its detached signature
// `manifest.json.sig` and the public key `manifest.pub` (PEM).  Fails when a
// file can't be read or the list doesn't check, as only a broken install has.
export const readBuiltIn = (
  folder: string,
): Effect.Effect<{ readonly builtIn: SignedList; readonly publicKey: string }, unknown> =>
  Effect.gen(function* () {
    const whole = (name: string) =>
      Effect.flatMap(files.read(path.join(folder, name)), (b) =>
        b === undefined ? Effect.fail(new Error(`no ${name} in ${folder}`)) : Effect.succeed(b),
      );
    const builtIn = {
      list: yield* whole("manifest.json"),
      signature: yield* whole("manifest.json.sig"),
    };
    const publicKey = (yield* whole("manifest.pub")).toString("utf8");
    if (verified(builtIn, publicKey) === undefined)
      return yield* Effect.fail(new Error(`the manifest in ${folder} doesn't check`));
    return { builtIn, publicKey };
  });

// The list the tools folder `folder` last kept, as it was stored; none when
// there is none or it can't be read.
const readStored = (folder: string): Effect.Effect<SignedList | undefined> =>
  Effect.map(read(path.join(folder, STORED)), (raw) =>
    raw === undefined ? undefined : decodeStored(raw),
  );

// A file's bytes; none when it can't be read.
const read = (file: string) => Effect.orElseSucceed(files.read(file), () => undefined);

const sizeOf = (file: string) =>
  Effect.map(
    Effect.orElseSucceed(files.stat(file), () => undefined),
    (st) => st?.size ?? 0,
  );

// Every delete Host's tools make, of a file or a folder with all it holds,
// every unpack and every look at the room there is.  Exported for tests that
// play a disk refusing one, as Windows does a delete while a file is open or
// Defender scans it (EBUSY), and a full disk an unpack.
export const toolOps = {
  unpack: unpackTarBr,
  // A drive that reports no sizes counts as one whose room nobody knows, never as a full one.
  room: (dir: string) =>
    files.room(dir).pipe(
      Effect.map((r) => (r === "untold" ? undefined : r)),
      Effect.orElseSucceed(() => undefined),
    ),
  remove: (p: string): Effect.Effect<void, unknown> => files.remove(p),
};

// A file call's error, as a failure the setup backs off from.
const io = <A>(call: Effect.Effect<A, unknown>): Effect.Effect<A, Failure> =>
  Effect.mapError(call, disk);
const disk = (e: unknown): Failure => ({ _tag: "disk", reason: String(e) });
// Whether a disk failure is a full disk's.
const noRoom = (f: Failure) => f._tag === "disk" && /ENOSPC|EDQUOT/.test(f.reason);
const remove = (p: string) => io(Effect.suspend(() => toolOps.remove(p)));
// The room a build takes at least: its archive, and what it holds, never less.
const leastRoom = (build: Build) => 2 * build.size;
// A rename through Host's file service, its error such a failure.
const move = (from: string, to: string) => Effect.mapError(files.rename(from, to), disk);

// Files missing again within this long of being set up again are blocked,
// as antivirus quarantine does; later, they are set up once more.  And the
// window in which `CHANGES` changes of a file fail its tool.
const DAY_MICROS = 86_400_000_000;
const CHANGES = 3;

// The list and its signature, in one file written whole, so no crash leaves
// a pair that doesn't check.
const STORED = "manifest.signed.json";
const encodeStored = (s: SignedList) =>
  JSON.stringify({
    list: Buffer.from(s.list).toString("base64"),
    signature: Buffer.from(s.signature).toString("base64"),
  });
const decodeStored = (raw: Buffer): SignedList | undefined => {
  try {
    const v = JSON.parse(raw.toString("utf8")) as { list?: unknown; signature?: unknown };
    if (typeof v.list !== "string" || typeof v.signature !== "string") return undefined;
    return {
      list: new Uint8Array(Buffer.from(v.list, "base64")),
      signature: new Uint8Array(Buffer.from(v.signature, "base64")),
    };
  } catch {
    return undefined;
  }
};

// Every file and link under `dir`, by its path there as the archive and the
// list's `files` write it, with `/` on every OS, with what tells a changed
// one: size and mtime, or the link's target.
// `mtimeMs` is compared in whole milliseconds (`FileStat.mtime`), as a
// record written before kept fractions.
type FilesRecord = { [rel: string]: { size: number; mtimeMs: number } | { link: string } };
const filesOf = (dir: string): Effect.Effect<FilesRecord, unknown> =>
  Effect.gen(function* () {
    const out: FilesRecord = {};
    const walk = (rel: string): Effect.Effect<void, unknown> =>
      Effect.gen(function* () {
        for (const e of yield* files.entries(path.join(dir, rel))) {
          const r = rel === "" ? e.name : `${rel}/${e.name}`;
          const full = path.join(dir, r);
          if (e.link) out[r] = { link: yield* files.readlink(full) };
          else if (e.dir) yield* walk(r);
          else if (e.file) {
            const st = yield* files.stat(full);
            if (st !== undefined) out[r] = { size: st.size, mtimeMs: st.mtime };
          }
        }
      });
    yield* walk("");
    return out;
  });
const changedFile = (
  dir: string,
  record: FilesRecord,
): Effect.Effect<{ readonly path: string; readonly gone: boolean } | undefined> =>
  Effect.gen(function* () {
    for (const [rel, was] of Object.entries(record)) {
      const full = path.join(dir, rel);
      const st = yield* files.lstat(full);
      if (st === undefined) return { path: full, gone: true };
      if ("link" in was) {
        if (!st.link || (yield* files.readlink(full)) !== was.link)
          return { path: full, gone: false };
      } else if (!st.file || st.size !== was.size || st.mtime !== Math.trunc(was.mtimeMs))
        return { path: full, gone: false };
    }
    return undefined;
  }).pipe(Effect.orElseSucceed(() => ({ path: dir, gone: true })));

export const makeTools = (config: ToolsConfig, deps: ToolsDeps) => {
  const folder = config.folder;
  const platform = config.platform ?? thisPlatform();
  const partials = path.join(folder, ".partial");
  const builtIn = verified(config.builtIn, config.publicKey, config.version);
  if (builtIn === undefined) throw new Error("the built-in manifest doesn't check");
  // The last good list: a fetched one only while it is newer than the
  // build's, which `start` reads back from the folder.
  let list = builtIn;
  let signature = config.builtIn.signature; // the list in force's
  let source: SetupReport["manifest"] = "built_in";
  let refusing = refuses(list.refused);
  let rejected: ToolsNotice | undefined;
  const states = new Map<string, Setup>();
  const changed = deps.onChange ?? Effect.void;
  // Whether Host may download what no step waits for; until told, it may not.
  let unaskedAllowed = false;

  const agents = makeAgents(deps.route.to);
  const get = (url: string, headers: Record<string, string> = {}) =>
    Effect.mapError(agents.request(url, headers), (f): Failure => ({ _tag: "network", ...f }));

  // ---- What is installed.

  const versionDir = (tool: string, version: string) => path.join(folder, tool, version);

  // What the last look at each version found, by tool and version, which
  // the tools view reads, so no read of the view touches the disk.
  const found = new Map<string, Installed>();
  const foundOf = (tool: ToolName, version: string): Installed =>
    found.get(`${tool}\0${version}`) ?? { _tag: "absent" };
  const installed = (tool: ToolName, version: string, build: Build): Effect.Effect<Installed> =>
    Effect.tap(look(tool, version, build), (i) =>
      Effect.sync(() => void found.set(`${tool}\0${version}`, i)),
    );
  const look = (tool: ToolName, version: string, build: Build): Effect.Effect<Installed> =>
    Effect.gen(function* () {
      const dir = versionDir(tool, version);
      const raw = yield* read(path.join(dir, FILES_RECORD));
      if (raw === undefined) return { _tag: "absent" } as const;
      let record: FilesRecord;
      try {
        record = JSON.parse(raw.toString("utf8")) as FilesRecord;
      } catch {
        return { _tag: "broken", path: path.join(dir, FILES_RECORD), gone: false } as const;
      }
      const named: Record<string, string> = {};
      for (const [name, rel] of Object.entries(build.files)) {
        if (record[rel] === undefined)
          return { _tag: "broken", path: path.join(dir, rel), gone: false } as const;
        named[name] = path.join(dir, rel);
      }
      const changed = yield* changedFile(dir, record);
      if (changed !== undefined) return { _tag: "broken", ...changed } as const;
      const env =
        build.env === undefined
          ? undefined
          : Object.fromEntries(
              Object.entries(build.env).map(([k, v]) => [k, v.split(DIR).join(dir)]),
            );
      return {
        _tag: "ready",
        ref: { tool, version, dir, files: named, ...(env === undefined ? {} : { env }) },
      } as const;
    });

  // The newest installed version still listed, other than the newest listed.
  const fallbackOf = (tool: ToolName, builds: ReturnType<typeof buildsFor>) =>
    Effect.gen(function* () {
      for (const b of builds.slice(1)) {
        const i = yield* installed(tool, b.version, b.build);
        if (i._tag === "ready") return i;
      }
      return undefined;
    });

  // The tools the core's downloads may run, which Host sets up unasked
  // (`setUpAhead`); any other waits for a step to ask.
  let ahead: ReadonlySet<string> = new Set();
  let aheadSince: Micros = 0; // when it was last told

  // ---- Setting a version up: download, check, unpack, rename.

  const sha256 = (file: string) => Effect.mapError(files.hash(file), disk);

  // One source's download of `build` into `partial`, resumed where it
  // stands, and its check.
  const downloadFrom = (url: string, s: Setup, tool: ToolName, build: Build, partial: string) =>
    Effect.gen(function* () {
      let have = yield* sizeOf(partial);
      if (s.phase._tag === "running") s.phase.done = Math.min(have, build.size);
      if (have > build.size) {
        yield* remove(partial);
        have = 0;
      }
      if (have < build.size)
        yield* Effect.scoped(
          Effect.gen(function* () {
            // Opened before the request, so no byte that arrives before a cut
            // waits on it.
            const open = (append: boolean) =>
              Effect.acquireRelease(io(files.writer(partial, append)), (w) => w.close);
            let out = yield* open(have > 0);
            const res = yield* get(url, have > 0 ? { range: `bytes=${have}-` } : {});
            const range = /^bytes (\d+)-/.exec(res.header("content-range") ?? "");
            if (res.status === 200 && have > 0) {
              have = 0;
              out = yield* open(false);
            } else if (
              res.status !== 200 &&
              (res.status !== 206 || range === null || Number(range[1]) !== have)
            ) {
              yield* res.drop;
              if (res.status === 416) yield* remove(partial);
              return yield* Effect.fail<Failure>({
                _tag: "network",
                reason: `HTTP ${res.status}`,
                answered: true,
              });
            }
            const from = { at: yield* now, have };
            const measured = Effect.map(now, (at) => {
              const bytes = have - from.have;
              if (s.report !== undefined && bytes > (s.report.transfer?.bytes ?? 0))
                s.report.transfer = { bytes, micros: at - from.at };
            });
            let shown = -1;
            yield* res
              .each((chunk) =>
                Effect.gen(function* () {
                  // A tool the downloads may run is set up ahead, whoever
                  // started its setup, while Host may download unasked.
                  if (
                    !s.asked &&
                    s.kept !== true &&
                    !(ahead.has(tool) && unaskedAllowed) &&
                    !(yield* deps.wanted(tool))
                  )
                    return yield* Effect.fail<Failure>({ _tag: "unwanted" });
                  s.asked = false;
                  if (have + chunk.length > build.size)
                    return yield* Effect.fail<Failure>({ _tag: "check", reason: "too long" });
                  // A write can't be called back: one under way ends before
                  // the file is closed.
                  yield* Effect.uninterruptible(io(out.write(chunk)));
                  have += chunk.length;
                  if (s.phase._tag === "running") s.phase.done = have;
                  const pct = Math.floor((have * 100) / build.size);
                  if (pct !== shown) {
                    shown = pct;
                    yield* changed;
                    if (deps.onProgress !== undefined) yield* deps.onProgress(tool);
                  }
                }),
              )
              .pipe(
                Effect.mapError((f): Failure => ("_tag" in f ? f : { _tag: "network", ...f })),
                Effect.ensuring(measured),
              );
          }),
        );
      if (have !== build.size)
        return yield* Effect.fail<Failure>({
          _tag: "network",
          reason: "cut short",
          answered: true,
        });
      if ((yield* sha256(partial)) !== build.sha256) {
        yield* remove(partial);
        return yield* Effect.fail<Failure>({ _tag: "check", reason: "sha256" });
      }
    });

  // `build` from each of its sources in turn: hosts serve the same
  // checked bytes, so each resumes what the last one left.  A source that
  // fails or serves other bytes passes it on; one whose resume doesn't
  // check fetches it whole once more, since the bytes it resumed may be
  // another's.  The attempt fails as the sources did, on a check if any
  // served other bytes, else on the network, answered if any source was.
  // One the network cut short past every try before it is the first failure
  // of a new row, for the waits between tries and for `unserved`, so a poor
  // line that brings some of it each time never waits for long.  Bytes thrown
  // away within an attempt don't lower that mark: a host that serves wrong ones
  // and cuts the whole fetch after them would be asked for it all every 5 s.
  const download = (s: Setup, tool: ToolName, build: Build, partial: string) =>
    Effect.gen(function* () {
      let failed: Failure | undefined;
      for (const url of buildSources(list, build)) {
        const resumed = (yield* sizeOf(partial)) > 0;
        let r = yield* Effect.result(downloadFrom(url, s, tool, build, partial));
        if (r._tag === "Failure" && r.failure._tag === "check") {
          yield* remove(partial).pipe(Effect.ignore);
          if (resumed) r = yield* Effect.result(downloadFrom(url, s, tool, build, partial));
        }
        if (r._tag === "Success") return;
        const f = r.failure;
        if (f._tag !== "network" && f._tag !== "check") return yield* Effect.fail(f);
        if (failed?._tag !== "check")
          failed =
            f._tag === "network" && failed?._tag === "network"
              ? { ...f, answered: f.answered || failed.answered }
              : f;
      }
      if (failed?._tag === "network") {
        const held = yield* sizeOf(partial);
        if (held > s.most) {
          s.most = held;
          s.tries = 0;
          s.unserved = undefined;
        }
      }
      if (failed !== undefined) return yield* Effect.fail(failed);
    });

  // Fails as a full disk does while `build` has no room, before a byte of it
  // is fetched.
  const roomFor = (s: Setup, build: Build, partial: string) =>
    Effect.gen(function* () {
      const free = yield* toolOps.room(partials);
      const lacks = (s.needs ?? leastRoom(build)) - (yield* sizeOf(partial)) - (free ?? Infinity);
      if (lacks > 0)
        return yield* Effect.fail<Failure>({
          _tag: "disk",
          reason: `ENOSPC: ${lacks} bytes short`,
        });
    });
  // After a full disk: gives back the room of what was fetched, which the
  // person's downloads and the database need more, and says how much is
  // missing.  A whole archive is measured first, so it is fetched again only
  // once there is room for all it holds: a tenth over its own size, as a disk
  // gives each file whole blocks, and more after each try that lacked still more.
  const ranOut = (s: Setup, build: Build, partial: string) =>
    Effect.gen(function* () {
      if ((yield* sizeOf(partial)) === build.size) {
        const unpacked = yield* Effect.tryPromise((signal) => unpackedSize(partial, signal)).pipe(
          Effect.orElseSucceed(() => build.size),
        );
        s.needs = Math.ceil(1.1 * Math.max(build.size + unpacked, s.needs ?? 0));
      }
      yield* remove(partial).pipe(Effect.ignore);
      const needs = s.needs ?? leastRoom(build);
      const lacks = needs - ((yield* toolOps.room(partials)) ?? 0);
      s.full = {
        since: s.full?.since ?? (yield* now),
        missing: Math.max(lacks, Math.ceil(needs / 10)),
      };
    });

  // An unpack's error: a full disk's says nothing against the archive, as any
  // other does.
  const unpackError = (e: unknown): Failure => {
    const f = disk(e);
    return noRoom(f) ? f : { _tag: "check", reason: `unpack: ${String(e)}` };
  };
  const install = (tool: ToolName, version: string, build: Build, partial: string) =>
    Effect.gen(function* () {
      const tmp = yield* io(files.mkdtemp(path.join(folder, `.tmp-${tool}-`)));
      // A stopped setup stops its unpack and waits for it to settle, so
      // nothing writes into `tmp` once the setup is gone: the next start
      // deletes what it left.
      const stop = new AbortController();
      let unpacking: Promise<void> | undefined;
      const unpack = Effect.tryPromise({
        try: () => (unpacking = toolOps.unpack(partial, tmp, stop.signal)),
        catch: unpackError,
      }).pipe(
        Effect.onInterrupt(() =>
          Effect.promise(() => {
            stop.abort();
            return unpacking?.catch(() => {}) ?? Promise.resolve();
          }),
        ),
      );
      yield* unpack.pipe(
        Effect.andThen(
          io(
            Effect.gen(function* () {
              const unpacked = yield* filesOf(tmp);
              const lacking = Object.values(build.files).find((rel) => {
                const m = unpacked[rel];
                return m === undefined || "link" in m;
              });
              if (lacking === undefined)
                yield* files.write(path.join(tmp, FILES_RECORD), JSON.stringify(unpacked));
              return lacking;
            }),
          ),
        ),
        Effect.flatMap((lacking) =>
          lacking === undefined
            ? Effect.void
            : Effect.fail<Failure>({ _tag: "check", reason: `no ${lacking} in the archive` }),
        ),
        // Bytes that don't unpack are fetched again; a disk error keeps them.
        Effect.tapError((f) =>
          Effect.andThen(remove(tmp), f._tag === "check" ? remove(partial) : Effect.void).pipe(
            Effect.ignore,
          ),
        ),
      );
      const dest = versionDir(tool, version);
      yield* Effect.andThen(remove(dest), io(files.mkdir(path.dirname(dest)))).pipe(
        Effect.andThen(move(tmp, dest)),
        Effect.tapError(() => remove(tmp).pipe(Effect.ignore)),
      );
      yield* remove(partial).pipe(Effect.ignore);
      const now = yield* installed(tool, version, build);
      if (now._tag === "broken") return yield* Effect.fail<Failure>({ _tag: "blocked" });
    });

  // Backs off for `delay`, after which the backoff ends by itself.
  const backOff = (s: Setup, delay: Micros, offline = false) =>
    Effect.gen(function* () {
      const at = yield* now;
      const stamp = yield* deps.stamp.pipe(Effect.orDie);
      const retry = { _tag: "retry", since: at, until: at + delay, stamp, offline } as const;
      s.phase = retry;
      yield* Effect.forkDetach(
        Effect.andThen(
          Effect.sleep(Duration.millis(delay / 1000)),
          Effect.suspend(() => {
            if (s.phase !== retry) return Effect.void;
            s.phase = idle;
            return Effect.andThen(setUpUnasked, changed);
          }),
        ),
      );
      return retry;
    });

  // Tells `onSetup` how the setup stands; any outcome but `started` ends
  // its report.
  const tell = (s: Setup, tool: ToolName, outcome: SetupReport["outcome"]) =>
    Effect.gen(function* () {
      const r = s.report;
      if (r === undefined) return;
      if (outcome !== "started") s.report = undefined;
      if (deps.onSetup === undefined) return;
      const report: SetupReport = {
        tool,
        version: s.version,
        kind: r.kind,
        tries: r.tries,
        outcome,
        elapsed: (yield* now) - r.began,
        manifest: source,
        ...(r.transfer === undefined ? {} : { transfer: r.transfer }),
        ...(r.firstFailure === undefined ? {} : { firstFailure: r.firstFailure }),
        ...(r.error === undefined ? {} : { error: r.error }),
      };
      if (outcome === "quit") yield* deps.onSetup(report);
      else yield* Effect.forkDetach(deps.onSetup(report));
    });

  const setUp = (s: Setup, tool: ToolName, build: Build) => {
    const partial = path.join(partials, build.sha256);
    // A failed setup, not for its route: stopped as unwanted, failed for
    // good, or backed off.
    const afterFailure = (f: Failure) =>
      Effect.gen(function* () {
        if (f._tag === "unwanted") {
          s.phase = idle;
          return yield* tell(s, tool, "stopped");
        }
        const at = yield* now;
        // Any network failure leaves the build unserved, a takedown
        // or an outage alike; only one no server answered is offline.
        s.unserved =
          f._tag === "network"
            ? { since: s.unserved?.since ?? at, tries: (s.unserved?.tries ?? 0) + 1 }
            : undefined;
        if (!noRoom(f)) s.full = undefined;
        if (unreachable(s)) yield* deps.onUnreachable ?? Effect.void;
        if (f._tag === "blocked") {
          s.phase = {
            _tag: "failed",
            failure: { code: "tool_blocked", params: { tool, version: s.version, path: folder } },
            at,
          };
          return yield* tell(s, tool, "failed");
        }
        if (f._tag === "check") {
          s.checks++;
          s.most = 0;
        }
        if (s.checks >= CHECKS) {
          s.phase = {
            _tag: "failed",
            failure: { code: "tool_check_failed", params: { tool } },
            at,
          };
          return yield* tell(s, tool, "failed");
        }
        const delay = BACKOFFS[Math.min(s.tries, BACKOFFS.length - 1)] ?? 0;
        s.tries++;
        yield* backOff(s, delay, f._tag === "network" && !f.answered);
      });
    const run = Effect.gen(function* () {
      // A look that began before the last setup of this version ended can
      // find it absent after it is in place: set up already, it ends here.
      if ((yield* installed(tool, s.version, build))._tag === "ready") return;
      if (s.report === undefined) {
        const others = platform === undefined ? [] : buildsFor(list, tool, platform);
        let had = false;
        for (const b of others)
          if (
            b.version !== s.version &&
            (yield* installed(tool, b.version, b.build))._tag === "ready"
          )
            had = true;
        s.report = { kind: had ? "update" : "first", began: yield* now, tries: 1 };
        yield* tell(s, tool, "started");
      } else s.report.tries++;
      yield* io(files.mkdir(partials));
      yield* roomFor(s, build, partial).pipe(
        Effect.andThen(download(s, tool, build, partial)),
        Effect.andThen(install(tool, s.version, build, partial)),
        Effect.tapError((f) => (noRoom(f) ? ranOut(s, build, partial) : Effect.void)),
      );
    }).pipe(
      Effect.matchEffect({
        onSuccess: () =>
          Effect.andThen(
            Effect.sync(() => {
              s.tries = 0;
              s.checks = 0;
              s.most = 0;
              s.unserved = undefined;
              s.full = undefined;
              s.phase = idle;
            }),
            Effect.andThen(tidyLater(tool), tell(s, tool, "ok")),
          ),
        onFailure: (f) =>
          Effect.gen(function* () {
            if (f._tag !== "unwanted" && s.report !== undefined) {
              s.report.firstFailure ??= f._tag;
              if ("reason" in f) s.report.error = f.reason;
            }
            // A download that failed on a route found down costs no try:
            // the steps waiting for the tool hold as the route does until
            // it answers, and a setup ahead looks again meanwhile.  Asked
            // too where something answered, since a proxy that refuses the
            // account does.
            if (f._tag === "network") {
              const down = yield* deps.route.downAfter(buildSources(list, build), yield* now);
              if (down !== undefined) {
                s.phase = idle;
                return yield* unaskedAgain(down);
              }
            }
            return yield* afterFailure(f);
          }),
      }),
      Effect.ensuring(
        Effect.suspend(() => {
          s.kept = false;
          if (s.phase._tag === "running") s.phase = idle; // stopped before it ended
          return Effect.andThen(deps.onKey(toolKey(tool)), changed);
        }),
      ),
    );
    // Detached from the step that asked: every caller shares it.
    // Running from here, before any wait, so no other caller starts it again;
    // `download` reads how much a partial download holds.
    return Effect.map(Effect.forkDetach(run, { startImmediately: false }), (fiber) => {
      s.phase = { _tag: "running", fiber, done: 0, total: build.size };
    });
  };

  // Stops a running setup, and the phase with it: one stopped before its
  // first step ends without its own cleanup, which would leave the tool
  // running for good.
  const stopSetup = (s: Setup) =>
    Effect.suspend(() => {
      const stopped = s.phase;
      if (stopped._tag !== "running") return Effect.void;
      return Effect.andThen(
        Fiber.interrupt(stopped.fiber),
        Effect.sync(() => {
          if (s.phase !== stopped) return;
          s.phase = idle;
          s.kept = false;
        }),
      );
    });

  // The tool's state for `version`: a fresh one when it held an older
  // version's, whose setup stops.
  // One caller at a time looks at a tool and decides whether to start its
  // setup, so two never start one each.
  const deciding = new Map<string, Semaphore.Semaphore>();
  const oneAtATime = (tool: ToolName) => {
    let lock = deciding.get(tool);
    if (lock === undefined) deciding.set(tool, (lock = Semaphore.makeUnsafe(1)));
    return lock.withPermits(1);
  };

  const stateFor = (tool: ToolName, version: string) =>
    Effect.gen(function* () {
      const s = states.get(tool);
      if (s?.version === version) return s;
      if (s !== undefined) {
        yield* stopSetup(s);
        yield* tell(s, tool, "stopped");
      }
      const fresh: Setup = { version, phase: idle, tries: 0, checks: 0, most: 0, asked: false };
      states.set(tool, fresh);
      return fresh;
    });

  // ---- The list.

  // Whether updates may start: only inside `start`'s scope, after its
  // `clean`, which deletes every unpack folder, and once the stored list
  // is in force.
  let open = false;

  const adopt = (next: Manifest, signed: SignedList) =>
    Effect.gen(function* () {
      // A changed order or newer downloaders may change what a wait for a
      // sign-in rests on (its evidence), so Sites asks again with it, as it
      // does when the sites refused change.
      const refusedChanged =
        JSON.stringify(next.refused) !== JSON.stringify(list.refused) ||
        JSON.stringify(next.orders) !== JSON.stringify(list.orders) ||
        newestVersions(next) !== newestVersions(list);
      const refusedSites = JSON.stringify(next.refused) !== JSON.stringify(list.refused);
      const consentChanged =
        droppedPlaces(next.consentRegions, list.consentRegions).length > 0 ||
        droppedPlaces(list.consentRegions, next.consentRegions).length > 0;
      list = next;
      source = "fetched";
      if (refusedSites) refusing = refuses(next.refused);
      rejected = undefined;
      signature = signed.signature;
      // Kept in use even when it can't be stored; fetched again next start.
      const file = path.join(folder, STORED);
      yield* Effect.andThen(
        files.mkdir(folder),
        files.write(`${file}.tmp`, encodeStored(signed)),
      ).pipe(Effect.andThen(move(`${file}.tmp`, file)), Effect.ignore);
      yield* liftRetries;
      yield* setUpUnasked;
      // A list may go back to a version already there, with no setup to end.
      for (const tool of Object.keys(next.tools)) yield* tidyLater(tool as ToolName);
      if (refusedChanged && deps.onRefused !== undefined) yield* deps.onRefused;
      // A place added where reports asked no question puts the question to
      // the user, which every client reads off the core's record.
      if (consentChanged) yield* Effect.andThen(changed, deps.onConsentPlaces ?? Effect.void);
    });

  // Sets up the newest listed version of each tool the core's downloads
  // may run (`ahead`), a first setup or an update, so no step waits for
  // it; any other tool waits for a step to ask for it.  Whatever may have
  // stopped or failed such a setup runs it again.  Nothing starts while
  // Host may not download unasked, or outside `start`'s scope.
  const setUpUnasked: Effect.Effect<void> = Effect.suspend(() =>
    !open || !unaskedAllowed
      ? Effect.void
      : Effect.forEach(
          (Object.keys(list.tools) as ReadonlyArray<ToolName>).filter((t) => ahead.has(t)),
          (tool) =>
            oneAtATime(tool)(
              Effect.gen(function* () {
                const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
                const newest = builds[0];
                if (newest === undefined) return;
                const have = yield* installed(tool, newest.version, newest.build);
                if (have._tag === "ready") return;
                const s = yield* stateFor(tool, newest.version);
                if (s.phase._tag !== "idle") return;
                // Not asked here: a proxy may take seconds to stay silent,
                // and a setup that fails asks it.
                const down = yield* deps.route.known(buildSources(list, newest.build), yield* now);
                if (down !== undefined) return yield* unaskedAgain(down);
                // Removed or changed at rest, as antivirus does: set up again,
                // or told now, as a step would find it.
                if (have._tag === "broken") {
                  const cleared = yield* clearBroken(s, tool, have, yield* now);
                  if (cleared._tag !== "cleared") return;
                }
                yield* setUp(s, tool, newest.build);
                yield* changed;
              }),
            ),
          { discard: true },
        ),
  );

  // Runs `setUpUnasked` again when its route, which `down` holds, is looked at
  // again: once, however many tools wait for it.
  let unaskedWaits = false;
  const unaskedAgain = (down: Hold): Effect.Effect<void> =>
    Effect.gen(function* () {
      if (unaskedWaits) return;
      unaskedWaits = true;
      const at = yield* now;
      yield* Effect.forkDetach(
        Effect.sleep(Duration.micros(BigInt(lookAgainAt(down, at) - at))).pipe(
          Effect.andThen(Effect.sync(() => (unaskedWaits = false))),
          Effect.andThen(setUpUnasked),
        ),
      );
    });

  // Deletes a broken version so it can be set up again, or fails it
  // blocked or changed until a person retries (header).  A delete the disk
  // refuses backs off.
  const clearBroken = (s: Setup, tool: ToolName, broken: { readonly gone: boolean }, at: Micros) =>
    Effect.gen(function* () {
      // Counted once its delete went through, so a refused one counts no twice.
      const changes = broken.gone
        ? s.changes
        : s.changes !== undefined && at - s.changes.since < DAY_MICROS
          ? { since: s.changes.since, count: s.changes.count + 1 }
          : { since: at, count: 1 };
      const code = broken.gone
        ? s.reinstalled !== undefined && at - s.reinstalled < DAY_MICROS
          ? "tool_blocked"
          : undefined
        : (changes?.count ?? 0) >= CHANGES
          ? "tool_changed"
          : undefined;
      if (code !== undefined) {
        const failed: SetupFailed = {
          _tag: "failed",
          failure: { code, params: { tool, version: s.version, path: folder } },
          at,
        };
        s.phase = failed;
        yield* changed;
        return failed;
      }
      const removed = yield* Effect.exit(remove(versionDir(tool, s.version)));
      if (removed._tag === "Failure") {
        const retry = yield* backOff(s, BACKOFFS[0] ?? 0);
        yield* changed;
        return retry;
      }
      if (broken.gone) s.reinstalled = at;
      else s.changes = changes;
      return { _tag: "cleared" } as const;
    });

  // A newer list or a route lifts every tool's backoff at once.
  const liftRetries = Effect.suspend(() =>
    Effect.forEach([...states.entries()], ([tool, s]) => {
      if (s.phase._tag !== "retry") return Effect.void;
      s.phase = idle;
      s.tries = 0;
      return deps.onKey(toolKey(tool));
    }),
  );

  const fetchBytes = (url: string) =>
    Effect.flatMap(get(url), (res) =>
      Effect.mapError(readBody(res, LIST_LIMIT), (reason): Failure => ({
        _tag: "network",
        reason,
        answered: true,
      })),
    );

  // Fetches the next list once, from each host of the list in force in
  // turn, taking the first newer one; else it judges the list in
  // force if a host serves it, or else the first that checks out.  `unreachable` keeps everything as it was, and so does a
  // route found down, answered with when to look at it again, when to fetch
  // again; a refused list becomes the core record's notice until a
  // newer one is taken.  Since hosts are untrusted, a list only one host
  // signed badly is refused only when no host served a good one.
  type Refreshed = Verdict | "unreachable" | "rejected" | { readonly routeDownUntil: Micros };
  const downUntil = (h: Hold | undefined, at: Micros) =>
    h === undefined ? undefined : { routeDownUntil: lookAgainAt(h, at) };
  const refreshList: Effect.Effect<Refreshed> = Effect.gen(function* () {
    const sources = listSources(list);
    if (sources.length === 0) return "unreachable";
    const at = yield* now;
    const held = downUntil(yield* deps.route.gate(sources, at), at);
    if (held !== undefined) return held;
    let served = false; // some host served a list and its signature
    let judged: Verdict | undefined;
    for (const url of sources) {
      const signed = yield* Effect.gen(function* () {
        const theirs = yield* fetchBytes(`${url}.sig`);
        if (Buffer.from(theirs).equals(signature)) return "in force" as const;
        return { list: yield* fetchBytes(url), signature: theirs };
      }).pipe(Effect.result);
      if (signed._tag === "Failure") {
        continue;
      }
      served = true;
      // The list in force anywhere means nothing was refused.
      if (signed.success === "in force") {
        judged = "same";
        continue;
      }
      const candidate = verified(signed.success, config.publicKey, config.version);
      if (candidate === undefined) continue;
      const verdict = isNewer(candidate, list, (yield* now) / 1000);
      if (verdict === "newer") {
        yield* adopt(candidate, signed.success);
        yield* changed;
        return verdict;
      }
      if (judged === undefined || verdict === "same") judged = verdict;
    }
    // Asked too where something answered, since a proxy that refuses the
    // account does.
    if (!served) {
      const later = yield* now;
      return downUntil(yield* deps.route.downAfter(sources, later), later) ?? "unreachable";
    }
    const why = judged ?? "signature";
    if (why !== "same")
      rejected = {
        id: "manifest_rejected",
        code: "manifest_rejected",
        params: { why },
        // Told once, however many looks find the same.
        at: rejected?.params["why"] === why ? rejected.at : yield* now,
      };
    yield* changed;
    return judged ?? "rejected";
  });

  // One look at a time, whoever asked for it.
  const lookLock = Semaphore.makeUnsafe(1);
  let looking = false;
  let lastLook: Micros | undefined;
  let nextLook: Micros | undefined; // the hourly one's
  let askAgainAt: Micros = 0;
  const lookForList = lookLock.withPermit(
    Effect.suspend(() => {
      looking = true;
      return Effect.tap(Effect.andThen(deps.onKey(LOOK_KEY), refreshList), (r) =>
        Effect.map(now, (at) => {
          const unanswered = r === "unreachable" || typeof r === "object";
          lastLook = at;
          askAgainAt = at + askedGap(!unanswered);
        }),
      );
    }).pipe(Effect.ensuring(Effect.sync(() => void (looking = false)))),
  );
  // One asked for, whose end is told at once; the hourly one's is told with
  // the next one's time (`untilNextLook`).
  const lookNow = Effect.tap(lookForList, () => deps.onKey(LOOK_KEY));
  // Waits for the hourly look's time, `after` on, which `looks` says.
  const untilNextLook = (after: Micros) =>
    Effect.gen(function* () {
      nextLook = (yield* now) + after;
      yield* deps.onKey(LOOK_KEY);
      yield* Effect.sleep(Duration.micros(BigInt(after)));
      nextLook = undefined;
    });
  let running: Scope.Scope | undefined; // from start until the core stops

  // ---- Deleting what nothing will run.

  // The versions of `tool` worth keeping: the newest listed, and the newest
  // installed one still listed that checks out.
  const kept = (tool: ToolName) =>
    Effect.gen(function* () {
      const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
      const keep = new Set<string>(builds.slice(0, 1).map((b) => b.version));
      for (const b of builds)
        if ((yield* installed(tool, b.version, b.build))._tag === "ready") {
          keep.add(b.version);
          break;
        }
      return keep;
    });
  // One the disk won't read or delete, such as a version a process left by a
  // crash or antivirus holds open on Windows, waits for the next start: none
  // of it is needed, so it never fails its caller.
  const drop = (name: string) =>
    toolOps
      .remove(path.join(folder, name))
      .pipe(Effect.catch((e) => Effect.logWarning(`${name} in tools left for the next start`, e)));
  const within = (name: string) =>
    files
      .readdir(path.join(folder, name))
      .pipe(Effect.catch((e) => Effect.as(Effect.logWarning(`${name} in tools not read`, e), [])));

  // How many hold each version, by its folder's path in `folder` (`inUse`).
  const users = new Map<string, number>();
  // The tools a `tidyLater` waits to tidy, each with how often it was asked to.
  const untidy = new Map<ToolName, number>();
  // Deletes the versions of `tool` not worth keeping that nothing uses, once
  // `TIDY_AFTER` has passed with no other call for it.  Nothing while the core
  // stops: the next start does it (`clean`).
  const tidyLater = (tool: ToolName): Effect.Effect<void> =>
    Effect.suspend(() => {
      if (running === undefined) return Effect.void;
      const asked = untidy.get(tool);
      untidy.set(tool, (asked ?? 0) + 1);
      if (asked !== undefined) return Effect.void;
      const quiet = Effect.gen(function* () {
        for (let seen = 0; seen !== untidy.get(tool);) {
          seen = untidy.get(tool) ?? 0;
          yield* Effect.sleep(Duration.micros(BigInt(TIDY_AFTER)));
        }
      }).pipe(Effect.ensuring(Effect.sync(() => void untidy.delete(tool))));
      const tidy = oneAtATime(tool)(
        Effect.gen(function* () {
          const keep = yield* kept(tool);
          for (const version of yield* within(tool)) {
            const name = path.join(tool, version);
            if (keep.has(version) || users.has(name)) continue;
            found.delete(`${tool}\0${version}`);
            yield* drop(name);
          }
        }),
      );
      return Effect.asVoid(Effect.forkIn(Effect.andThen(quiet, tidy), running));
    });

  // At start: deletes unpacks cut short, partial downloads no listed build
  // names, and every version not worth keeping.
  // A tools folder that can't be read itself fails the start, which says so:
  // no tool could be set up there.
  const clean = Effect.gen(function* () {
    const shas = new Set<string>();
    const keep = new Set<string>();
    for (const tool of Object.keys(list.tools)) {
      const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
      for (const b of builds) shas.add(b.build.sha256);
      for (const v of yield* kept(tool as ToolName)) keep.add(path.join(tool, v));
    }
    for (const entry of yield* files.entries(folder)) {
      if (entry.name.startsWith(".tmp-")) yield* drop(entry.name);
      else if (entry.name === ".partial") {
        for (const p of yield* within(entry.name))
          if (!shas.has(p)) yield* drop(path.join(entry.name, p));
      } else if (entry.dir && !entry.name.startsWith("."))
        for (const v of yield* within(entry.name))
          if (!keep.has(path.join(entry.name, v))) yield* drop(path.join(entry.name, v));
    }
  }).pipe(Effect.orDie);

  // `ensureTool`'s look and decision for a tool other than the JS runtime,
  // made under the tool's lock (`oneAtATime`).
  const decide = (
    tool: ToolName,
    at: Micros,
    tryAt: Micros | undefined,
    opts: { readonly outsideSteps?: true },
  ): Effect.Effect<Readied> =>
    Effect.gen(function* () {
      const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
      const newest = builds[0];
      if (newest === undefined)
        return {
          _tag: "failed",
          failure: { code: "no_tool_for_platform", params: { tool } },
        } as const;
      const s = yield* stateFor(tool, newest.version);
      s.asked = true;
      const have = yield* installed(tool, newest.version, newest.build);
      if (have._tag === "ready") return have;
      if (opts.outsideSteps === true) s.kept = true;
      const fallback = fallbackOf(tool, builds);
      const failed = (f: SetupFailed) =>
        Effect.map(fallback, (r): Readied => r ?? { _tag: "failed", failure: f.failure });
      // A backoff after a download that got no answer is `no_connection`.
      const hold = (
        code: "tool_setup" | "tool_retry" | "no_connection",
        retry?: { readonly since: Micros; readonly until: Micros },
      ) =>
        ({
          _tag: "hold",
          hold: {
            code,
            params: { tool },
            since: retry?.since ?? at,
            ...(retry === undefined ? {} : { until: retry.until }),
            keys: [toolKey(tool)],
            startNow: false,
            tryNow: code !== "tool_setup",
          },
        }) as const;
      if (s.phase._tag === "failed") return yield* failed(s.phase);
      if (s.phase._tag === "retry") {
        const passed = tryAt !== undefined && tryAt > s.phase.stamp;
        if (at < s.phase.until && !passed)
          return (
            (yield* fallback) ?? hold(s.phase.offline ? "no_connection" : "tool_retry", s.phase)
          );
      }
      // Each attempt starts on the newest listed version: the step waits
      // for it, and falls back only once it has failed.
      if (s.phase._tag !== "running") {
        // No setup starts on a route found down: the step holds as the route
        // does, which lifts once it answers, or once the tool is there another
        // way, as when the user sets their own.
        const down = yield* deps.route.gate(buildSources(list, newest.build), at, tryAt);
        if (down !== undefined)
          return (
            (yield* fallback) ??
            ({ _tag: "hold", hold: { ...down, keys: [...down.keys, toolKey(tool)] } } as const)
          );
        if (have._tag === "broken") {
          const cleared = yield* clearBroken(s, tool, have, at);
          if (cleared._tag === "failed") return yield* failed(cleared);
          if (cleared._tag === "retry") return (yield* fallback) ?? hold("tool_retry", cleared);
        }
        yield* setUp(s, tool, newest.build);
        yield* changed;
      }
      return hold("tool_setup");
    });

  const sourceOf = (tool: ToolName): string | undefined =>
    platform === undefined
      ? undefined
      : buildsFor(list, tool, platform).flatMap((b) => buildSources(list, b.build))[0];
  // The core record's notice about a tool the list names, if any:
  // its newest version failed, which needs a person while no older one
  // works; it has no build for this computer while the downloads may run
  // it, saying, of a tool no user may run their own of, what can't run
  // without it (`ownOnly`); its drive is full, which only a person can change;
  // or no version runs and no source served its
  // build a second try in a row, which Arroxy tries again by itself.  `stuck`: no version of it
  // runs, which every tool `stuck` reads as stuck has, with this notice.
  const toolNotice = (
    tool: ToolName,
  ): { readonly notice: ToolsNotice; readonly stuck: boolean } | undefined => {
    const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
    const newest = builds[0];
    if (newest === undefined)
      return ahead.has(tool)
        ? {
            notice: {
              id: `no_tool_for_platform:${tool}`,
              code: "no_tool_for_platform",
              params: { tool },
              tool,
              at: aheadSince,
              needsPerson: true,
              ...(isOwnTool(tool) || ownOnly[tool] === undefined
                ? {}
                : { noInstall: ownOnly[tool] }),
            },
            stuck: true,
          }
        : undefined;
    const s = states.get(tool);
    const works = (bs: ReadonlyArray<{ readonly version: string }>) =>
      bs.some((b) => foundOf(tool, b.version)._tag === "ready");
    if (s?.version === newest.version && s.phase._tag === "failed") {
      const olderWorks = works(builds.slice(1));
      return {
        notice: {
          id: `${s.phase.failure.code}:${tool}`,
          code: s.phase.failure.code,
          params: s.phase.failure.params,
          tool,
          at: s.phase.at,
          ...(olderWorks ? {} : { needsPerson: true as const }),
          fix: { retryTool: tool },
          ...(s.phase.failure.code === "tool_check_failed" ? {} : { show: folder }),
        },
        stuck: !olderWorks,
      };
    }
    // A setup goes on by itself once there is room; meanwhile an older version
    // may run.  No install of the user's own is offered: it would need room too.
    if (s?.version === newest.version && s.full !== undefined)
      return {
        notice: {
          id: `tool_no_room:${tool}`,
          code: "tool_no_room",
          params: { tool, path: folder, missing: s.full.missing },
          tool,
          at: s.full.since,
          ...(works(builds) ? {} : { needsPerson: true as const }),
        },
        stuck: false,
      };
    // Only from the second failed try, so one passing outage or
    // server error offers no install of the user's own.
    if (s?.unserved !== undefined && unreachable(s) && !works(builds))
      return {
        notice: {
          id: `tool_unreachable:${tool}`,
          code: "tool_unreachable",
          params: { tool },
          tool,
          at: s.unserved.since,
          showSetting: "route",
          ...((url) => (url === undefined ? {} : { unanswered: url }))(sourceOf(tool)),
        },
        stuck: true,
      };
    return undefined;
  };

  return {
    // `outsideSteps`: a caller no step stands behind, as Sign-ins' read of
    // the browser, whose call keeps the setup it starts or finds wanted to
    // its end, since no step's wait does.
    ensureTool: (
      tool: ToolName,
      at: Micros,
      tryAt?: Micros,
      opts: { readonly outsideSteps?: true } = {},
    ): Effect.Effect<Readied> =>
      Effect.gen(function* () {
        if (tool === "js-runtime") return { _tag: "ready", ref: jsRuntime() } as const;
        return yield* oneAtATime(tool)(decide(tool, at, tryAt, opts));
      }),

    // Keeps the versions `refs` name or borrow files from on disk until the
    // scope closes, for whoever runs them: a newer one set up meanwhile deletes
    // the older, `TIDY_AFTER` on.  Taken as the work that runs them starts,
    // which is well within that of the answer that gave them.
    inUse: (refs: ReadonlyArray<ToolRef>): Effect.Effect<void, never, Scope.Scope> => {
      const names = new Set<string>();
      const tools = new Set<ToolName>();
      for (const file of refs.flatMap((r) => [r.dir, ...Object.values(r.files)])) {
        const [tool, version] = path.relative(folder, file).split(path.sep);
        if (tool === undefined || version === undefined || !isToolName(tool)) continue;
        names.add(path.join(tool, version));
        tools.add(tool);
      }
      return Effect.acquireRelease(
        Effect.sync(() => {
          for (const n of names) users.set(n, (users.get(n) ?? 0) + 1);
        }),
        () =>
          Effect.suspend(() => {
            for (const n of names) {
              const left = (users.get(n) ?? 0) - 1;
              if (left > 0) users.set(n, left);
              else users.delete(n);
            }
            const old = [...tools].filter((tool) => {
              const newest = platform === undefined ? [] : buildsFor(list, tool, platform);
              return !names.has(path.join(tool, newest[0]?.version ?? ""));
            });
            return Effect.forEach(old, tidyLater, { discard: true });
          }),
      );
    },

    // The listed version of `tool` whose files a user's own tool borrows,
    // deciding as `ensureTool` does for a caller no step stands
    // behind, on every call: it looks at the disk, so files removed at rest
    // are set up again rather than passed on, and starts or keeps the
    // newest's setup to its end.  While that setup runs, the newest older
    // version ready on disk, which a step, waiting for the newest, never
    // takes; on any other hold, the older version `ensureTool` already
    // looked for, if any.
    borrowable: (tool: ToolName, at: Micros): Effect.Effect<ToolRef | undefined> =>
      oneAtATime(tool)(
        Effect.gen(function* () {
          const r = yield* decide(tool, at, undefined, { outsideSteps: true });
          if (r._tag === "ready") return r.ref;
          if (r._tag !== "hold" || r.hold.code !== "tool_setup" || platform === undefined)
            return undefined;
          const older = yield* fallbackOf(tool, buildsFor(list, tool, platform));
          return older?.ref;
        }),
      ),

    // The queue record's tools: each the list names for this machine, with
    // the version that runs and, when that isn't it, the newest listed.
    // A failure shows on the newest even while an older one runs.
    // As the last look at each version found it (`found`).  Each version as a
    // person reads it (`readVersion`), so a new build of one release has the
    // same words as the build it replaces.
    tools: (): ReadonlyArray<ToolRow> =>
      Object.keys(list.tools).flatMap((name): ReadonlyArray<ToolRow> => {
        const tool = name as ToolName;
        const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
        const newest = builds[0];
        if (newest === undefined) return [];
        // The setup of the newest, never one a list since moved past.
        const setup = states.get(tool);
        const s = setup?.version === newest.version ? setup : undefined;
        const failed = s?.phase._tag === "failed";
        const read = (version: string) => readVersion(tool, version, platform!);
        if (!failed && foundOf(tool, newest.version)._tag === "ready")
          return [{ tool, version: read(newest.version), state: "ready" }];
        const fallback = builds
          .slice(1)
          .map((b) => foundOf(tool, b.version))
          .find((i) => i._tag === "ready");
        const runs = fallback?._tag === "ready" ? fallback.ref.version : undefined;
        const row = (state: ToolState, progress?: Progress): ToolRow => ({
          tool,
          ...(runs === undefined ? {} : { version: read(runs) }),
          newest: read(newest.version),
          state,
          ...(progress === undefined ? {} : { progress }),
        });
        if (failed) return [row("failed")];
        if (s?.phase._tag === "running")
          return [
            row(runs === undefined ? "setting_up" : "updating", {
              done: s.phase.done,
              total: s.phase.total,
              unit: "bytes",
            }),
          ];
        // The newest's download tries again, before any hold: an older
        // version may run meanwhile.
        if (s?.phase._tag === "retry")
          return [
            row(s.phase.offline ? "offline" : runs === undefined ? "setting_up" : "updating"),
          ];
        const held = !unaskedAllowed && ahead.has(tool);
        return [
          row(
            runs === undefined ? (held ? "setup_held" : "missing") : held ? "update_held" : "ready",
          ),
        ];
      }),

    // Whether Arroxy's own `tool` can't be set up or run, which alone lets
    // the core offer to install the user's own: the list names it,
    // no listed version runs, and there is no build for this computer, its
    // newest failed, or no source served its build a second try in a row.
    // Each such tool has its notice (`toolNotice`), on which the core
    // offers that install.
    stuck: (tool: ToolName): boolean => {
      return list.tools[tool] !== undefined && toolNotice(tool)?.stuck === true;
    },

    // The newest listed version of `tool`, when it is set up, for a caller
    // that only uses a tool once it is, as the encoders' warm-up: looked
    // at on disk, so files removed at rest aren't passed on, and never an
    // older version while the newest isn't ready.  It starts no setup and
    // is no step's ask: `setUpAhead` sets the tool up.
    ready: (tool: ToolName): Effect.Effect<ToolRef | undefined> =>
      Effect.gen(function* () {
        const newest = platform === undefined ? undefined : buildsFor(list, tool, platform)[0];
        if (newest === undefined) return undefined;
        const i = yield* installed(tool, newest.version, newest.build);
        return i._tag === "ready" ? i.ref : undefined;
      }),

    // As `ready`, or the newest older version on disk while that one isn't set
    // up, for what an older one began.  It starts no setup either.
    readyOrOlder: (tool: ToolName): Effect.Effect<ToolRef | undefined> =>
      Effect.gen(function* () {
        const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
        const [newest] = builds;
        if (newest === undefined) return undefined;
        const i = yield* installed(tool, newest.version, newest.build);
        return i._tag === "ready" ? i.ref : (yield* fallbackOf(tool, builds))?.ref;
      }),

    // The version `ready` gives, told from the last look where that found it
    // ready: a check of a tool's files reads a thousand, and hundreds of
    // downloads may ask at once whether there is a newer version to try.
    // One whose files are gone since is found out by the step that runs it.
    versionSetUp: (tool: ToolName): Effect.Effect<string | undefined> =>
      Effect.gen(function* () {
        const newest = platform === undefined ? undefined : buildsFor(list, tool, platform)[0];
        if (newest === undefined) return undefined;
        const { version, build } = newest;
        const known = foundOf(tool, version);
        const i = known._tag === "ready" ? known : yield* installed(tool, version, build);
        return i._tag === "ready" ? version : undefined;
      }),

    // The newest listed version of `tool` the last look found ready, with
    // no look at the disk: whether an own tool has a file to borrow, which
    // the core record's notices read.
    installedRef: (tool: ToolName): ToolRef | undefined => {
      const builds = platform === undefined ? [] : buildsFor(list, tool, platform);
      for (const b of builds) {
        const i = foundOf(tool, b.version);
        if (i._tag === "ready") return i.ref;
      }
      return undefined;
    },

    // A tool's setup as it stands, for the steps held on it (`tool_setup`).
    progress: (tool: string): Progress | undefined => {
      const s = states.get(tool);
      return s?.phase._tag === "running"
        ? { done: s.phase.done, total: s.phase.total, unit: "bytes" }
        : undefined;
    },

    // Whether the manifest in force refuses `link` (manifest.ts, `refuses`):
    // the build's own until a newer one is taken, never none for being old.
    refuses: (link: string): boolean => refusing(link),
    // The order the list in force gives the downloaders at each site
    // (`orders.ts`), as the list carries it.
    orders: (): Manifest["orders"] => list.orders,

    // The places the list in force adds where usage reports ask first
    // (consent.ts), none for the build's own, which the core knows itself.
    consentRegions: (): ReadonlyArray<string> => list.consentRegions,

    // Whether a tool can't be downloaded, as `tool_unreachable` tells it.
    unreachable: () =>
      (Object.keys(list.tools) as ReadonlyArray<ToolName>).some(
        (tool) => toolNotice(tool)?.notice.code === "tool_unreachable",
      ),
    // The first address `tool` is downloaded from; none where it has no build here.
    sourceOf,

    // The core record's notices about the list and the tools: each tool
    // that can't be set up, told whether or not a step asked, which
    // needs a person while no older version of it works.  A tool the list
    // doesn't name at all is no lack of this computer's but a list without
    // it, as a dev core's or a test's, and is told of nothing.
    notices: Effect.map(now, (at): ReadonlyArray<ToolsNotice> => [
      ...(rejected === undefined ? [] : [rejected]),
      ...(isExpired(list, at / 1000)
        ? [
            {
              id: "manifest_stale",
              code: "manifest_stale" as const,
              params: {},
              at: Date.parse(list.expires) * 1000,
            },
          ]
        : []),
      ...(Object.keys(list.tools) as ReadonlyArray<ToolName>).flatMap((tool) => {
        const n = toolNotice(tool);
        return n === undefined ? [] : [n.notice];
      }),
    ]),

    // A person's Retry on a tool that failed: forgets its failures and
    // releases every step waiting on it.
    retryTool: (tool: ToolName): Effect.Effect<void> =>
      Effect.suspend(() => {
        const s = states.get(tool);
        if (s !== undefined) {
          if (s.phase._tag !== "running") s.phase = idle;
          s.reinstalled = undefined;
          s.changes = undefined;
          s.tries = 0;
          s.checks = 0;
          s.most = 0;
        }
        return Effect.andThen(Effect.andThen(setUpUnasked, deps.onKey(toolKey(tool))), changed);
      }),

    // The tools the core's downloads may run, which their engines declare:
    // each one's newest listed version is set up whenever Host may
    // download unasked, at a start and as a newer list names it.
    setUpAhead: (tools: ReadonlyArray<ToolName>): Effect.Effect<void> =>
      Effect.suspend(() => {
        ahead = new Set(tools.filter((t) => t !== "js-runtime"));
        return Effect.andThen(
          Effect.flatMap(now, (at) => Effect.sync(() => void (aheadSince = at))),
          Effect.andThen(setUpUnasked, changed),
        );
      }),

    // Whether Host may download what no step waits for: never while the
    // queue is paused.  Allowed, it sets up what it held back;
    // forbidden, a running setup no step waits for stops at its next
    // chunk, keeping what it fetched.
    allowUnasked: (allowed: boolean): Effect.Effect<void> =>
      Effect.suspend(() => {
        if (allowed === unaskedAllowed) return Effect.void;
        unaskedAllowed = allowed;
        return Effect.andThen(setUpUnasked, changed);
      }),

    // The route setting changed: downloads on the old route stop, keeping
    // what they fetched, and every tool is tried again on the new one.
    routeChanged: Effect.suspend(() =>
      Effect.gen(function* () {
        const running = [...states.entries()].filter(([, s]) => s.phase._tag === "running");
        for (const [, s] of running) yield* stopSetup(s);
        yield* liftRetries;
        yield* setUpUnasked;
        for (const [tool] of running) yield* deps.onKey(toolKey(tool));
        yield* changed;
      }),
    ),

    refreshList: lookNow,
    /**
     * Looks for a newer list now, for whoever just met what one may fix, such
     * as a page no downloader could read.  Returns at once and never fails:
     * the look runs on its own, and what it finds is set up as after any
     * other (`setUpUnasked`: nothing downloads while the queue is paused), with
     * `toolKey` told when a tool is ready.  However many ask, one look runs: a
     * call during a look, or within ten minutes of one some host served a list
     * in, a minute of any other, does nothing.  The hourly look keeps its time.
     */
    lookForNewerTools: Effect.flatMap(now, (at) => {
      if (running === undefined || looking || at < askAgainAt) return Effect.void;
      looking = true;
      return Effect.asVoid(Effect.forkIn(lookNow, running));
    }),
    /** When it last looked for a newer list and next does by itself, and whether it does now; `LOOK_KEY` tells of a change. */
    looks: () => ({ last: lastLook, next: nextLook, now: looking }),
    // Host's agents, which its other requests share; closed with the tools.
    agents,

    // At start: cleans up, then looks for a newer list now and hourly for as
    // long as the scope is open, or once a route found down is due its recheck.
    // Closing it stops every download.
    // Before anything reads the list, Sites' `refuses` included.
    start: Effect.gen(function* () {
      const raw = yield* readStored(folder);
      const stored =
        raw === undefined ? undefined : verified(raw, config.publicKey, config.version);
      if (stored !== undefined && stored.sequence > list.sequence) {
        list = stored;
        source = "stored";
        if (raw !== undefined) signature = raw.signature;
        refusing = refuses(list.refused);
      }
      yield* clean;
      open = true;
      yield* setUpUnasked;
      yield* Effect.addFinalizer(() =>
        Effect.gen(function* () {
          open = false;
          for (const [tool, s] of states) {
            yield* stopSetup(s);
            yield* tell(s, tool as ToolName, "quit");
          }
          yield* agents.close;
        }),
      );
      const scope = yield* Effect.scope;
      running = scope;
      yield* Effect.addFinalizer(() => Effect.sync(() => void (running = undefined)));
      yield* Effect.forkScoped(
        Effect.forever(
          Effect.flatMap(lookForList, (r) =>
            typeof r === "object"
              ? Effect.flatMap(now, (at) => untilNextLook(Math.max(0, r.routeDownUntil - at)))
              : Effect.flatMap(untilHourlyLook, (d) => untilNextLook(Duration.toMillis(d) * 1_000)),
          ),
        ),
      );
    }),
  };
};
export type Tools = ReturnType<typeof makeTools>;
