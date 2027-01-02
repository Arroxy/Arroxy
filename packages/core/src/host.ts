// Host: what the machine has and can take: each resource's slots and the
// speed limit's shares, folders and the volumes they sit on, the OS's home
// folders, the tools (tools.ts) and the spawner that runs them
// (spawner.ts), the file service (files.ts), whether routes answer
// (routes.ts) and Arroxy's own update (update.ts).
//
// Its callers use `lease(resource, now)` and the lease's `release`;
// `folderState` (read-only) and `ensureFolder`, which only Library's
// `begin` calls; `ensureTool` and `tools()`; `refuses(link)`, whether the
// manifest in force refuses a link, which Sites reads; and `routeGate`
// and `routeDownAfter`, whether a route answers.  It hides slots, which
// routes are down, _now_'s headroom and the speed limit's shares, volume
// records and disk room, the manifest, installing tools and models,
// Arroxy's own update, the anonymous usage reports it sends on its route
// (reports.ts), process trees and OS differences.

import { readRegistry } from "@arroxy/os/registry";
import { type FolderShare, folderShare, thisFlatpak, writableXdgPlaces } from "@arroxy/os/flatpak";
import {
  inertOpener,
  type Opened,
  type Opener,
  openFile,
  openNote,
  systemOpener,
} from "@arroxy/os/opening";
import { spawn } from "@arroxy/os/spawn";
import { type Place, placeNames } from "@arroxy/contract/base";
import { type ChildProcessWithoutNullStreams, execFile } from "node:child_process";
import * as os from "node:os";
import * as path from "node:path";
import { createInterface } from "node:readline";
import {
  Clock,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Latch,
  Layer,
  Option,
  Schema,
  type Scope,
  Semaphore,
  Stream,
} from "effect";
import type { SqlClient } from "effect/sql";
import { Spawner, type ToolName, type ToolRef } from "@arroxy/engine/values";
import type { Failed, Hold, Progress, StepRef } from "./model.ts";
import { currentRoute, hostAnswers, makeRoutes } from "./routes.ts";
import { ChosenAt, type Dispatcher } from "./dispatcher.ts";
import {
  makeRouteOffers,
  noOffers,
  proxyApps,
  type RouteFacts,
  type RouteOffers,
} from "./proxyApps.ts";
import { linkHostMissing, type Unresolved } from "./hostNames.ts";
import { type OwnToolCheck, type Route, type ToolChoices, unsetSlots } from "./settings.ts";
import { folderAt, type Homes } from "./shipped.ts";
import { makeAgents } from "./http.ts";
import { type AskNotice, type Audience, makeAsks } from "./asks.ts";
import { type CoreQuestion, questionNotice } from "./first-start.ts";
import {
  accountsAt,
  decided,
  decidedGroups,
  dismissed,
  DOWNLOADS,
  ended,
  lookFor,
  mayPass,
  newsStands,
  offered,
  type Offers,
  offersSome,
  type OldDataParts,
  retried,
  signInsIn,
  SIGN_INS,
  stillLeft,
  undecided,
  leftBehind,
} from "./old-data.ts";
import { lookFor as lookOf, OldLook, type OldLookPart, tells as tellsLook } from "./old-look.ts";
import { type Feedback, type FeedbackConfig, makeFeedback } from "./feedback.ts";
import { machineNames, redactSecrets } from "./redaction.ts";
import { type Answer, makeReports, PROOF_WORDS, type ReportsConfig, systemOf } from "./reports.ts";
import { makeConsent, noRegion, type ReportsAnswer } from "./consent.ts";
import { showsTerms, TERMS_PAGE, type TermsAsked, termsKey, waitsForTerms } from "./terms.ts";
import {
  type Call,
  Changed,
  type Downloaded,
  makeUses,
  nothingChanged,
  broughtBy,
  type FirstStartMark,
  type Thing,
  together,
  wordsOf,
  usesOf,
  usesOfChanged,
  usesOfDownload,
  usesOfFailure,
} from "./uses.ts";
import { makeTips, type TipNotice } from "./tips.ts";
import type { Area } from "@arroxy/contract/areas";
import { dotNetOnly, osProgram } from "@arroxy/os/processes";
import type { OsRegion } from "@arroxy/os/region";
import { type FoundTool, makeFoundTools, type NoInstall, toolFolders } from "./found-tools.ts";
import { type InstallCommand, managerPlaces } from "./install-commands.ts";
import type { Log } from "./log.ts";
import { pathLimit } from "./names.ts";
import { makeShares, type Share } from "./shares.ts";
import { type Reap, reapLeftovers, refusedTool, SpawnScope, spawnerLayer } from "./spawner.ts";
import { barOf, barredCode, type FolderBar, type OwnFolder, startsThings } from "./start-places.ts";
import { type Micros, now, utcDay } from "./time.ts";
import { afterRead, viewOf } from "./db.ts";
import { APP_VERSION } from "@arroxy/contract/handshake";
import { ImportDownloads, Imported as ImportedSchema, ImportSignIns } from "@arroxy/contract/codes";
import { ImportRecord as ImportRecordSchema } from "@arroxy/contract/records";
import {
  isOwnTool,
  jsRuntime,
  lookOwn,
  makeTools,
  type OwnToolName,
  type OwnTools,
  type Readied,
  type SetupReport,
  type ToolRow,
  type ToolsConfig,
  type ToolsNotice,
  toolKey,
  toolOps,
} from "./tools.ts";
import {
  languageOf,
  type NotesData,
  notesSince,
  shippedNotes,
  unreadNotes,
} from "./release-notes.ts";
import { askWords } from "./words.ts";
import {
  type AskPortal,
  isDocument,
  isPicked,
  ownFolders,
  pickedId,
  pickedLook,
  unopened,
} from "./documents.ts";
import { randomId } from "./ids.ts";
import { releaseNotesPage, type UpdateCheck } from "./update.ts";
import {
  type Files,
  codeOf,
  type FileStat,
  dataFolderFiles as plainFiles,
  type Answered,
  type Guard,
  isOffline,
  isRoot,
  makeFiles,
  Offline,
  onceLetGo,
  orOffline,
  resolvePath,
  watchDir,
  type WatchDir,
  watchTree,
  type WatchTree,
} from "./files.ts";
import type { FullDisk } from "./full-disk.ts";

export type { Readied, ToolFailure } from "./tools.ts";

// ---- Slots and the speed limit

// `network` is downloads' slots; `probe` is link lookups' and extras' (`sites.ts`,
// `resourceOf`).
export type Resource = "network" | "probe" | "cpu" | "gpu" | "upload";
export const resources: ReadonlyArray<Resource> = ["network", "probe", "cpu", "gpu", "upload"];

// The resources Start now may run past (ARCHITECTURE.md, Waits, "Start now
// jumps the queue").
const pastable: ReadonlySet<Resource> = new Set(["network", "probe"]);

// How many look-ups run beside full slots at sites where none runs (`lease`).
const ASIDE = 3;

export const slotKey = (r: Resource) => `slot:${r}`;
// Never woken: it tells the steps of one site that wait for a slot from those
// of another (`lease`).
const siteSlotKey = (r: Resource, site: string) => `${slotKey(r)}:${site}`;
// What a step in the question lane waits on for a look-up slot (`lease`).  A
// key of its own: the Dispatcher stops at the first step that gets the same
// hold again, and that lane's come before the queue's.
const askedKey = (r: Resource) => `${slotKey(r)}:question`;

// The settings Host acts on, as Settings holds them: each resource's slot
// count (`slots.<resource>`, unset meaning automatic) and the speed limit
// (`speed_limit`, bytes per second, unset meaning none), and whether usage
// reports go out (`usage_reports`, reports.ts: the user's `ReportsAnswer`, left out
// while there is none, consent.ts), and the user's own tools
// (`tools.<tool>`).
export interface HostSettings {
  readonly slots?: Partial<Record<Resource, number>>;
  readonly speedLimit?: number;
  readonly usageReports?: ReportsAnswer;
  readonly showTips?: boolean;
  // Set while nobody has read what Arroxy is for (terms.ts).
  readonly termsAsked?: TermsAsked;
  readonly ownTools?: OwnTools;
  // When each own tool's setting was last written, as its notice says.
  readonly ownToolsSince?: { readonly [T in OwnToolName]?: Micros };
}

// A slot taken.  `share`: the step's share of the speed limit, on a network
// lease alone (shares.ts).
export interface Lease {
  readonly release: Effect.Effect<void>;
  // Moves a lease taken past the slots into one that is free, true once it
  // holds a slot: what Back in line asks of a step Start now started.
  readonly intoSlot: Effect.Effect<boolean>;
  readonly share?: Share;
}

// ---- Folders and volumes
//
// Host knows a drive by a key of its own, never the OS's device number for
// a mount, which changes across remounts; every path the core records on
// a user's drive is that key and a path within it (ARCHITECTURE.md,
// Subprocesses and files, "Host knows a drive by a key of its own").  The
// whole mount table is matched to the keys at once each time it changes
// (`matchMounts`).  Host keeps every folder a volume was seen mounted at,
// with the volume last seen there, which a folder under it follows
// (`follow`).
//
// While the core runs, Host looks every 2 s at what is mounted with a look
// that spawns nothing (`MountLook`) and reads the whole table only when
// that look changes, and once a minute for what it can't see.  So it
// starts a process (macOS's `mount`, Windows' `mountvol` and `net use`)
// once a minute while nothing changes, and once more for each folder made,
// and each file call that finds nothing or fails, on a drive that can
// leave (never one on the root volume; on macOS Media's pre-pass remove
// pays it once per pass), not every 2 s.

// One line of the OS's mount table.  `root`: the folder of the
// filesystem that is mounted at `point`, where the OS says (Linux).
// `instance`: the OS's number for this one mounting, where it has one
// (Linux), which a disk mounted again in its place doesn't keep.
// `flush`: mounted with FAT's option of that name (Linux), as desktops mount
// a stick.
export interface Mount {
  readonly point: string;
  readonly type: string;
  readonly source: string;
  readonly root?: string;
  readonly instance?: string;
  readonly flush?: true;
}

// A volume as Host records it, under a key of its own (`v_<n>`),
// which Library stores with its files.  `nameLimit`: the bytes a file name
// may take on it, once a failure taught Host it is lower than the usual 255.
export interface Volume {
  readonly key: string;
  readonly mount: string; // where it is mounted now, or was last seen
  readonly nameLimit?: number;
}

// The key Host emits when the mount table changed or a volume that gave no
// answer answers again, which every folder's offline hold waits on: the
// step looks again, and its folder's rule decides.
export const mountsKey = "mounts";

// `ready` carries the volume's key, which Library records with its files,
// the volume's learned name limit, and the bytes free, absent where the drive
// reports no sizes, which holds nothing for room.  A hold is the step's whole answer,
// which callers pass up unchanged; `state` names it, or a failure, as
// `plan` shows it.  A folder on a volume never seen mounted, or one this OS
// can't use, is a failure whose fix is picking a folder, never a hold.
// Why: a profile written for another machine fails once instead of
// waiting forever.
export type FolderState =
  | {
      readonly _tag: "ready";
      readonly volume: string;
      readonly free?: number;
      readonly nameLimit?: number;
    }
  | {
      readonly _tag: "hold";
      readonly hold: Hold;
      readonly state: "offline" | "full";
      readonly free?: number;
    }
  | {
      readonly _tag: "failed";
      readonly path: string;
      // `not_shared`: the Flatpak's sandbox doesn't share it
      // (`HostOptions.sandboxed`), and how to, where a person can.
      // `too_big`: its drive takes no file as large as the one asked for.
      // A `FolderBar`: no download goes there (start-places.ts); a folder for
      // anything but downloads is never this.
      readonly state: "never_seen" | "invalid" | "not_shared" | "too_big" | FolderBar;
      readonly share?: FolderShare;
    };

/**
 * The failure a task ends with for a folder that `failed`, naming it as
 * `folder` when given, such as the folder choice it was found by.
 */
export const folderFailure = (
  { path: at, state, share }: Extract<FolderState, { readonly _tag: "failed" }>,
  folder = at,
) => {
  const bar = barOf(state);
  if (bar !== undefined) return { code: barredCode[bar], params: { path: folder } };
  return state === "too_big"
    ? { code: "file_too_big" as const, params: { path: folder } }
    : state !== "not_shared"
      ? { code: "pick_folder" as const, params: { path: folder } }
      : share === undefined
        ? { code: "folder_never_shared" as const, params: { path: folder } }
        : { code: "folder_not_shared" as const, params: { path: folder, ...share } };
};

// FAT32 and older FAT, as Linux's and macOS's mount tables name them, and the
// largest file they hold.  Windows' table names no filesystem, and the Flatpak's
// none for a picked folder: there the write that goes past it fails instead.
const FAT: ReadonlySet<string> = new Set(["vfat", "msdos"]);
const FAT_LARGEST = 2 ** 32 - 1;

// Where removable volumes mount: a missing folder right under one of these
// is on a drive that isn't plugged in.
const osMountParents = [
  "/Volumes",
  "/media",
  `/media/${os.userInfo().username}`,
  "/mnt",
  `/run/media/${os.userInfo().username}`,
];
const RECHECK = 30 * 1_000_000;
// How long one read of the mount table answers lookups, and how often Host
// looks again while anything waits on a volume: with the OS's cheap look
// (`MountLook`) that saw no change, the table answers up to `MOUNTS_SWEEP`
// after its read.
const MOUNTS_FRESH = 2 * 1_000_000;
const MOUNTS_SWEEP = 60 * 1_000_000;
// How long a call on a file or folder may go with no answer before its
// volume counts as offline: no answer, not its whole time, so a
// long hash that keeps reading never runs out.  It bounds a drive that
// stopped answering, which would otherwise hang the core.
const NO_ANSWER_MS = 5_000;
// How long the reads of records wait for a drive's answer (`inRead`).
const READ_WAITS = 300_000;
// How long a drive takes a finished file before its step says that it waits for
// it, and how often that is looked at again (`driveWait`).
const SLOW_WRITE = "10 seconds";
const SAID_AGAIN = "5 seconds";
// How long a drive that hasn't ended a flush counts as still writing for the
// other downloads on it: more than 50 GB at 10 MB/s takes.
const WRITING_MOST = 2 * 60 * 60 * 1_000_000;

// The file of Arroxy's listed build each own tool runs with, when it has one:
// an own yt-dlp borrows that build's site-proof provider and, with it, the
// certificate authorities that build trusts (`ca-certificates`) and the add-on
// that holds it to its share of the speed limit (`share`).
const borrowed: { readonly [T in OwnToolName]?: string } = { "yt-dlp": "site-proof" };

// Every filesystem call Host makes, or makes for the core's file service,
// runs through `call`, off the event loop; a test replaces it with one that
// never answers, as a hung share doesn't.  `timer` waits for an answer on
// the real clock, never the core's, so a test that moves its clock never
// reads a drive at work as stuck; a test replaces it to fire by hand.
export const pathOps = {
  call: <A>(f: () => Promise<A>): Promise<A> => f(),
  timer: (ms: number, fire: () => void): (() => void) => {
    const t = setTimeout(fire, ms);
    t.unref();
    return () => clearTimeout(t);
  },
};

/**
 * `parts` under `base`, a path recorded on any OS, joined as that OS joins
 * them: a data folder moved from another OS keeps that OS's paths, and the
 * contract takes `/…`, `C:\…` and `\\…` on every OS.
 */
export const joinRecorded = (base: string, ...parts: ReadonlyArray<string>): string =>
  windowsStyle(base)
    ? path.win32.join(base, ...parts)
    : base.startsWith("/")
      ? path.posix.join(base, ...parts)
      : path.join(base, ...parts);
const windowsStyle = (p: string) => /^[A-Za-z]:[\\/]|^\\\\/.test(p);
// A volume's drive: the name a person knows it by, from where it was last
// mounted, in the style of the OS that recorded it.  A drive letter's root
// is its letter (`E:`); anything else, a share included, is the last folder
// of its mount point, as macOS names a drive or share under `/Volumes` and
// Linux under `/media/<user>`.  Undefined for a root with no folder name,
// such as a Mac's `/` read on Windows.  Known limits: Host keeps no volume
// label, so Windows' "Backup (E:)" is `E:`, and a mount point the OS
// numbered for a clash is that number's name, such as "Untitled 1".
const driveName = (mount: string): string | undefined => {
  const trimmed = mount.replace(/[\\/]+$/, "");
  if (/^[A-Za-z]:$/.test(trimmed)) return trimmed;
  return (windowsStyle(mount) ? path.win32 : path.posix).basename(trimmed) || undefined;
};
// Whether `p` names a place on this OS at all, not on another's.
const thisStyle = (p: string, platform: NodeJS.Platform) =>
  platform === "win32" ? windowsStyle(p) : p.startsWith("/");

// The hold of a step whose folder is offline or full, looked at again
// after a while: a full folder waits for a person to make room, an
// offline one for its drive, which the mount table's change or a volume
// answering again lets go of at once, and Pick a folder gets past, for a
// drive gone for good.  Library's own answer that a volume
// isn't mounted holds a step with it too.  `tool`: the folder holds the
// user's own tool, so a reset of its setting wakes the step too.
export const folderOffline = (folder: string, at: Micros, tool?: string): Hold => ({
  code: "folder_offline",
  params: tool === undefined ? { path: folder } : { path: folder, tool },
  since: at,
  until: at + RECHECK,
  keys: tool === undefined ? [mountsKey] : [mountsKey, toolKey(tool)],
  startNow: false,
  tryNow: false,
});

// The hold of a step that waits for its folder's drive to write what Arroxy
// gave it (`Host.driveIs`): looked at again as an offline one is, and let go of
// as it answers.
export const driveWriting = (folder: string, at: Micros): Hold => ({
  ...folderOffline(folder, at),
  code: "drive_writing",
  params: { path: folder },
});

/** The waits after a step's errors in a row of the drive it saves to; past the last, its download fails. */
export const DRIVE_WAITS: ReadonlyArray<Micros> = [5, 30, 120, 600].map((s) => s * 1_000_000);

// `need`: the bytes the step needs free there.
export const folderFull = (folder: string, at: Micros, need: number): Hold => ({
  code: "folder_full",
  params: { path: folder, need },
  since: at,
  until: at + RECHECK,
  keys: [],
  startNow: false,
  tryNow: false,
});

/**
 * `hold`, a full drive's, for one that filled `runs` times in a row though it
 * had read as roomy enough, as under a quota, or doesn't say how much is free:
 * only time says when to try again, so each waits twice as long as the last, up
 * to an hour.
 */
export const fullAgain = (hold: Hold, runs: number): Hold => ({
  ...hold,
  until: hold.since + Math.min(RECHECK * 2 ** (runs - 1), FULL_WAIT),
});
const FULL_WAIT = 60 * 60 * 1_000_000;

// A folder's state while it is held offline or full.
const heldOffline = (folder: string, at: Micros): FolderState => ({
  _tag: "hold",
  state: "offline",
  hold: folderOffline(folder, at),
});
const heldFull = (folder: string, at: Micros, need: number, free: number): FolderState => ({
  _tag: "hold",
  state: "full",
  free,
  hold: folderFull(folder, at, need),
});

// ---- Host

// What Host needs to run processes, look at Arroxy's update feed and,
// with `tools`, set tools up and run them.  Without it, as in tests of
// slots and folders, or without `tools`, as in a run from a checkout with
// no dev tools list, Host has no tools of Arroxy's own: every tool
// but the runtime is `no_tool_for_platform`, which the core's record tells
// nothing of, and with a machine the user's own are still looked for and
// offered.  Without it every spawn fails too.
export interface HostMachine {
  readonly sql: SqlClient.SqlClient; // for `host_processes`
  readonly tools?: ToolsConfig;
  // The route a request to a URL goes out on (settings.ts), Host's own
  // downloads' included.
  readonly routeTo: (url: string) => Effect.Effect<Route, unknown>;
  // What a download that gets no answer may be offered of the route goes by
  // (proxyApps.ts), and what runs once that is another; none offered without.
  readonly routeFacts?: Effect.Effect<RouteFacts, unknown>;
  // Whether a step waits for want of an answer.
  readonly unanswered?: Effect.Effect<boolean>;
  readonly onRouteOffers?: Effect.Effect<void>;
  // Whether a ready step is held on `tool:<tool>` (the Dispatcher's count).
  readonly wanted: (tool: ToolName) => Effect.Effect<boolean>;
  // The core's stamp time (clock.ts), which Try now's `tryAt` is read on.
  readonly stamp: Effect.Effect<Micros, unknown>;
  // When another program began holding the database past db.ts's wait
  // limit, while it does; read from memory, never the database.
  readonly heldSince?: () => Micros | undefined;
  // The disk with the database while it is full, read from memory too.
  readonly fullDisk?: () => FullDisk | undefined;
  // Arroxy's own update check (update.ts), which Host keeps looking at
  // the install's feed on its route.
  readonly update?: UpdateCheck;
  // The queue record's tools or update, or the core record's notices, changed.
  readonly onChange?: Effect.Effect<void>;
  // A newer manifest changed the sites `refuses` names.
  readonly onRefused?: Effect.Effect<void>;
  // What usage reports ship as here (`reportsOnByDefault`) may have
  // changed: a newer manifest changed the places where they ask first.
  readonly onReportsDefault?: Effect.Effect<void>;
  // A newer manifest changed the stores `extensionStores` names.
  readonly onExtensionStores?: Effect.Effect<void>;
  // Tells the log (log.ts) that a tool was set up, or couldn't be.
  readonly tell?: Log["tell"];
  // A tool's setup moved on: the steps held on `tool:<tool>` show it.
  readonly onProgress?: (tool: ToolName) => Effect.Effect<void>;
  // The tools found on the computer changed, which a task failed for want
  // of one offers.
  readonly onFound?: Effect.Effect<void>;
  // Whether a file is one Arroxy made (Library's `madeByArroxy`), which is
  // never offered as a tool; none, as in a test of Host alone, knows of none.
  readonly made?: (file: {
    readonly volume: string;
    readonly within: string;
    readonly size: number;
    readonly id: string;
  }) => Effect.Effect<boolean, unknown>;
  // Whether Arroxy saved what may be a program in a folder or under it
  // (Library's `mayHaveMadeProgramIn`); with none, as in a test of Host alone,
  // no agent's call sets a find.
  readonly madeProgramIn?: (folder: {
    readonly volume: string;
    readonly within: string;
  }) => Effect.Effect<boolean, unknown>;
  // Where the user's own tools are looked for (found-tools.ts): the
  // daemon's environment, OS and home folder by default.
  // Off (`false`) for a test's daemon, so what it finds never depends on
  // the machine.  `root`: where the fixed folders, such as Homebrew's, sit.
  readonly search?:
    | false
    | {
        readonly env: { readonly [k: string]: string | undefined };
        readonly platform: NodeJS.Platform;
        readonly home: string;
        readonly root?: string;
      };
  readonly grace?: Duration.Input; // between SIGINT and SIGKILL on scope close; POSIX only
}

export interface HostOptions {
  // The core's database, which keeps the volumes Host has seen and what it
  // learned about them; without it Host keeps them for this start only.
  readonly sql?: SqlClient.SqlClient;
  readonly settings?: HostSettings; // until `useSettings`
  // The certificate authorities this OS keeps in a file, which an own yt-dlp's
  // FFmpeg checks a stream against when Arroxy's build lends none: macOS's
  // `/etc/ssl/cert.pem` by default, none on another OS, whose FFmpeg finds its
  // own.  A file that isn't there is none.
  readonly systemRoots?: string | undefined;
  // This machine's mount table, read from the OS by default.
  // A read that fails keeps the table read before it.
  readonly mounts?: Effect.Effect<ReadonlyArray<Mount>, unknown>;
  // The cheap look that says when to read it: the OS's by default, none
  // with `mounts` set, so every look reads.
  readonly look?: MountLook;
  // A local mount's filesystem ID, read from the OS by default; undefined
  // where none can be read.
  readonly fsId?: (m: Mount) => Effect.Effect<string | undefined>;
  // Whether a step is held on `mountsKey` (the Dispatcher's count): Host
  // looks at the mount table every 2 s while one is, or while a fiber waits on
  // `untilMountsChange`.
  readonly waiting?: Effect.Effect<boolean>;
  // The Dispatcher, made after Host: which lane a step that asks for a slot is
  // in, and which steps wait on a key (`lease`).
  readonly dispatcher?: () =>
    | Pick<Dispatcher, "laneOf" | "heldOn" | "keysOf" | "codeOf" | "lastHold">
    | undefined;
  // Whether this is Arroxy's Flatpak.  A folder its sandbox doesn't share
  // with the computer can still be made and written there, in memory, and
  // goes with all it holds when Arroxy closes, so `folderState` refuses it.
  readonly sandboxed?: boolean;
  // Asks the Flatpak's document portal; a test answers for it.
  readonly askPortal?: AskPortal;
  // Arroxy's own folders, which no download goes to (`FolderBar`).
  readonly own?: ReadonlyArray<OwnFolder>;
  // More folders where drives mount, beside the OS's own, as a test marks one.
  readonly mountParents?: ReadonlyArray<string>;
  // How `watchFolders` watches a folder's tree, Node's by default.
  readonly watchTree?: WatchTree;
  // The home folder whose trash `trash` uses; the core user's by default.
  readonly home?: string;
  // The account's name and the machine's that diagnostics leave out, as the
  // OS says by default; a test names its own.
  readonly names?: { readonly user?: string; readonly host?: string };
  // Hands a file to the desktop's trash from inside the Flatpak,
  // `desktopTrash` by default; a test sets its own.
  readonly desktopTrash?: (file: string) => Promise<void>;
  // Sends a file to Windows' Recycle Bin, `recycleBin` by default; a test
  // sets its own; only the test of `recycleBin` itself touches the real one.
  readonly recycle?: typeof recycleBin;
  // What a drive's Recycle Bin takes, `binLimit` by default.
  readonly binLimit?: typeof binLimit;
  // Whether a site's host answers on a route: a HEAD through it by default
  // (routes.ts); a test gives its own, so no check reaches the network.
  readonly hostAnswers?: (route: Route, origin: string) => Effect.Effect<boolean>;
  // The proxy apps running here; the computer's own ports by default.
  readonly proxyApps?: Effect.Effect<ReadonlyArray<string>>;
  // Whether a link's host doesn't exist; the name servers by default.
  readonly linkHostMissing?: (unresolved: Unresolved) => Effect.Effect<boolean>;
  // What `open` starts the computer's own opener with; `systemOpener` by
  // default, a test sets its own so no program starts.
  readonly opener?: Opener;
  // Where usage reports go (the daemon's `--reports-url`), with a
  // machine; without, none are sent.
  readonly reports?: ReportsConfig;
  // What the user's settings stand changed to, by name, and the areas this
  // core turns off, whose settings and choices usage reports leave out.
  readonly changed?: Effect.Effect<Changed, unknown>;
  readonly off?: ReadonlyArray<Area>;
  // Where feedback goes (the daemon's `--feedback-url`); without, or without
  // a machine, the core offers no feedback.
  readonly feedback?: FeedbackConfig;
  // The version that runs, `APP_VERSION` by default.
  readonly version?: string;
  // The release notes the build ships, by default those of
  // `release-notes.json`, worded by the core's catalog.
  readonly notes?: NotesData;
  // Where the OS says this computer is (`readOsRegion`), which decides
  // whether usage reports ask first; the daemon passes it.  Without, reports
  // always ask.
  readonly region?: () => Promise<OsRegion>;
  // The import's question after old Arroxy (old-arroxy.ts,
  // `oldArroxyQuestion`), which reads old Arroxy's folder `place`: what
  // would come over, and the answer, read now and written by the effect it
  // gives, which Host runs in its own transaction.  Without, Host asks
  // nothing and answers no question.
  readonly oldArroxy?: OldArroxyQuestion;
  // How old downloads and Explore's sign-ins are found and brought over
  // (old-data.ts): a group with none here is never offered.
  readonly oldData?: OldDataParts;
  // How old Arroxy's look is read and given back (old-look.ts); without, it
  // is never looked for.
  readonly oldLook?: OldLookPart;
  // The core's own first-start questions Settings keeps (first-start.ts):
  // those that stand now, which the queue's record asks, and the dismiss
  // that answers where downloads go with the defaults as they are.
  readonly firstStart?: {
    readonly questions: Effect.Effect<ReadonlyArray<CoreQuestion>>;
    readonly answer: (ids: ReadonlyArray<string>, dryRun: boolean) => Effect.Effect<boolean>;
  };
}

// What the import's question shows, in the contract's terms.
export type ImportQuestion = Omit<
  typeof ImportRecordSchema.strict.Type,
  "_tag" | "ref" | "revision" | "message" | "notices" | "actions"
>;
// What an answer wrote: the import's report, the browser whose sign-ins
// came over, and the folders old Arroxy downloaded to.
export interface ImportAnswered {
  readonly report: Imported;
  readonly browser?: string;
  readonly folders: ReadonlyArray<string>;
  // The question's groups of settings the answer left unticked.
  readonly unticked?: ReadonlyArray<string>;
  // The answer took something over.
  readonly brought: boolean;
}
/** What the import's answer ticks: groups and profiles by name, or every one old Arroxy's file has when it comes. */
export type ImportTicked =
  | { readonly groups: ReadonlyArray<string>; readonly profiles: ReadonlyArray<string> }
  | "everything";
/** How an answer to the import's question went; `failed`: why the settings couldn't come over, the question still open. */
export type ImportOutcome =
  | "not_asked"
  | "answered"
  | "unchanged"
  | "done"
  | { readonly failed: NonNullable<Imported["failed"]> };
// Who answered it: the kind of client, and whether from the core's own
// computer, which alone may bring a program to run or a source of sign-ins.
export interface ImportBy {
  readonly client: string;
  readonly own: boolean;
}
export interface OldArroxyQuestion {
  readonly preview: (place: string) => Effect.Effect<ImportQuestion>;
  /** `more`: the person also brings what isn't its to bring, downloads or Explore's sign-ins. */
  readonly answer: (
    place: string,
    ticked: ImportTicked,
    at: Micros,
    more: boolean,
    by: ImportBy,
  ) => Effect.Effect<Effect.Effect<ImportAnswered, unknown>>;
}

// The core record's notices Host keeps: the tools' (tools.ts), and
// `updated`, this version's What's new until a client dismisses it,
// and each own tool's.  `releaseNotes`: it offers the
// running version's release notes (`Host.releaseNotes`); `dismiss`: a
// client may dismiss it; `reset`: the tool whose own file a client may
// unset, so Arroxy's runs again; `noInstall`: on a stuck tool's notice,
// why no command installs the user's own.
export type HostNotice = Omit<ToolsNotice, "code"> & {
  readonly code:
    | ToolsNotice["code"]
    | "updated"
    | "updated_asks"
    | "old_data_asks"
    | "old_data_came"
    | "aurora_back"
    | "aurora_offered"
    | "update_available"
    | "own_tool"
    | "own_tool_missing"
    | "database_held"
    | "disk_full"
    | "usage_reports_unanswered"
    | "usage_reports_uses_unanswered"
    | "usage_reports_on"
    | "terms_unanswered"
    | "terms_note"
    | "download_folder_unanswered"
    | "start_at_login_unanswered"
    | AskNotice["code"]
    | TipNotice["code"]
    | "telegram_key_gone"
    | "telegram_bot_taken"
    | "telegram_bot_stopped";
  // The Telegram bot's (telegram.ts): a client shows how it stands.
  readonly showTelegram?: true;
  // A first-start question's actions: `folder`, Keep sorted by kind and
  // Put every download in one folder; `login`, Start at login and Don't.
  readonly firstStartAsk?: "folder" | "login";
  // The usage reports notice's actions: `ask`, Allow and Don't
  // allow, as for `ask_uses`; `notice`, Keep them on and Turn off.  Each writes the setting, which is
  // the answer.
  readonly usageReports?: "ask" | "ask_uses" | "notice";
  // The asks' actions (asks.ts).
  readonly feedbackAsk?: AskNotice["feedbackAsk"];
  readonly starAsk?: AskNotice["starAsk"];
  // A tip's: the feature whose page its Show me opens (tips.ts).
  readonly page?: TipNotice["page"];
  readonly releaseNotes?: true;
  // The offered update's actions: Install, Stop or Restart to update.
  readonly offersUpdate?: true;
  readonly dismiss?: true;
  // The import's question, in place of Dismiss while it is open: the first
  // or the second, with Explore's sign-ins among what it lists, alone there
  // (`only`), or not.
  readonly importAsk?: { readonly second: boolean; readonly signIns: boolean | "only" };
  readonly reset?: string;
  readonly noInstall?: NoInstall;
  // Choose sites: the browser no site reads yet.
  readonly chooseSites?: { readonly browser: string };
  // About this computer's own window (old-look.ts), so only its own clients
  // read it: `device` is where its button acts.
  readonly look?: { readonly device: string };
};

export type Imported = typeof ImportedSchema.strict.Type;
// The `upgrade` column: what the upgrade from old Arroxy left Host.
// Written while the database is built with old Arroxy's folder, `place`,
// which says the import's question is open; once the user answers, at
// most once, with the import's report, which the `updated` notice
// carries, never one that failed but for an old Arroxy gone since
// (`mayYetCome`), the browser whose sign-ins came over but no site reads yet, and
// the folders old Arroxy downloaded to, for when its own settings can't be
// read any more (old-files.ts).  A record
// with no `place` was written by a core that imported as it built the
// database, so it holds its answer.  Host knows nothing of old Arroxy: the
// question and the report come finished, in the contract's terms.
// `brought`: the answer took something over; `unticked`: the groups of
// settings it left behind, which first start asks again (first-start.ts).
const UpgradeRecord = Schema.Struct({
  place: Schema.optionalKey(Schema.String),
  report: Schema.optionalKey(ImportedSchema.strict),
  browser: Schema.optionalKey(Schema.String),
  folders: Schema.Array(Schema.String),
  brought: Schema.optionalKey(Schema.Boolean),
  unticked: Schema.optionalKey(Schema.Array(Schema.String)),
  // What stood changed by what came over, so usage reports count each only
  // once the person changes it (uses.ts, `broughtBy`); absent for an answer
  // of a core that kept none.
  came: Schema.optionalKey(Changed),
  // What became of old Arroxy's look (old-look.ts); absent until decided.
  look: Schema.optionalKey(OldLook),
  // Old downloads and Explore's sign-ins (old-data.ts, `OldData`).
  data: Schema.optionalKey(
    Schema.Struct({
      downloads: Schema.optionalKey(ImportDownloads.strict),
      signIns: Schema.optionalKey(ImportSignIns.strict),
      accounts: Schema.optionalKey(
        Schema.Struct({
          downloads: Schema.optionalKey(Schema.Literals(["news", "own", "told"])),
          signIns: Schema.optionalKey(Schema.Literals(["news", "own", "told"])),
        }),
      ),
    }),
  ),
});
type WithPlace = UpgradeRecord & { readonly place: string };
// An answer that brought nothing since old Arroxy's settings couldn't be
// read, or written here, then: the next one may do better.
const mayYetCome = (r: Imported | undefined) => r?.failed !== undefined && r.failed !== "gone";
// The question is open: old Arroxy was found and no answer is written.
const asking = (u: UpgradeRecord | undefined): u is WithPlace =>
  u?.place !== undefined && u.report === undefined;
// The second question's notice, and the account of what it brought.
const OLD_DATA = "old_data";
const OLD_DATA_CAME = "old_data_came";
// Old Arroxy's look given back, or offered.
const OLD_LOOK = "old_look";
const noHosts: Effect.Effect<ReadonlyArray<string>> = Effect.succeed([]);
export type UpgradeRecord = typeof UpgradeRecord.Type;
const UpgradeJson = Schema.fromJsonString(UpgradeRecord);
const decodeUpgrade = Schema.decodeUnknownOption(UpgradeJson);
const encodeUpgrade = Schema.encodeSync(UpgradeJson);
// An upgrade's record and the install's heartbeat days (UTC `YYYY-MM-DD`).
export type Upgrade = UpgradeRecord & {
  readonly days: { readonly first?: string; readonly last?: string };
};
// `told_version` after an upgrade from a predecessor, which ran no release
// of this line: it differs from every version, so What's new is due, and
// only while it stands does the `updated` notice ask the import's question,
// then carry its report and, where a browser's sign-ins came over, Choose
// sites.
export const PREDECESSOR = "predecessor";

// Writes what an upgrade leaves Host into a database being built, before
// Host is made; each call replaces the last.  With no day known the last
// day is the one before `at`, so the install reads as of unknown age
// (`existing`), never new.
export const seedUpgrade = (sql: SqlClient.SqlClient, upgrade: Upgrade, at: Micros) => {
  const { days, ...stored } = upgrade;
  const last = days.last ?? utcDay(at - 86_400_000_000);
  return sql`UPDATE host_heartbeat SET first_day = ${days.first ?? null},
    last_day = ${last}, told_version = ${PREDECESSOR},
    upgrade = ${encodeUpgrade(stored)}`.pipe(Effect.asVoid);
};

// One of Host's recent tool setups, as it started or ended.  Host keeps
// the last `SETUP_LINES` in memory, so a restart starts them afresh.
export type SetupLine = SetupReport & { readonly at: Micros };
const SETUP_LINES = 50;

// The account's name, empty for a user with no passwd entry.
const accountName = (): string => {
  try {
    return os.userInfo().username;
  } catch {
    return "";
  }
};

// What a person sends to get help leaves out who they are and the secrets
// a tool's output carries: the home folder reads `~`, however a path
// writes it, a link's user and password `…`, the account's name as another
// folder and the machine's name `<user>` and `<host>`, and `redaction.ts`'s
// secrets and email addresses are replaced, in every string of `v`.  The
// home folder is matched whole, with either separator on Windows, and in
// any case on macOS and Windows, as paths there come.
export const redact = <T>(
  v: T,
  home: string,
  platform: string = process.platform,
  who: { readonly user?: string; readonly host?: string } = {},
): T => {
  const win = platform === "win32";
  // macOS's and Windows' disks ignore case by default, so paths come in any.
  const anyCase = win || platform === "darwin";
  const parts = home.split(win ? /[\\/]+/ : /\/+/).filter((p) => p !== "");
  const escaped = parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const lead = home.startsWith("/") || (win && /^[\\/]/.test(home)) ? "[\\\\/]+" : "";
  const homeAt =
    parts.length === 0
      ? undefined
      : new RegExp(
          `${lead}${escaped.join("[\\\\/]+")}(?=[\\\\/]|$|[^\\w.-])`,
          anyCase ? "gi" : "g",
        );
  const named = machineNames(who);
  const text = (t: string) =>
    redactSecrets(
      named(
        (homeAt === undefined ? t : t.replace(homeAt, "~")).replace(
          /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s/]*@/gi,
          "$1…@",
        ),
      ),
    );
  const walk = (x: unknown): unknown =>
    typeof x === "string"
      ? text(x)
      : Array.isArray(x)
        ? x.map(walk)
        : typeof x === "object" && x !== null
          ? Object.fromEntries(Object.entries(x).map(([k, y]) => [k, walk(y)]))
          : x;
  return walk(v) as T;
};

// Sends a file to Windows' Recycle Bin, through PowerShell, which reaches it
// with no native binary of Arroxy's built or shipped; the path goes in on its
// input, never into the command (`recycler`).  Wherever the call would
// delete the file for good, it touches nothing and answers `no_trash`: a
// drive that isn't fixed, as a network share or a removable drive, has no
// Recycle Bin, and on `volume` (its `{GUID}`, from the mount table, else
// asked of `mountvol`; a volume neither names has none) the user may have
// set theirs to delete at once, or too small to take the file.  A path the
// shell may not hold, or reads as another file's, is never given to it
// (`pathWont`).  A policy, the user's or the computer's (`NoRecycleFiles`, on
// when it isn't 0), can turn every bin off.  Fails when PowerShell does, and
// when Windows won't let it read one of these settings (the `throw` in
// `BIN_CAP`: without it `binLimit`'s PowerShell goes on past a failed read,
// to a wrong answer); `Offline` when it gives no answer in a while, as on a
// drive that stopped answering; PowerShell is stopped then.
// `binLimit` makes the same checks before a file is sent, for a caller that
// asks the person first; the call makes them again, since a setting may
// change in between.
const RECYCLE_MS = 60_000;
// Leaves in `$cap` the most bytes a file may have for the bin of `$root` to
// take it, none where it takes no file, with why in `$none`: `no_trash`, the
// drive has no bin, or `trash_off`, it is turned off; an error where a setting
// can't be read.  `$v` is the drive's volume where the caller knows it, else empty.
// A bin whose size the user never set holds 10% of its drive's first 40 GB
// and 5% of the rest (Windows Vista on): 5% of the drive is never more.
const BIN_CAP =
  "$cap = $null; $none = 'no_trash'; " +
  "try { $d = [System.IO.DriveInfo]::new($root) } catch { $d = $null }; " +
  "if ($null -ne $d -and $d.DriveType -eq 'Fixed') { " +
  "if (-not $v -and \"$(mountvol $root /L)\" -match '\\{[0-9a-fA-F-]+\\}') { $v = $Matches[0] }; " +
  "if ($v) { " +
  "$k = 'HKEY_CURRENT_USER\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume\\' + $v; " +
  "$p = '\\Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer'; " +
  "try { $max = [Microsoft.Win32.Registry]::GetValue($k, 'MaxCapacity', $null); " +
  "$nuke = [Microsoft.Win32.Registry]::GetValue($k, 'NukeOnDelete', $null); " +
  "$off = foreach ($h in 'HKEY_CURRENT_USER', 'HKEY_LOCAL_MACHINE') " +
  "{ [int][Microsoft.Win32.Registry]::GetValue($h + $p, 'NoRecycleFiles', $null) } } " +
  "catch { throw }; " +
  "if ($nuke -ne 1 -and -not ($off -ne 0)) " +
  "{ $cap = if ($null -ne $max) { [int64]$max * 1MB } else { [int64]($d.TotalSize / 20) } } " +
  "else { $none = 'trash_off' } } }; ";
// The shell's own `SHFileOperation`: FO_DELETE (3) with FOF_ALLOWUNDO |
// FOF_NO_UI (0x654); an aborted operation answers ERROR_CANCELLED (1223).
// Visual Basic's `FileSystem.DeleteFile` would be one line, but it ignores
// its `SendToRecycleBin` in a process that isn't user-interactive, as a
// service's or one started over SSH, and deletes the file for good there.
// The flags' NO_UI includes NOCONFIRMATION, so the shell too deletes for
// good what its bin can't take, unasked: hence the checks before it, and the
// full path, without which it ignores ALLOWUNDO.
// The call is declared in memory (Reflection.Emit), never compiled: `Add-Type`
// runs the C# compiler, which writes into TEMP and fails where TEMP's path has
// letters its code page lacks.  `SHFILEOPSTRUCTW` is written field by field
// at a 64-bit process's offsets (x64, ARM64, the only Windows Arroxy ships
// for): `wFunc` 8, `pFrom` 16 (the path, ended by two NULs), `fFlags` 32,
// `fAnyOperationsAborted` 36, 56 bytes in all, the rest zero.
const BIN_CALL =
  "$m = [System.Runtime.InteropServices.Marshal]; " +
  "$b = [System.Reflection.Emit.AssemblyBuilder]::DefineDynamicAssembly(" +
  "[System.Reflection.AssemblyName]::new('ArroxyRecycle'), 'Run')." +
  "DefineDynamicModule('ArroxyRecycle').DefineType('ArroxyRecycle', 'Public, Abstract, Sealed'); " +
  "$b.DefinePInvokeMethod('SHFileOperationW', 'shell32.dll', 'Public, Static, PinvokeImpl', " +
  "'Standard', [int], [Type[]]@([IntPtr]), 'Winapi', 'Unicode').SetImplementationFlags('PreserveSig'); " +
  "$shell = $b.CreateType(); " +
  "$op = $m::AllocHGlobal(56); ";
const SEND_TO_BIN =
  "$from = $m::StringToHGlobalUni($f + [char]0); " +
  "$m::Copy([byte[]]::new(56), 0, $op, 56); " +
  "$m::WriteInt32($op, 8, 3); $m::WriteIntPtr($op, 16, $from); " +
  "$m::WriteInt16($op, 32, [int16]0x654); " +
  "$r = $shell::SHFileOperationW($op); if ($r -eq 0 -and $m::ReadInt32($op, 36) -ne 0) { $r = 1223 }; " +
  "$m::FreeHGlobal($from); ";
const inPowerShell = (script: string, env: Readonly<Record<string, string>>, about: string) =>
  new Promise<string>((resolve, reject) =>
    execFile(
      osProgram("powershell"),
      ["-NoProfile", "-NonInteractive", "-Command", dotNetOnly + script],
      { env: { ...process.env, ...env }, windowsHide: true, timeout: RECYCLE_MS },
      (error, stdout) =>
        error === null
          ? resolve(stdout.trim())
          : reject(error.killed ? new Offline({ path: about }) : error),
    ),
  );
// Takes each line of its input as one file, its path and volume in base64 of
// UTF-8, since a console's code page lacks some letters, and answers each with
// one line: `trashed`, `no_trash`, or `error` with why in the same base64.
// The shell keeps a bin's size as it was at the process's first file, and
// deletes for good what is over it: once the drive's bin is another or takes
// another size, the answer is `again`, the file left for a new process.
const RECYCLER =
  dotNetOnly +
  "$u = [System.Text.Encoding]::UTF8; " +
  BIN_CALL +
  "while ($null -ne ($line = [Console]::In.ReadLine())) { " +
  "try { " +
  "$f, $v = foreach ($p in $line.Split(' ')) { $u.GetString([Convert]::FromBase64String($p)) }; " +
  "$other = $f -match '[. ](\\\\|$)'; " +
  "$f = [System.IO.Path]::GetFullPath($f); $root = [System.IO.Path]::GetPathRoot($f); " +
  BIN_CAP +
  `if ($null -eq $cap -or $other -or $f.Length -gt ${pathLimit("win32")} -or ` +
  "[System.IO.FileInfo]::new($f).Length -gt $cap) { $a = 'no_trash' } " +
  "elseif ($null -ne $began -and $began -ne \"$v $cap\") { $a = 'again' } " +
  `else { $began = "$v $cap"; ${SEND_TO_BIN}if ($r -ne 0) { throw ('SHFileOperation: ' + $r) }; $a = 'trashed' } ` +
  "} catch { $a = 'error ' + [Convert]::ToBase64String($u.GetBytes($_.Exception.Message)) }; " +
  "[Console]::Out.WriteLine($a) }";
// How long PowerShell waits for another file before it ends.
const RECYCLER_IDLE_MS = 5_000;
// Sends files to the bin one after another, through one PowerShell: its start
// takes most of a second, and a removal may send thousands.  It starts at the
// first file, and ends once none came for `RECYCLER_IDLE_MS`, as when the core
// ends, which closes its input.
const recycler = () => {
  interface Running {
    readonly child: ChildProcessWithoutNullStreams;
    // The file it is asked for now, if any.
    answer?: { readonly take: (line: string) => void; readonly fail: (e: unknown) => void };
  }
  let running: Running | undefined;
  let idle: NodeJS.Timeout | undefined;
  let last: Promise<unknown> = Promise.resolve();
  const start = (): Running => {
    const child = spawn(
      osProgram("powershell"),
      ["-NoProfile", "-NonInteractive", "-InputFormat", "None", "-Command", RECYCLER],
      // Never in a folder of the user's, which it would hold open.
      { cwd: process.env["SystemRoot"], windowsHide: true, stdio: "pipe" },
    );
    const r: Running = { child };
    let said = "";
    const ended = (e: unknown) => {
      if (running === r) running = undefined;
      r.answer?.fail(e);
    };
    child.stderr.setEncoding("utf8").on("data", (s: string) => (said = (said + s).slice(-2000)));
    createInterface({ input: child.stdout }).on("line", (line) => r.answer?.take(line));
    child.stdin.on("error", () => {}); // its end tells
    child.once("error", ended);
    child.once("close", (code) => ended(new Error(`PowerShell ended (${code}): ${said.trim()}`)));
    return r;
  };
  const send = (file: string, volume: string) =>
    new Promise<"trashed" | "no_trash">((resolve, reject) => {
      const r = (running ??= start());
      const done = () => {
        clearTimeout(late);
        delete r.answer;
      };
      const late = setTimeout(() => {
        done();
        running = undefined;
        r.child.kill();
        reject(new Offline({ path: file }));
      }, RECYCLE_MS);
      r.answer = {
        take: (line) => {
          done();
          if (line === "trashed" || line === "no_trash") return resolve(line);
          if (line === "again") {
            running = undefined;
            r.child.stdin.end();
            return resolve(send(file, volume));
          }
          const why = Buffer.from(line.replace(/^error /, ""), "base64").toString("utf8");
          reject(new Error(why));
        },
        fail: (e) => {
          done();
          reject(e);
        },
      };
      const words = [file, volume].map((s) => Buffer.from(s, "utf8").toString("base64"));
      r.child.stdin.write(`${words.join(" ")}\n`);
    });
  return (file: string, volume?: string, signal?: AbortSignal): Promise<"trashed" | "no_trash"> => {
    const sent = last.then(async () => {
      signal?.throwIfAborted();
      clearTimeout(idle);
      try {
        return await send(file, volume ?? "");
      } finally {
        const r = running;
        idle = setTimeout(() => {
          if (running === r) running = undefined;
          r?.child.stdin.end();
        }, RECYCLER_IDLE_MS);
      }
    });
    last = sent.catch(() => {});
    return sent;
  };
};
// One for each drive, so a drive that stopped answering holds up only its own
// files.
const recyclers = new Map<string, ReturnType<typeof recycler>>();
/**
 * Sends a file to its drive's Recycle Bin, or leaves it, `no_trash`, where that
 * wouldn't take it.  A file still waiting behind others when `signal` aborts
 * stays where it is.
 */
export const recycleBin: ReturnType<typeof recycler> = (file, volume, signal) => {
  const drive = path.parse(file).root.toLowerCase();
  let send = recyclers.get(drive);
  if (send === undefined) recyclers.set(drive, (send = recycler()));
  return send(file, volume, signal);
};
// The most bytes a file may have for the Recycle Bin of the drive `root`
// (`D:\\`) to take it, or why it takes none, by the checks `recycleBin`
// makes; fails as it does where they can't be made.
export const binLimit = async (
  root: string,
  volume?: string,
): Promise<number | "no_trash" | "trash_off"> => {
  const out = await inPowerShell(
    `$root = $env:ARROXY_ROOT; $v = $env:ARROXY_VOLUME; ${BIN_CAP}if ($null -eq $cap) { $none } else { "$cap" }`,
    { ARROXY_ROOT: root, ARROXY_VOLUME: volume ?? "" },
    root,
  );
  if (out === "no_trash" || out === "trash_off") return out;
  if (!/^\d+$/.test(out)) throw new Error(`the Recycle Bin of ${root}: ${out}`);
  return Number(out);
};

/**
 * Why the OS's trash wouldn't take a file, so deleting it is for good: it
 * takes none from the file's folder (`no_trash`), as on a drive that has none,
 * or it is turned off on the drive (`trash_off`); the file is larger than it
 * holds; its path is longer than the trash can take (`long_path`), or holds a
 * name that ends in a dot or a space (`odd_name`).
 */
export const trashWont = ["no_trash", "trash_off", "too_large", "long_path", "odd_name"] as const;
export type TrashTakes = "takes" | (typeof trashWont)[number];

// Moves a file to the OS's trash, where a user can take it back: the
// Finder's on macOS, Windows' Recycle Bin (`recycle`), and the
// freedesktop.org one on Linux and the BSDs, with the note its file managers
// read to restore it.  A file on another volume than the home goes to that
// volume's own trash, where the OS's file manager puts it (`volumeTrash`),
// never copied into the home's (library.ts, "Removes a result").
// `no_trash`, the file left where it was, when its volume's trash can't take
// it (only Windows tells, `recycle`).  Fails when the trash refuses it, the
// file left where it was.  Every call on the file goes through `files`,
// Host's guarded service, so a drive that doesn't answer fails `Offline`,
// before PowerShell runs too.
export const trashFile = (
  file: string,
  platform: NodeJS.Platform,
  home: string,
  files: Files,
  dataHome = path.join(home, ".local", "share"), // XDG_DATA_HOME
  recycle: (file: string, signal: AbortSignal) => Promise<"trashed" | "no_trash"> = (f, signal) =>
    recycleBin(f, undefined, signal),
  uid: number = process.getuid?.() ?? 0,
): Effect.Effect<"trashed" | "no_trash", unknown> =>
  Effect.gen(function* () {
    const st = yield* files.stat(file);
    if (st === undefined) return "trashed";
    if (platform === "win32") {
      const r = yield* Effect.tryPromise({
        try: (signal) => recycle(file, signal),
        catch: (e) => e,
      });
      if (r === "trashed" && (yield* files.exists(file)))
        return yield* Effect.fail(new Error(`${file} is still there`));
      return r;
    }
    const mac = platform === "darwin";
    // The volume's top is found from where the file really is, so a linked
    // folder isn't taken for it.
    const real = path.join(yield* files.realpath(path.dirname(file)), path.basename(file));
    // On the home trash's own drive: the home's on macOS, $XDG_DATA_HOME's
    // elsewhere, which may be another drive than the home.
    const top =
      st.dev === (yield* devOf(mac ? home : dataHome, files))
        ? undefined
        : yield* topOf(real, st.dev, files);
    const root =
      top !== undefined
        ? yield* volumeTrash(top, mac, uid, files)
        : mac
          ? path.join(home, ".Trash")
          : path.join(dataHome, "Trash");
    const into = mac ? root : path.join(root, "files");
    yield* files.mkdir(into);
    const ext = path.extname(file);
    const base = path.basename(file, ext);
    let name = path.basename(file);
    for (let n = 2; yield* files.exists(path.join(into, name)); n++) name = `${base} ${n}${ext}`;
    // The note goes first, claiming the name, as the spec has it, and goes
    // again when the move fails, so no file manager lists what isn't there.
    const note = mac ? undefined : path.join(root, "info", `${name}.trashinfo`);
    if (note !== undefined) {
      yield* files.mkdir(path.join(root, "info"));
      const at = new Date().toISOString().slice(0, 19);
      // A volume's trash names the file from the volume's top folder, so
      // the note holds wherever the volume mounts next.
      const was = top === undefined ? file : path.relative(top, real);
      yield* files.write(note, `[Trash Info]\nPath=${encodeURI(was)}\nDeletionDate=${at}\n`);
    }
    yield* files
      .rename(file, path.join(into, name))
      .pipe(
        Effect.tapError(() =>
          note === undefined ? Effect.void : Effect.ignore(files.remove(note)),
        ),
      );
    return "trashed";
  });

// How long the desktop has to answer: D-Bus's own calls give up sooner.
const DESKTOP_TRASH_MS = 60_000;
// Hands a file to the desktop's trash from inside the Flatpak: `gio`, which
// its runtime has, asks the desktop's trash portal there, a program outside
// the sandbox.  Fails with what it said when the desktop refuses the file,
// or has no such portal.  It also refuses a file the person can't write to,
// and a link, since the portal is handed the file opened for writing.
const desktopTrash = (file: string) =>
  new Promise<void>((resolve, reject) =>
    execFile("gio", ["trash", "--", file], { timeout: DESKTOP_TRASH_MS }, (error, _, stderr) =>
      error === null ? resolve() : reject(new Error(stderr.trim() || error.message)),
    ),
  );
// Moves a file to the trash from inside the Flatpak, as `trashFile` does
// anywhere else.  The sandbox can't do it itself: the trash its own
// XDG_DATA_HOME names is one no file manager shows, and each folder it is
// given is a mount of its own, which no rename leaves.  `send` answering
// isn't the file having gone, so that is read again: "trashed" is said only
// of a file no longer there.
const trashFromSandbox = (
  file: string,
  files: Files,
  send: (file: string) => Promise<void>,
): Effect.Effect<"trashed", unknown> =>
  Effect.gen(function* () {
    if (!(yield* files.exists(file))) return "trashed" as const;
    yield* Effect.tryPromise({ try: () => send(file), catch: (e) => e });
    if (yield* files.exists(file)) return yield* Effect.fail(new Error(`${file} is still there`));
    return "trashed" as const;
  });

// The device of `p`, or of the nearest folder above it, as a home not
// made yet will be on.
const devOf = (p: string, files: Files): Effect.Effect<number | undefined, unknown> =>
  Effect.gen(function* () {
    for (let at = p; ; at = path.dirname(at)) {
      const st = yield* files.stat(at);
      if (st !== undefined) return st.dev;
      if (path.dirname(at) === at) return undefined;
    }
  });

// The top folder of the volume `file` is on: the highest folder above it
// on its device `dev`.
const topOf = (file: string, dev: number, files: Files): Effect.Effect<string, unknown> =>
  Effect.gen(function* () {
    let dir = path.dirname(file);
    for (;;) {
      const up = path.dirname(dir);
      if (up === dir || (yield* files.stat(up))?.dev !== dev) return dir;
      dir = up;
    }
  });

// A volume's own trash for user `uid`, made when missing: on macOS the
// Finder's `.Trashes/<uid>`; elsewhere the freedesktop.org trash spec's
// `.Trash/<uid>` when an administrator made `.Trash` (a folder, not a
// link, with the sticky bit), else `.Trash-<uid>`.  As the spec asks, a
// trash folder is used only when it is a real folder, not a link, that
// `uid` owns, so another user can't read or swap what goes in it (its
// mode isn't checked: a FAT or exFAT drive reports every folder open to
// all); the Finder's shared `.Trashes` must be a real folder that is
// sticky or `uid`'s.  Fails when the volume takes neither, as a
// read-only one does.
const volumeTrash = (
  top: string,
  mac: boolean,
  uid: number,
  files: Files,
): Effect.Effect<string, unknown> =>
  Effect.gen(function* () {
    const sticky = (st: FileStat) => (st.mode & 0o1000) !== 0;
    // The user's own trash folder, made when missing, or a failure.
    const ownFolder = (own: string) =>
      Effect.gen(function* () {
        yield* files.mkdir(own, 0o700);
        const st = yield* files.lstat(own);
        if (st === undefined || !st.dir || st.link || st.uid !== uid)
          return yield* Effect.fail(new Error(`${own} isn't a trash folder of this user's own`));
        return own;
      });
    if (mac) {
      const trashes = path.join(top, ".Trashes");
      if (!(yield* files.exists(trashes))) {
        yield* files.mkdir(trashes);
        // As the Finder makes it: each user may add their own folder.
        yield* Effect.ignore(files.chmod(trashes, 0o1333));
      }
      const shared = yield* files.lstat(trashes);
      if (
        shared === undefined ||
        !shared.dir ||
        shared.link ||
        (!sticky(shared) && shared.uid !== uid)
      )
        return yield* Effect.fail(new Error(`${trashes} isn't a trash folder`));
      return yield* ownFolder(path.join(trashes, String(uid)));
    }
    const shared = yield* files.lstat(path.join(top, ".Trash"));
    if (shared !== undefined && shared.dir && !shared.link && sticky(shared)) {
      const own = yield* Effect.result(ownFolder(path.join(top, ".Trash", String(uid))));
      if (own._tag === "Success") return own.success;
    }
    return yield* ownFolder(path.join(top, `.Trash-${uid}`));
  });

const MARK_MS = 10_000;
// The bytes of paths one `xattr` takes, well under macOS's 1 MiB for a
// command line with its environment, and how many files at most, so a run
// on a slow share still ends within `MARK_MS`.
const MARK_ARGS = 256 * 1024;
const MARK_FILES = 100;
// Whether a file holds the mark of a download: `refused` only when its drive
// has no place for one, as FAT hasn't on Windows (macOS keeps it there in a
// `._` file beside, which moves with the file); `untold` where this system has
// no such mark, or the file couldn't be marked now: it is gone or closed to us,
// another program holds it, or its drive didn't answer in time.
export type Marked = "kept" | "refused" | "untold";
// What Windows answers a stream on a drive without them, the file being there.
const streamless = new Set(["ENOENT", "EINVAL", "ENOTSUP"]);
// Marks files as downloaded from the internet, as browsers do,
// so the OS warns before running a program or opening a document
// with macros from one, wherever the user opens it: on Windows the
// `Zone.Identifier` stream (the Internet zone, with `link` as where it came
// from, with any user name and password left out, as Chrome does), on
// macOS the `com.apple.quarantine` attribute, as Chrome writes it, through
// the OS's own `xattr`, since Node has no call for it, one process for
// many files.  Linux has no system-wide mark, so nothing is written there.
// Never fails, and gives up on a drive that doesn't answer within `MARK_MS`
// for a run of up to `MARK_FILES`.  Answers for each file in turn, from the
// mark read back; one it can't mark leaves the rest marked.
export const markDownloaded = (
  paths: ReadonlyArray<string>,
  link: string,
  platform: NodeJS.Platform,
  files: Files,
  at: Date = new Date(),
): Effect.Effect<ReadonlyArray<Marked>> => {
  if (platform === "win32") {
    const from = URL.parse(link);
    if (from !== null) from.username = from.password = "";
    const zone = `[ZoneTransfer]\r\nZoneId=3\r\n${from === null ? "" : `HostUrl=${from.href}\r\n`}`;
    // A folder that closes every file to us is waited on once, not per file.
    let waited = false;
    return Effect.forEach(paths, (file) => {
      const there = Effect.orElseSucceed(files.exists(file), () => false);
      return Effect.gen(function* () {
        // Only onto a file that is there: writing a stream makes its file.
        if (!(yield* there)) return "untold";
        const stream = `${file}:Zone.Identifier`;
        const write = files.write(stream, zone);
        const wrote = yield* Effect.result(waited ? write : onceLetGo(platform, write));
        if (wrote._tag === "Success")
          return (yield* files.exists(stream)) ? "kept" : (yield* there) ? "refused" : "untold";
        if (streamless.has(codeOf(wrote.failure))) return (yield* there) ? "refused" : "untold";
        waited = true;
        return "untold";
      }).pipe(Effect.orElseSucceed((): Marked => "untold"));
    });
  }
  if (platform !== "darwin") return Effect.succeed(paths.map(() => "untold"));
  const name = "com.apple.quarantine";
  const value = `0081;${Math.floor(at.getTime() / 1000).toString(16)};Arroxy;`;
  // How a call of `xattr` on every file of `of` ended, in the words of its
  // errors: `without` where a drive has no such attributes, or none is there.
  const xattr = (args: ReadonlyArray<string>, of: ReadonlyArray<string>) =>
    Effect.callback<"done" | "without" | "failed" | "late">((resume) => {
      execFile(
        "/usr/bin/xattr",
        [...args, ...of],
        { timeout: MARK_MS, env: { LC_ALL: "C" } },
        (error, _out, said) =>
          resume(
            Effect.succeed(
              error === null
                ? "done"
                : error.killed === true
                  ? "late"
                  : /Operation not supported|No such xattr/.test(said)
                    ? "without"
                    : "failed",
            ),
          ),
      );
    }).pipe(
      Effect.timeout(MARK_MS),
      Effect.orElseSucceed(() => "late" as const),
    );
  const mark = (of: ReadonlyArray<string>) =>
    Effect.gen(function* () {
      const written = yield* xattr(["-w", name, value], of);
      return written === "done" ? yield* xattr(["-p", name], of) : written;
    });
  const runs: Array<Array<string>> = [];
  let bytes = Infinity;
  for (const file of paths) {
    const b = Buffer.byteLength(file) + 1;
    if (bytes + b > MARK_ARGS || runs.at(-1)!.length >= MARK_FILES) {
      runs.push([]);
      bytes = 0;
    }
    runs.at(-1)!.push(file);
    bytes += b;
  }
  return Effect.map(
    Effect.forEach(runs, (run) =>
      Effect.gen(function* () {
        const together = yield* mark(run);
        if (together === "done") return run.map((): Marked => "kept");
        // Its one answer is for them all, so each is asked alone, until the
        // drive stops answering.
        const marks: Array<Marked> = [];
        let late = together === "late";
        for (const file of run) {
          const alone = late ? "late" : run.length === 1 ? together : yield* mark([file]);
          late = alone === "late";
          marks.push(alone === "done" ? "kept" : alone === "without" ? "refused" : "untold");
        }
        return marks;
      }),
    ),
    (marks) => marks.flat(),
  );
};

export const makeHost = (
  onKey: (key: string) => Effect.Effect<void>,
  machine?: HostMachine,
  options: HostOptions = {},
) => {
  let settings: HostSettings = options.settings ?? {};
  let homesRead: Homes | undefined;
  const homesNow: Effect.Effect<Homes> = Effect.suspend(() =>
    homesRead === undefined
      ? Effect.tap(homes(platform, options.sandboxed === true), (h) =>
          Effect.sync(() => void (homesRead = h)),
        )
      : Effect.succeed(homesRead),
  );
  const slots = (r: Resource) => Math.max(1, Math.floor(settings.slots?.[r] ?? unsetSlots(r)));
  // The speed limit among the downloads, Start now's extra ones included.
  // Probes take no share, and Host's own downloads, of tools and Arroxy's
  // updates, are outside it.
  const shares = makeShares(() => ({ limit: settings.speedLimit, slots: slots("network") }));

  // Whether each route answers, for Sites' attempts and Host's own
  // downloads alike.
  const routes = makeRoutes(onKey, options.hostAnswers, options.linkHostMissing);
  const route = machine === undefined ? undefined : currentRoute(routes, machine.routeTo);
  const routeOffers: ReturnType<typeof makeRouteOffers> | undefined =
    machine?.routeFacts === undefined
      ? undefined
      : makeRouteOffers({
          facts: machine.routeFacts,
          look: options.proxyApps ?? proxyApps(),
          waits: Effect.map(
            machine.unanswered ?? Effect.succeed(false),
            (step): boolean => step || tools?.unreachable() === true,
          ),
          changed: Effect.andThen(
            machine.onRouteOffers ?? Effect.void,
            machine.onChange ?? Effect.void,
          ),
        });
  const setups: Array<SetupLine> = [];
  // Whether reports ask first here (consent.ts).  Without a region to
  // read, as in tests, it asks, so nothing goes out unanswered.
  const consent = makeConsent({
    region: options.region ?? (() => Promise.resolve(noRegion)),
    listed: () => tools?.consentRegions() ?? [],
  });
  // What was used on a day, kept only where reports go somewhere and may say it.
  const mayMark = (mark: string) => consent.permitMark(settings.usageReports, wordsOf(mark));
  const uses =
    machine === undefined || options.reports === undefined
      ? undefined
      : makeUses(machine.sql, (mark) => mayMark(mark) !== undefined);
  // Which button answered what comes over, where it may not be noted yet: the
  // question about reports comes after it, so it waits for the first start's end.
  let importButton: FirstStartMark | undefined;
  const standsChanged = options.changed ?? Effect.succeed(nothingChanged);
  const reports =
    machine === undefined || route === undefined || options.reports === undefined
      ? undefined
      : makeReports(options.reports, {
          sql: machine.sql,
          route,
          permit: () => consent.permit(settings.usageReports),
          permitProofs: () => consent.permitMark(settings.usageReports, PROOF_WORDS),
          region: consent.region,
          ...(uses === undefined
            ? {}
            : {
                uses: {
                  kept: uses,
                  permit: mayMark,
                  standing: Effect.zipWith(
                    standsChanged,
                    Effect.suspend(() => toldNow),
                    (c, t) =>
                      usesOfChanged(
                        c,
                        Option.getOrUndefined(t.upgrade)?.came ?? nothingChanged,
                        options.off ?? [],
                      ),
                  ),
                },
              }),
        });
  // The queue record's notice about usage reports, while the user hasn't
  // answered: the question where reports wait for it, the notice where they
  // go out from the first start.  None where nothing reports.
  // While the import's question is open it is the one first-start question
  // (the import carries old Arroxy's reports choice, so its answer may
  // settle this one), so the reports question waits; nothing is sent
  // meanwhile, as unanswered means.  The notice where reports already go out
  // stays: they are sent, and the user is told.
  const reportsNotice = Effect.gen(function* () {
    const which = reports === undefined ? undefined : consent.notice(settings.usageReports);
    if (which === undefined) return [];
    const t = yield* toldNow;
    if (
      which === "ask" &&
      options.oldArroxy !== undefined &&
      asking(Option.getOrUndefined(t.upgrade))
    )
      return [];
    const id = {
      ask: "usage_reports_unanswered",
      ask_uses: "usage_reports_uses_unanswered",
      notice: "usage_reports_on",
    } as const satisfies { readonly [K in typeof which]: HostNotice["code"] };
    const code = id[which];
    const n: HostNotice = { id: code, code, params: {}, at: t.at, usageReports: which };
    return [n];
  });
  // The notice while downloads added in the window wait for a person to read what
  // Arroxy is for.  Unlike the others it isn't held back while the import's
  // question stands, since downloads already wait for it.
  const termsNotice = Effect.gen(function* () {
    const asked = settings.termsAsked;
    if (asked === undefined) return [];
    const t = yield* toldNow;
    const n: HostNotice = {
      id: "terms_unanswered",
      code: "terms_unanswered",
      params: { updated: asked.since !== undefined },
      at: t.at,
    };
    return [n];
  });
  // The note in its place for who adds without the page, once each.
  const termsNote = (reader: string) =>
    Effect.gen(function* () {
      if (sql === undefined || settings.termsAsked === undefined) return [];
      const first = yield* sql`INSERT INTO host_terms_noted (reader) VALUES (${reader})
        ON CONFLICT DO NOTHING RETURNING reader`;
      if (first.length === 0) return [];
      const n: HostNotice = {
        id: "terms_note",
        code: "terms_note",
        params: { page: TERMS_PAGE },
        at: yield* now,
      };
      return [n];
      // A drive that takes no write now costs the note, never what it came with.
    }).pipe(Effect.orElseSucceed((): ReadonlyArray<HostNotice> => []));
  // The queue record's notice for each of the core's first-start questions
  // Settings keeps that stands; the import's is What's new's.
  const firstStartNotices = Effect.gen(function* () {
    if (options.firstStart === undefined) return [];
    const questions = yield* options.firstStart.questions;
    const t = yield* toldNow;
    return questions.flatMap((q): ReadonlyArray<HostNotice> => {
      if (q === "import") return [];
      const id = questionNotice[q];
      return [{ id, code: id, params: {}, at: t.at, firstStartAsk: q }];
    });
  });
  const tools =
    machine?.tools === undefined || route === undefined
      ? undefined
      : makeTools(machine.tools, {
          route,
          wanted: machine.wanted,
          stamp: machine.stamp,
          onKey,
          ...(machine.onChange === undefined ? {} : { onChange: machine.onChange }),
          ...(machine.onRefused === undefined ? {} : { onRefused: machine.onRefused }),
          ...(machine.onReportsDefault === undefined
            ? {}
            : { onConsentPlaces: machine.onReportsDefault }),
          ...(machine.onExtensionStores === undefined
            ? {}
            : { onExtensionStores: machine.onExtensionStores }),
          ...(machine.onProgress === undefined ? {} : { onProgress: machine.onProgress }),
          onUnreachable: routeOffers?.wanted ?? Effect.void,
          onSetup: (r) =>
            Effect.andThen(
              Effect.flatMap(now, (at) =>
                Effect.sync(() => {
                  setups.push({ ...r, at });
                  if (setups.length > SETUP_LINES) setups.shift();
                }),
              ),
              Effect.andThen(
                r.outcome === "ok" || r.outcome === "failed"
                  ? (machine.tell?.({
                      of: "tool",
                      tool: r.tool,
                      version: r.version,
                      outcome: r.outcome,
                    }) ?? Effect.void)
                  : Effect.void,
                reports?.onSetup(r) ?? Effect.void,
              ),
            ),
        });
  // What's new, a line on the core's record once per version for every
  // client: while the version whose `updated` notice a client last
  // dismissed (`told_version` on the heartbeat row) isn't the running one,
  // the queue's record carries the notice with its release notes' page,
  // and any client's Dismiss writes the running version.  Kept here: the
  // version told, read once, and since when this start has shown it.  A
  // database no version has read yet takes the running one: a new install
  // tells nothing.  That first read writes, so `start` makes it before any
  // client can read a record, whose read can't write.  Why: a dialog only
  // the desktop shows tells a CLI or phone user nothing, and a file beside
  // the database would be lost with no backup and tell again.
  const version = options.version ?? APP_VERSION;
  const updatedId = `updated:${version}`;
  const updateAvailableId = (offered: string) => `update_available:${offered}`;
  const sql = machine?.sql ?? options.sql;
  const parts = options.oldData ?? {};
  // What the last look found of old downloads and Explore's sign-ins still
  // undecided, once the first question has its answer.  In memory: each
  // start looks again (`lookForOldData`).
  let unasked: Offers = {};
  // The second question is open, about those alone (old-data.ts).  It
  // settles nothing first start asks, so unlike the first it holds no other
  // question back.
  const askingAgain = (u: UpgradeRecord | undefined): u is WithPlace =>
    u?.place !== undefined &&
    u.report !== undefined &&
    offersSome(undecided(unasked, u.data ?? {}));
  let seen:
    | {
        readonly version: string;
        readonly at: Micros;
        readonly upgrade: Option.Option<UpgradeRecord>;
      }
    | undefined;
  const notesData = options.notes ?? shippedNotes;
  // The release `t` names, as the notes take it: none for a predecessor.
  const toldRelease = (t: { readonly version: string }) =>
    t.version === PREDECESSOR ? undefined : t.version;
  const toldNow = Effect.gen(function* () {
    if (seen !== undefined) return seen;
    let told = version;
    let upgrade: Option.Option<UpgradeRecord> = Option.none();
    if (sql !== undefined) {
      const [row] = yield* sql<{
        told_version: string | null;
        upgrade: string | null;
      }>`SELECT told_version, upgrade FROM host_heartbeat`;
      if (row?.told_version == null)
        yield* sql`UPDATE host_heartbeat SET told_version = ${version}
          WHERE told_version IS NULL`;
      else told = row.told_version;
      if (row?.upgrade != null) upgrade = decodeUpgrade(row.upgrade);
      // An earlier release kept an answer that failed as the last one: its
      // question is asked again, by What's new as after the upgrade.
      const stored = Option.getOrUndefined(upgrade);
      if (stored?.place !== undefined && mayYetCome(stored.report)) {
        const { report: _, brought: __, unticked: ___, ...open } = stored;
        told = PREDECESSOR;
        upgrade = Option.some(open);
        yield* sql`UPDATE host_heartbeat SET told_version = ${told},
          upgrade = ${encodeUpgrade(open)}`;
      }
    }
    return (seen ??= { version: told, at: yield* now, upgrade });
  }).pipe(Effect.orDie);
  // The offered update's notice for every client, until one dismisses it:
  // `update_dismissed` on the heartbeat row holds the version dismissed, read
  // once, so a newer one is offered again.  Why a notice and not a client's
  // own flag: a dismissal on the desktop reaches the phone and the CLI too.
  let updateDismissed: string | null | undefined;
  const dismissedUpdate = Effect.gen(function* () {
    if (updateDismissed !== undefined) return updateDismissed;
    if (sql === undefined) return (updateDismissed = null);
    const [row] = yield* sql<{
      update_dismissed: string | null;
    }>`SELECT update_dismissed FROM host_heartbeat`;
    return (updateDismissed = row?.update_dismissed ?? null);
  }).pipe(Effect.orDie);
  const updateNotice = Effect.gen(function* () {
    const u = machine?.update?.current();
    if (u === undefined || (yield* dismissedUpdate) === u.version) return [];
    const t = yield* toldNow;
    const n: HostNotice = {
      id: updateAvailableId(u.version),
      code: "update_available",
      params: { version: u.version, current: version },
      at: t.at,
      offersUpdate: true,
      dismiss: true,
    };
    return [n];
  });
  // The asks for feedback and for a star (asks.ts), where the core has an
  // address for feedback.
  const asks = makeAsks({
    sql,
    enabled: machine !== undefined && route !== undefined && options.feedback !== undefined,
    onChange: machine?.onChange,
    note: uses?.note,
  });
  // The day's tip (tips.ts), kept off until Settings has said whether to show any.
  const tips =
    machine === undefined
      ? undefined
      : makeTips({
          sql: machine.sql,
          version,
          on: () => settings.showTips === true,
          off: options.off ?? [],
          onChange: machine.onChange ?? Effect.void,
        });
  const feedback: Feedback | undefined =
    machine === undefined || route === undefined || options.feedback === undefined
      ? undefined
      : makeFeedback(options.feedback, { route, onSent: asks.feedbackSent, sql: machine.sql });
  const whatsNew = Effect.map(toldNow, (t): ReadonlyArray<HostNotice> => {
    if (t.version === version) return [];
    const upgrade = t.version === PREDECESSOR ? Option.getOrUndefined(t.upgrade) : undefined;
    if (asking(upgrade))
      return options.oldArroxy === undefined
        ? []
        : [
            {
              id: updatedId,
              code: "updated_asks",
              params: { version },
              at: t.at,
              releaseNotes: true,
              importAsk: { second: false, signIns: parts.signIns !== undefined },
            },
          ];
    return [
      {
        id: updatedId,
        code: "updated",
        params: {
          version,
          ...(upgrade?.report === undefined
            ? {}
            : {
                imported: {
                  ...upgrade.report,
                  // An answer given before this core could bring them named them left.
                  left: stillLeft(parts, upgrade.report.left),
                  ...accountsAt(upgrade.data, "news"),
                },
              }),
        },
        at: t.at,
        releaseNotes: true,
        dismiss: true,
        ...(upgrade?.browser === undefined
          ? {}
          : {
              chooseSites: { browser: upgrade.browser },
            }),
      },
    ];
  });
  // The second question, and the account of what it brought until
  // dismissed.  Both stand apart from What's new, which a person who
  // answered the first question may have dismissed long ago.
  const oldDataNotices = Effect.map(toldNow, (t): ReadonlyArray<HostNotice> => {
    const u = Option.getOrUndefined(t.upgrade);
    if (options.oldArroxy === undefined) return [];
    const own = accountsAt(u?.data, "own");
    const imported: Imported = {
      came: { settings: 0, profiles: 0, signInSource: false },
      left: [],
      ...own,
    };
    return [
      ...(askingAgain(u)
        ? [
            {
              id: OLD_DATA,
              code: "old_data_asks" as const,
              params: {},
              at: t.at,
              importAsk: { second: true, signIns: signInsIn(undecided(unasked, u.data ?? {})) },
            },
          ]
        : []),
      ...(Object.keys(own).length === 0
        ? []
        : [
            {
              id: OLD_DATA_CAME,
              code: "old_data_came" as const,
              params: { imported },
              at: t.at,
              dismiss: true as const,
            },
          ]),
    ];
  });
  // Aurora given back or offered, until answered.
  const oldLookNotices = Effect.gen(function* () {
    const t = yield* toldNow;
    const look = Option.getOrUndefined(t.upgrade)?.look;
    if (options.oldLook === undefined || (look !== "given" && look !== "offered")) return [];
    const { id: device, wears } = yield* options.oldLook.device;
    if (!tellsLook(look, wears)) return [];
    return [
      {
        id: OLD_LOOK,
        code: look === "given" ? ("aurora_back" as const) : ("aurora_offered" as const),
        params: {},
        at: t.at,
        look: { device },
        dismiss: true as const,
      },
    ] satisfies ReadonlyArray<HostNotice>;
  });
  // Writes what `change` makes of the stored upgrade record, in one
  // transaction with whatever else `change` writes; undefined writes
  // nothing.  Answers whether it wrote.
  const changeUpgrade = (
    change: (stored: UpgradeRecord) => Effect.Effect<UpgradeRecord | undefined, unknown>,
    // Runs once it is written, before anyone is told.
    wrote: () => void = () => {},
  ): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      if (sql === undefined) return false;
      const record = yield* sql
        .withTransaction(
          Effect.gen(function* () {
            const [row] = yield* sql<{
              upgrade: string | null;
            }>`SELECT upgrade FROM host_heartbeat`;
            const stored =
              row?.upgrade == null ? undefined : Option.getOrUndefined(decodeUpgrade(row.upgrade));
            const next = stored === undefined ? undefined : yield* change(stored);
            if (next !== undefined)
              yield* sql`UPDATE host_heartbeat SET upgrade = ${encodeUpgrade(next)}`;
            return next;
          }),
        )
        .pipe(Effect.orDie);
      if (record === undefined) return false;
      seen = { ...(yield* toldNow), upgrade: Option.some(record) };
      wrote();
      if (machine?.onChange !== undefined) yield* machine.onChange;
      return true;
    });
  // A look was picked on a device: news of Aurora that the pick made untrue is
  // over, and doesn't come back with a later one.
  const lookPicked = Effect.gen(function* () {
    const look = Option.getOrUndefined((yield* toldNow).upgrade)?.look;
    if (options.oldLook === undefined || (look !== "given" && look !== "offered")) return;
    if (tellsLook(look, (yield* options.oldLook.device).wears)) return;
    yield* changeUpgrade((stored) => Effect.succeed({ ...stored, look: "told" as const }));
  });
  // Whether What's new still tells of the upgrade from old Arroxy.
  const newsUp = Effect.map(toldNow, (t) => t.version === PREDECESSOR && t.version !== version);
  // Open while old downloads may wait to be brought over (`oldData` below).
  const toBring = Latch.makeUnsafe(true);
  // Opened to stop bringing them, once a reset leaves them behind.
  const leftBehindNow = Latch.makeUnsafe(false);
  let bringing = false;
  const used: Record<Resource, number> = { network: 0, probe: 0, cpu: 0, gpu: 0, upload: 0 };
  // Of those, the leases taken past the slots (`lease`).
  const past: Record<Resource, number> = { network: 0, probe: 0, cpu: 0, gpu: 0, upload: 0 };
  // And those that run aside, at a site where none ran.
  let aside = 0;
  // How many look-up leases each site has: all of them, and those not past the slots.
  const lookingUpAt = new Map<string, { all: number; inTurn: number }>();
  const taken = (r: Resource) => used[r] - past[r] - (r === "probe" ? aside : 0);
  const isFull = (r: Resource) => taken(r) >= slots(r);
  // One aside leaves the slots free, so a site is held to their number itself.
  const isFullFor = (r: Resource, site: string | undefined) =>
    isFull(r) || (site !== undefined && (lookingUpAt.get(site)?.inTurn ?? 0) >= slots(r));
  // Whether the last look-up slot went to a step in the question lane (`lease`).
  let askedLast = false;
  // Whether a step of the queue, or a Start now, waits for a slot of `r`.
  const othersWait = (r: Resource) => {
    const d = options.dispatcher?.();
    return (
      d
        ?.heldOn(slotKey(r))
        .some(
          (s) =>
            d.laneOf(s) !== "question" && d.codeOf(s) === "slot" && d.lastHold(s)?.code === "slot",
        ) === true
    );
  };
  // Wakes every step that waits for a slot of `r`.
  const freed = (r: Resource) => Effect.andThen(onKey(slotKey(r)), onKey(askedKey(r)));
  const platform = process.platform;
  const volumes = volumeStore(options.sql);
  const osTable = options.mounts ?? readMounts(platform);
  const pickedOwn = ownFolders({
    changed: Effect.andThen(
      Effect.sync(() => signal()),
      machine?.onChange ?? Effect.void,
    ),
    runtime: process.env["XDG_RUNTIME_DIR"],
    ...(options.askPortal === undefined ? {} : { ask: options.askPortal }),
  });
  const readTable =
    options.sandboxed === true
      ? Effect.flatMap(
          osTable,
          pickedLook({ ...pathOps, noAnswer: NO_ANSWER_MS }, undefined, pickedOwn.seen),
        )
      : osTable;
  const mountParents = [...osMountParents, ...(options.mountParents ?? [])];

  // Each change Host sees: the mount table changed, or a volume that gave
  // no answer answers again.  `changes` counts them; `next` settles at
  // the next one; `told`, the last one `watching` emitted `mountsKey` for.
  let changes = 0;
  let told = 0;
  let next = Promise.withResolvers<void>();
  const signal = () => {
    changes++;
    next.resolve();
    next = Promise.withResolvers();
    wake(false);
  };
  // What `watching` waits on besides its 2 s: a change Host saw, or one the
  // OS told of (`toldSince`, since `watching` last took it).  `woken`
  // counts both and `waited` those `watching` has taken, so one that comes
  // while it reads or emits still ends its next wait at once.
  const wakers = new Set<() => void>();
  let woken = 0;
  let waited = 0;
  let toldSince = false;
  const wake = (told: boolean) => {
    woken++;
    toldSince ||= told;
    for (const w of wakers) w();
  };
  // The fibers waiting on a change (`untilMountsChange`), which keep Host
  // reading the mount table.
  let waiters = 0;

  // The mount table, looked at again once it is a while old on the core's
  // clock, or read at once when `fresh`, one look at a time.  The look
  // (`MountLook`) is taken first, so a change during a read moves it
  // again; while it hasn't moved since the last read, a minute ago at
  // most, that read still answers (`at` is when it last did, `read` when
  // it was read).  A read that differs from the one before is a change;
  // one that doesn't keeps the table that was matched; one that fails
  // keeps the table read before it, and the next look reads again.
  let table:
    | {
        readonly at: Micros;
        readonly read: Micros;
        readonly stamp: string | undefined;
        readonly mounts: ReadonlyArray<Mount>;
      }
    | undefined;
  const mountLook =
    options.look ??
    (options.mounts === undefined ? mountLookOf(platform, () => table?.mounts ?? []) : undefined);
  mountLook?.onChange?.(() => wake(true));
  const reading = Semaphore.makeUnsafe(1);
  const lookAgain = (fresh: boolean) =>
    Effect.gen(function* () {
      const at = yield* now;
      if (!fresh && table !== undefined && at >= table.at && at - table.at < MOUNTS_FRESH)
        return table.mounts;
      // Before the first read there are no mapped drives to look past.
      const stamp =
        mountLook === undefined || table === undefined ? undefined : yield* mountLook.stamp;
      if (
        !fresh &&
        table !== undefined &&
        stamp !== undefined &&
        stamp === table.stamp &&
        at >= table.read &&
        at - table.read < MOUNTS_SWEEP
      ) {
        table = { ...table, at };
        return table.mounts;
      }
      const before = table?.mounts;
      const got = yield* Effect.result(readTable);
      if (got._tag === "Failure" && before === undefined) return [];
      const read = got._tag === "Success" ? got.success : before!;
      // Unlooked at a while, or with a change the look saw, a disk may
      // have been swapped for another at the same point and device, which
      // macOS's table can't tell apart: what was read of removable disks
      // is read again.
      if (
        unnumbered &&
        table !== undefined &&
        (at - table.at > 2 * MOUNTS_FRESH || (table.stamp !== undefined && stamp !== table.stamp))
      ) {
        for (const [k, at_] of ids)
          if (mountParents.some((p) => isUnder(at_.point, p, platform))) ids.delete(k);
        matched = undefined;
      }
      const mounts = before !== undefined && sameMounts(before, read) ? before : read;
      if (before !== undefined && mounts !== before) {
        signal();
        // What a read no longer lists was unplugged: a disk mounted there
        // next is read again.
        const listed = new Set(visibleMounts(mounts).map(idKey));
        for (const k of ids.keys()) if (!listed.has(k)) ids.delete(k);
      }
      table = { at, read: at, stamp: got._tag === "Success" ? stamp : undefined, mounts };
      return mounts;
    }).pipe(reading.withPermits(1));
  // A table read just now answers without waiting on a look in progress,
  // which may wait on a drive letter for a while.
  const mountTable = (fresh = false) =>
    Effect.flatMap(now, (at) =>
      !fresh && table !== undefined && at >= table.at && at - table.at < MOUNTS_FRESH
        ? Effect.succeed(table.mounts)
        : lookAgain(fresh),
    );
  // Whether the OS gives no number of its own to each mounting, which a
  // disk mounted again in another's place would not keep (macOS, the BSDs;
  // Windows names each volume, Linux numbers each mount).
  const unnumbered = platform !== "linux" && platform !== "win32";

  // The guard on every file call (files.ts, "A call that gives no answer
  // for 5 s").  The call itself can't be stopped; whatever it does when
  // it answers, the journal settles.  A volume is the mounted filesystem a
  // call reaches, by its mount point.
  const stuck = new Map<string, number>();
  // The flushes no volume has ended yet, given up on or not: of which path, on
  // which volume, whether the OS listed that one, and since when.
  const flushes = new Set<{
    readonly file: string;
    readonly key: string;
    readonly listed: boolean;
    readonly since: Micros;
  }>();
  const isListed = (key: string) =>
    table?.mounts.some((m) => realKey(m.point) === realKey(key)) === true;
  // The real path of each folder `locate` resolved, so a call under a link
  // to another volume is keyed by the volume it reaches.  Every file call
  // asks, so it walks up from the path and never over the folders known,
  // which thousands of downloads make thousands.
  const reals = new Map<string, string>();
  const realKey = (abs: string) => (platform === "win32" ? abs.toLowerCase() : abs);
  const realOf = (abs: string) => {
    for (let at = abs; ; at = path.dirname(at)) {
      const real = reals.get(realKey(at));
      if (real !== undefined) return path.join(real, abs.slice(at.length));
      if (path.dirname(at) === at) return abs;
    }
  };
  // What waits for a volume that gives no answer, by the volume.
  const waiting = new Map<string, Set<() => void>>();
  // The last table read: a file call never waits on a read of it.
  const pointOf = (p: string) =>
    Effect.gen(function* () {
      const mounts = table?.mounts ?? (yield* mountTable());
      return mountAt(realOf(path.resolve(p)), mounts, platform).point;
    });
  const answersAgain: Answered = (p) =>
    Effect.gen(function* () {
      const key = yield* pointOf(p);
      return yield* Effect.callback<boolean>((resume) => {
        if (!stuck.has(key)) return resume(Effect.succeed(false));
        const all = waiting.get(key) ?? new Set<() => void>();
        const done = () => resume(Effect.succeed(true));
        waiting.set(key, all.add(done));
        return Effect.sync(() => void all.delete(done));
      });
    });
  // Whether the OS no longer lists a drive it listed as a flush on it began.
  const left = (f: { readonly key: string; readonly listed: boolean }) =>
    f.listed && !isListed(f.key);
  // What the drive a path is on does with calls, by the mount table read last:
  // it `answers`, or it is `silent`, or `writing`: silent with a flush of ours it
  // hasn't ended, which it may be for being slow alone.  After `WRITING_MOST`
  // such a flush says nothing more, since its drive may be dead.
  const driveIs = (p: string): Effect.Effect<"answers" | "writing" | "silent"> =>
    Effect.gen(function* () {
      const at = yield* now;
      const key = yield* pointOf(p);
      if (!stuck.has(key)) return "answers";
      return [...flushes].some((f) => f.key === key && !left(f) && at - f.since < WRITING_MOST)
        ? "writing"
        : "silent";
    });
  // The same for a step whose own files are in `folder`, by the table looked at again:
  // `writing` from the start of a flush of one of them to its end, however long,
  // or `away` once the OS no longer lists their drive.
  const ownDriveIs = (folder: string) =>
    Effect.gen(function* () {
      yield* mountTable();
      const own = [...flushes].filter((f) => isUnder(f.file, path.resolve(folder), platform));
      if (own.some(left)) return "away" as const;
      return own.length > 0 ? ("writing" as const) : yield* driveIs(folder);
    });
  const guard: Guard = <A>(
    p: string,
    f: (alive: () => void) => Promise<A>,
    o?: { readonly within: number; readonly flush?: true },
  ) =>
    Effect.gen(function* () {
      const key = yield* pointOf(p);
      if (stuck.has(key)) return yield* Effect.fail(new Offline({ path: p }));
      const within = o?.within ?? NO_ANSWER_MS;
      const since = yield* now;
      return yield* Effect.callback<A, unknown>((resume) => {
        let over = false;
        // Heard from since the timer was set: a long read still answering.
        let heard = false;
        let cancel: (() => void) | undefined;
        // It answers again: whatever waits on it looks again.
        const unstick = () => {
          const n = (stuck.get(key) ?? 1) - 1;
          if (n > 0) return void stuck.set(key, n);
          stuck.delete(key);
          signal();
          const all = waiting.get(key);
          waiting.delete(key);
          all?.forEach((done) => done());
        };
        const arm = () => {
          cancel = pathOps.timer(within, () => {
            if (over) return;
            if (heard) {
              heard = false;
              return arm();
            }
            over = true;
            stuck.set(key, (stuck.get(key) ?? 0) + 1);
            void call.then(unstick, unstick);
            resume(Effect.fail(new Offline({ path: p })));
          });
        };
        const call = (async () => pathOps.call(() => f(() => void (heard = true))))();
        if (o?.flush === true) {
          const one = { file: path.resolve(p), key, listed: isListed(key), since };
          flushes.add(one);
          const ended = () => void flushes.delete(one);
          void call.then(ended, ended);
        }
        arm();
        call.then(
          (a) => {
            if (over) return;
            over = true;
            cancel?.();
            resume(Effect.succeed(a));
          },
          (e: unknown) => {
            if (over) return;
            over = true;
            cancel?.();
            resume(Effect.fail(e));
          },
        );
        return Effect.sync(() => {
          over = true;
          cancel?.();
        });
      });
    });
  const raw = makeFiles(guard, platform, undefined, answersAgain);

  // Each local mount's filesystem ID once read, by its source and point,
  // for as long as the table lists it; a read that found none is tried
  // again at the next match.
  const ids = new Map<string, { readonly id: string; readonly point: string }>();
  const idKey = (m: Mount) => `${m.source}\0${m.point}\0${m.instance ?? ""}`;
  const readId = options.fsId ?? ((m: Mount) => readFsId(m, platform, raw));
  // What Host matches a mounted filesystem by: a network mount's
  // share, else its filesystem ID; the root, and a drive Windows lists with
  // nothing to say, by where they are mounted.
  const identify = (m: Mount): Effect.Effect<Seen> =>
    Effect.gen(function* () {
      const share = shareKeyOf(m);
      if (share !== undefined) return { point: m.point, share };
      if (m.source === "" || (platform !== "win32" && m.point === "/")) return { point: m.point };
      const k = idKey(m);
      let id = ids.get(k)?.id;
      if (id === undefined) {
        id = yield* readId(m);
        if (id !== undefined) ids.set(k, { id, point: m.point });
      }
      if (id === undefined) return { point: m.point };
      return isDocument(m) ? { point: m.point, id, ofPlace: true } : { point: m.point, id };
    });

  // The volumes Host recorded that are mounted now, by mount point: the
  // whole table matched at once, once per change of it, so no two mounts
  // ever take one volume; one match, or record, at a time, so no two
  // lookups ever record one drive twice.
  let matched:
    | { readonly mounts: ReadonlyArray<Mount>; readonly keys: Map<string, string> }
    | undefined;
  const matching = Semaphore.makeUnsafe(1);
  const keysOf = (fresh = false) =>
    Effect.gen(function* () {
      const mounts = yield* mountTable(fresh);
      if (matched?.mounts === mounts) return matched.keys;
      const shown = visibleMounts(mounts);
      // A mount's ID is read only when a volume Host recorded could be it:
      // while none has an ID, only one last mounted at its point.
      const rows = [...(yield* volumes.all).values()];
      const anyId = rows.some((v) => v.id !== undefined);
      const points = new Set(rows.map((v) => v.mount));
      const seen = yield* Effect.forEach(
        shown,
        (m) =>
          anyId || points.has(m.point) || shareKeyOf(m) !== undefined
            ? identify(m)
            : Effect.succeed({ point: m.point }),
        { concurrency: "unbounded" },
      );
      const keys = yield* volumes.match(seen, yield* now);
      matched = { mounts, keys };
      return keys;
    });
  // Holding the lock, Host never waits on the database, which a caller in
  // a transaction may hold while it waits on the lock: the store is read
  // before, and written after.
  const locked = <A>(f: Effect.Effect<A>) =>
    volumes.all.pipe(Effect.andThen(matching.withPermits(1)(f)), Effect.tap(volumes.flush));
  const keysNow = (fresh = false) => locked(keysOf(fresh));
  // The volume Host recorded at a mount, the table's or one `mountAt` made:
  // a share by its share, and one the table doesn't list, such as a
  // Windows drive letter `mountvol` leaves out, as the root is, by where
  // it is.
  const recordedAtNow = (m: Mount) =>
    Effect.gen(function* () {
      const keys = yield* keysOf();
      const all = [...(yield* volumes.all).values()];
      const share = shareKeyOf(m);
      if (share !== undefined) return all.find((v) => v.share === share);
      const key = keys.get(m.point);
      if (key !== undefined) return all.find((v) => v.key === key);
      if (m.source !== "") return undefined;
      return all.find((v) => v.mount === m.point && v.id === undefined && v.share === undefined);
    });
  const recordedAt = (m: Mount) => locked(recordedAtNow(m));
  // The volume at a mount, recorded now if Host never saw it.
  const record = (m: Mount, at: Micros) =>
    locked(
      Effect.gen(function* () {
        const known = yield* recordedAtNow(m);
        if (known !== undefined) return known;
        const v = yield* volumes.create(yield* identify(m), at);
        // One the OS doesn't list isn't said to be mounted.  Compared by what
        // they are, as each read of the table makes its own entries.
        if (matched?.mounts.some((x) => idKey(x) === idKey(m)) === true)
          matched.keys.set(m.point, v.key);
        return v;
      }),
    );

  // Where a path is: the nearest folder of it that exists, the path with
  // that folder's links resolved, the mount it is on now and whether the
  // OS lists that mount; `hung` when its volume didn't answer.
  const locate = (p: string) =>
    Effect.gen(function* () {
      let mounts = yield* mountTable();
      const abs = path.resolve(p);
      const found = yield* quietly(raw.resolve(abs));
      const { existing, real } = Option.isSome(found)
        ? found.value
        : { existing: undefined, real: abs };
      if (existing !== undefined && Option.isSome(found))
        reals.set(realKey(existing), found.value.resolved);
      let here = mountAt(real, mounts, platform);
      // The table may be from before the person picked this folder.  One it has
      // that doesn't open is away, and is found by the next table as it opens.
      if (options.sandboxed === true && unopened(real, here) && !pickedOwn.saw(real, here)) {
        yield* freshTable;
        mounts = yield* mountTable();
        here = mountAt(real, mounts, platform);
      }
      return {
        abs,
        hung: Option.isNone(found),
        existing,
        real,
        here,
        listed: mounts.includes(here),
      };
    });

  // The mount of the folder picked in the Flatpak that a file is in
  // (documents.ts), whose files the desktop's trash portal never takes, since
  // GLib counts the portal's own mount among the system's; undefined in none.
  // By the file's folder, since a link there goes itself, not what it leads to.
  const pickedMount = (file: string) =>
    options.sandboxed === true
      ? Effect.map(locate(path.dirname(file)), ({ here }) => (isPicked(here) ? here : undefined))
      : Effect.succeed(undefined);

  // Where the core reaches a folder or file given by its own path on the
  // computer that the Flatpak's sandbox has only as a picked folder's
  // (`ownFolders`, `reached`); undefined for any other.  `real` too, as the
  // portal names a folder with its links resolved, such as `/var/home/ann` for
  // `/home/ann`.
  const inPicked = ({
    abs,
    real,
    here,
  }: {
    readonly abs: string;
    readonly real: string;
    readonly here: Mount;
  }) =>
    options.sandboxed === true && inSandbox(here)
      ? Effect.gen(function* () {
          const mounts = yield* mountTable();
          return (
            (yield* pickedOwn.reached(abs, mounts)) ??
            (real === abs ? undefined : pickedOwn.at(real, mounts))
          );
        })
      : Effect.succeed(undefined);

  // The volume Host last answered at each mount point, to a caller that
  // asked where a volume is, which one a path is on or a folder's state
  // (`mountOf`, `at`, `volumeOf`, `look`): what lets a file call tell
  // another disk at that point, as Windows gives a drive letter again, from
  // a missing file.  Empty at every start; a caller reaches a recorded file
  // through `mountOf` or `at` first, which fill it.
  const answered = new Map<string, string>();
  const mountOf = (key: string, fresh = false) =>
    Effect.gen(function* () {
      const point = yield* mountOfNow(key, fresh);
      if (point !== undefined) answered.set(point, key);
      return point;
    });
  const mountOfNow = (key: string, fresh: boolean) =>
    Effect.gen(function* () {
      const v = (yield* volumes.all).get(key);
      if (v === undefined) return undefined;
      // The root is always there, whatever the mount table says.
      if (platform !== "win32" && v.mount === "/") return "/";
      // A volume that can't leave has nothing new for a fresh table to say;
      // on Windows a read is two programs run, so a delivery asking for one
      // each time it looked at its volume waited on a dozen of them.
      const keys = yield* keysNow(fresh && canLeave(v.mount));
      let point = [...keys].find(([, k]) => k === key)?.[0];
      if (point !== undefined || platform !== "win32") return point;
      // A share reached by its UNC path alone, or a drive letter the table
      // doesn't list, is where it was, unless the table lists another there.
      // Never a point another OS recorded, such as a Mac's `/`, which on
      // Windows would answer as the current drive's root.
      const unlisted = !visibleMounts(table?.mounts ?? []).some((m) => m.point === v.mount);
      if (
        unlisted &&
        thisStyle(v.mount, platform) &&
        (v.share !== undefined ? v.mount.startsWith("\\\\") : v.id === undefined)
      )
        point = v.mount;
      if (point === undefined) return undefined;
      // Windows lists a drive letter with nothing behind it too: a mapped
      // drive whose share doesn't answer, a card reader with no card.
      return (yield* rootThere(point, key)) ? point : undefined;
    });
  // Asks a drive what a record's read needs.  Records are read on a few
  // connections (db.ts, `snapshot`), so reads waiting `NO_ANSWER_MS` on one
  // silent drive would hold up every other record: those that ask the same
  // (`name`) share one call and wait `READ_WAITS` from its start, then get
  // none.  The call goes on, and `late` hears its answer once a read went
  // without.  Anything but a read waits for its own call.
  // `call` asks nothing of the database, whose connection it outlives.
  const inRead = <A>(
    name: string,
    call: Effect.Effect<A>,
    late: (answer: A) => void = () => {},
  ): Effect.Effect<Option.Option<A>> =>
    Effect.gen(function* () {
      if ((yield* viewOf) === undefined) return Option.some(yield* call);
      const at = yield* now;
      const one = asked.get(name) ?? (yield* askNow(name, at, call, late));
      const left = one.since + READ_WAITS - at;
      const heard =
        left > 0
          ? yield* Effect.timeoutOption(
              Deferred.await(one.answer as Deferred.Deferred<A>),
              Duration.micros(BigInt(left)),
            )
          : Option.none<A>();
      if (Option.isNone(heard)) one.without = true;
      return heard;
    });
  const askNow = <A>(
    name: string,
    since: Micros,
    call: Effect.Effect<A>,
    late: (answer: A) => void,
  ) =>
    // Whole or not at all: an entry whose call never ran would stay for good.
    Effect.uninterruptible(
      Effect.suspend(() => {
        const answer = Deferred.makeUnsafe<A>();
        const one: Asked = { since, answer: answer as Deferred.Deferred<unknown>, without: false };
        asked.set(name, one);
        const over = (exit: Exit.Exit<A>) =>
          Effect.sync(() => {
            asked.delete(name);
            if (one.without && Exit.isSuccess(exit)) late(exit.value);
            Deferred.doneUnsafe(answer, exit);
          });
        return Effect.as(Effect.forkDetach(Effect.onExit(Effect.interruptible(call), over)), one);
      }),
    );
  interface Asked {
    readonly since: Micros;
    readonly answer: Deferred.Deferred<unknown>;
    // Whether a read went on without its answer.
    without: boolean;
  }
  const asked = new Map<string, Asked>();
  // Whether the root of the volume `key` is there, where the table doesn't list
  // it, so only a call to it tells.  A read that gets no answer is told what
  // `lastThere` has, away before any call.  Once a call finds otherwise, a read
  // may have been told wrongly, so the records of the volume's files are to be
  // read again (`misread`).
  const lastThere = new Map<string, boolean>();
  const misread = new Set<string>();
  const rootThere = (root: string, key: string) =>
    Effect.gen(function* () {
      const heard = yield* inRead(
        `there\0${root}`,
        Effect.map(quietly(raw.access(root)), (found) => {
          const there = Option.isSome(found) && found.value;
          const last = lastThere.get(root);
          if (last !== undefined && last !== there) misread.add(key);
          lastThere.set(root, there);
          return there;
        }),
        () => {
          if (misread.has(key)) signal();
        },
      );
      if (Option.isSome(heard)) return heard.value;
      const last = lastThere.get(root) ?? false;
      lastThere.set(root, last);
      return last;
    });

  // Whether the volume of a located folder isn't there.  It gave no answer.
  // Or the folder is under a point a volume was seen mounted at, which
  // nothing holds now: that volume is away, wherever `follow` says it is.
  // Or it is in a picked folder that doesn't open (`unopened`), one never
  // seen open included.
  // Or it is a drive's root that isn't there (Windows) while the OS lists
  // the drive or a volume was seen there.
  const goneAt = (l: {
    readonly hung: boolean;
    readonly existing: string | undefined;
    readonly real: string;
    readonly here: Mount;
    readonly listed: boolean;
  }) =>
    Effect.gen(function* () {
      if (l.hung || (options.sandboxed === true && unopened(l.real, l.here))) return true;
      const points = yield* volumes.points;
      if (vacated(l.real, l.here, points.keys(), platform) !== undefined) return true;
      return l.existing === undefined && (l.listed || points.has(l.here.point));
    });

  // A folder's state.  Reads only.  `largest`: the bytes of the largest file to
  // be written there, 0 where that isn't known for sure.
  const look = (folder: string, at: Micros, need: number, largest: number) =>
    Effect.gen(function* () {
      // A Windows path on macOS or Linux, which the contract takes on
      // every OS, names no folder here: it would be made in the daemon's
      // working folder under that name.
      if (platform !== "win32" && path.win32.isAbsolute(folder) && !path.posix.isAbsolute(folder))
        return failed(folder);
      const located = yield* locate(folder);
      const { abs, existing, here } = located;
      if (yield* goneAt(located)) return heldOffline(folder, at);
      if (options.sandboxed === true && inSandbox(here))
        return pickedOwn.unsure()
          ? heldOffline(folder, at)
          : notShared(folder, folderShare(abs, options.home ?? os.homedir()));
      if (existing === undefined) return failed(folder, "never_seen");
      if (existing !== abs && mountParents.includes(existing)) return failed(folder, "never_seen");
      const room = yield* quietly(raw.room(existing));
      if (Option.isNone(room)) return heldOffline(folder, at);
      if (room.value === undefined) return failed(folder);
      const free = room.value === "untold" ? undefined : room.value;
      const v = yield* record(here, at);
      answered.set(here.point, v.key);
      if (largest > FAT_LARGEST && FAT.has(here.type)) return failed(folder, "too_big");
      if (need > 0 && free !== undefined && free < need) return heldFull(folder, at, need, free);
      return {
        _tag: "ready",
        volume: v.key,
        ...(free === undefined ? {} : { free }),
        ...(v.nameLimit === undefined ? {} : { nameLimit: v.nameLimit }),
      } satisfies FolderState;
    });

  // Every path a folder goes by: as written, with its links resolved and, for
  // one picked in the Flatpak, its own.
  const pathsOf = (folder: string) =>
    Effect.gen(function* () {
      const { abs, real, here } = yield* locate(folder);
      if (options.sandboxed !== true || !isPicked(here)) return [abs, real];
      // Its own path may still be asked for, as when it was picked just now.
      yield* pickedOwn.reached(real, yield* mountTable());
      return [abs, real, pickedOwn.ownPath(real)];
    });
  // Whether the folder of the paths `of` is the one of `dirs` or, but for
  // `alone`, one inside it.
  const leadsTo = (of: ReadonlyArray<string>, dirs: ReadonlyArray<string>, alone: boolean) => {
    // macOS opens a name in any case, and in either form of its accents.
    const fold = (at: string) => (platform === "darwin" ? at.normalize("NFC").toLowerCase() : at);
    return dirs.some((d) =>
      of.some(
        (at) =>
          isUnder(fold(at), fold(d), platform) && (!alone || isUnder(fold(d), fold(at), platform)),
      ),
    );
  };
  // Why no download goes to a folder, by any of its paths, if none does
  // (start-places.ts).  Reads only.
  const barred = (folder: string): Effect.Effect<FolderBar | undefined> =>
    Effect.gen(function* () {
      const to = yield* pathsOf(folder);
      if (to.some(startsThings)) return "starts_things";
      for (const { at, alone } of options.own ?? [])
        if (leadsTo(to, yield* pathsOf(at), alone === true)) return "arroxys_own";
      return undefined;
    });
  // Arroxy's own folders, by every path each goes by: no file in one is a person's.
  const ownPaths = Effect.map(
    Effect.forEach(
      (options.own ?? []).filter((o) => o.alone !== true),
      ({ at }) => pathsOf(at),
    ),
    (paths) => paths.flat(),
  );
  // `look` for a folder downloads go to, which a barred one isn't.  One picked in
  // the Flatpak waits while the portal may still tell its own path.
  const downloadLook = (folder: string, at: Micros, need: number, largest: number) =>
    Effect.gen(function* () {
      const bar = yield* barred(folder);
      if (bar !== undefined) return failed(folder, bar);
      if (options.sandboxed === true && pickedOwn.unsure()) {
        const { real, here } = yield* locate(folder);
        if (isPicked(here) && pickedOwn.ownPath(real) === real) return heldOffline(folder, at);
      }
      return yield* look(folder, at, need, largest);
    });

  // Fails as the OS refuses a file in `root`.  Windows tells it no other way:
  // a write-protected drive reads as writable, and a drive's root may take
  // folders, so a download's work folder too, but not its finished file, as
  // `C:\` does for a user who is no administrator.
  const takesFile = (root: string) => {
    const file = path.join(root, `.arroxy-${randomId("f")}`);
    return Effect.ensuring(files.createNew(file), Effect.ignore(files.remove(file)));
  };

  // The volume a path is on now, with what Host learned about it.
  // `within`: the path from the volume's mount point, which holds
  // wherever the volume is mounted next: as given when it is under that
  // point, else with its links resolved, as for a link into another volume.
  // Under a point a volume was seen mounted at and has left, the path is on
  // that volume, not on the disk beneath: its key, `within` from that
  // point, and `mount` that point, where the volume was last seen, not
  // where it is.
  const volumeOf = (file: string): Effect.Effect<Volume & { readonly within: string }> =>
    Effect.gen(function* () {
      const { abs, existing, real, here } = yield* locate(file);
      const points = yield* volumes.points;
      const left = vacated(real, here, points.keys(), platform);
      if (left !== undefined) {
        const key = points.get(left)!;
        const v = (yield* volumes.all).get(key);
        return {
          key,
          mount: left,
          ...(v?.nameLimit === undefined ? {} : { nameLimit: v.nameLimit }),
          within: path.relative(left, isUnder(abs, left, platform) ? abs : real),
        };
      }
      const v = existing === undefined ? yield* recordedAt(here) : yield* record(here, yield* now);
      const from = isUnder(abs, here.point, platform) ? abs : real;
      if (v !== undefined) answered.set(here.point, v.key);
      return {
        // A volume Host never saw has no key yet: none is mounted as "".
        key: v?.key ?? "",
        mount: here.point,
        ...(v?.nameLimit === undefined ? {} : { nameLimit: v.nameLimit }),
        within: path.relative(here.point, from),
      };
    });
  // `volumeOf` for a file someone else recorded, as old Arroxy's list does,
  // whose drive may not be there: one Host never saw is recorded at the
  // point the path names, so the file reads offline until the drive is
  // mounted there, which then takes that record as its own.  Without it the
  // file would be on no volume, or on the system disk under the folder the
  // drive mounts at.
  const volumeNamed = (file: string): Effect.Effect<Volume & { readonly within: string }> =>
    Effect.gen(function* () {
      const { abs, existing, here, listed } = yield* locate(file);
      const v = yield* volumeOf(file);
      // One seen there before, away now.
      if (v.key !== "" && v.mount !== here.point) return v;
      const parent = mountParents
        .filter((p) => abs !== p && isUnder(abs, p, platform))
        .toSorted((a, b) => b.length - a.length)[0];
      if (parent !== undefined && existing !== undefined && isUnder(parent, existing, platform)) {
        const point = path.join(parent, path.relative(parent, abs).split(path.sep)[0]!);
        const { key } = yield* record({ point, type: "", source: "" }, NEVER_SEEN);
        return { key, mount: point, within: path.relative(point, abs) };
      }
      if (v.key !== "") return v;
      return { ...v, key: (yield* record(here, listed ? yield* now : NEVER_SEEN)).key };
    });

  // The mount table read again, never answered by a read that began before
  // the caller asked: a read in progress or finished is not one, and every
  // caller that arrives while one waits is served by the next that begins.
  // A read that fails keeps the table read before it.
  const freshReading = Semaphore.makeUnsafe(1);
  let readsBegun = 0;
  let lastFresh: { readonly began: number } | undefined;
  const freshTable = Effect.gen(function* () {
    const arrived = readsBegun;
    yield* freshReading.withPermits(1)(
      Effect.gen(function* () {
        if (lastFresh !== undefined && lastFresh.began > arrived) return;
        const began = ++readsBegun;
        yield* mountTable(true);
        lastFresh = { began };
      }),
    );
  });

  // Whether a drive's volume can leave: the root volume and, on Windows,
  // the system drive can't, so a file call on them never reads the table again.
  const canLeave = (point: string) =>
    platform === "win32"
      ? point.replace(/[\\/]+$/, "").toUpperCase() !==
        (process.env["SystemDrive"] ?? "C:").toUpperCase()
      : point !== "/";

  // The hook of every file call (files.ts, `Gone`): whether the drive a path
  // is on has left.  A path under a point a drive left, or a drive that
  // gave no answer, is answered from the table as it is; on a drive that can
  // leave, a fresh mount table says the rest, and so does the volume last
  // answered at the point: another disk there is the drive having left.  The
  // table is read once for every call that waits on one (`freshTable`).
  // Known limits: an I/O error read before the OS drops the mount passes
  // as the error, and another disk at a point is told apart only once Host
  // has answered there since the core started (`answered`; every recorded
  // file's path is formed that way).
  const goneAfter = (p: string): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      const first = yield* locate(p);
      if (yield* goneAt(first)) return true;
      if (!canLeave(first.here.point)) return false;
      yield* freshTable;
      const located = yield* locate(p);
      if (yield* goneAt(located)) return true;
      const known = answered.get(located.here.point);
      return known !== undefined && (yield* recordedAt(located.here))?.key !== known;
    });
  // Whether a flush after a rename puts the old name's end on its drive too
  // (files.ts, `syncRenamed`).  Linux's FAT writes the new name alone,
  // whichever folder is flushed, unless mounted with `flush`, when each change
  // of names goes out at once; with nothing flushed it writes both together,
  // half a minute later (measured on kernel 7.0, FAT32; exFAT writes both at
  // any flush).  So not on FAT mounted without it, nor where the table
  // doesn't say what the drive is, as for a folder picked in the Flatpak.  By
  // the table and the folders resolved already, so a drive that gives no
  // answer isn't asked.
  const renamesWhole = (p: string): Effect.Effect<boolean> =>
    platform !== "linux"
      ? Effect.succeed(true)
      : Effect.map(mountTable(), (mounts) => {
          const here = mountAt(realOf(path.resolve(p)), mounts, platform);
          return (
            here.type !== "" && !isPicked(here) && (!FAT.has(here.type) || here.flush === true)
          );
        });
  const { mkdirFirst, ...others } = makeFiles(
    guard,
    platform,
    goneAfter,
    answersAgain,
    renamesWhole,
  );

  // `mkdir`, the one every folder the core makes is made by (a tool's own
  // output folders, yt-dlp's `-o` and gallery-dl's `-D`, are not), checked
  // against a drive that goes between the look that said
  // its volume is there and the make.  A folder made on a volume
  // that is gone is made at its old mount point, on the disk beneath it,
  // or refused there, and either reads as the volume being offline: the
  // make is checked against a fresh mount table, and what it made is taken
  // back while it holds nothing.  A stray folder exists between the make
  // and the check.  One make at a time per volume, so no other make on it
  // lands between them.  The root volume can't leave, so a make on it is
  // never checked.  A make that fails partway can't say which folders it
  // made, so it takes back none: a known limit.
  const makers = new Map<string, Semaphore.Semaphore>();
  const checkedMkdir = (dir: string, mode?: number): Effect.Effect<"made" | "too_long", unknown> =>
    Effect.gen(function* () {
      const v = yield* volumeOf(dir);
      if (!canLeave(v.mount)) return yield* raw.mkdir(dir, mode);
      let lock = makers.get(v.key);
      if (lock === undefined) makers.set(v.key, (lock = Semaphore.makeUnsafe(1)));
      return yield* lock.withPermits(1)(
        Effect.gen(function* () {
          const r = yield* Effect.result(mkdirFirst(dir, mode));
          if (r._tag === "Failure" && isOffline(r.failure)) return yield* Effect.fail(r.failure);
          // The folder the make made first: none when every folder was there.
          const first =
            r._tag === "Success" && r.success !== "too_long" ? r.success.first : undefined;
          if (r._tag === "Success" && r.success !== "too_long" && first === undefined)
            return "made" as const;
          yield* freshTable;
          const located = yield* locate(dir);
          if (yield* goneAt(located)) {
            if (first !== undefined)
              for (let at = located.abs; isUnder(at, path.resolve(first), platform);) {
                yield* raw.removeFolderIfEmpty(at);
                const up = path.dirname(at);
                if (up === at) break;
                at = up;
              }
            return yield* Effect.fail(new Offline({ path: dir }));
          }
          if (r._tag === "Failure") return yield* Effect.fail(r.failure);
          return r.success === "too_long" ? ("too_long" as const) : ("made" as const);
        }),
      );
    });
  // What Host hands out: every call on a user's files and folders, each
  // checked against a drive that left.
  const files: Files = { ...others, mkdir: checkedMkdir };

  const watching: Effect.Effect<never> = Effect.forever(
    Effect.gen(function* () {
      if (told === changes && woken === waited)
        yield* Effect.raceFirst(
          Effect.sleep(Duration.millis(MOUNTS_FRESH / 1000)),
          Effect.callback<void>((resume) => {
            if (woken !== waited) return resume(Effect.void);
            // A callback's cleanup runs only when it is interrupted.
            const w = () => {
              wakers.delete(w);
              resume(Effect.void);
            };
            wakers.add(w);
            return Effect.sync(() => void wakers.delete(w));
          }),
        );
      waited = woken;
      const seen = toldSince;
      toldSince = false;
      // A change the OS told of is read at once, whatever waits, and never
      // from a table read just before it.
      if (
        told === changes &&
        (seen || waiters > 0 || (options.waiting !== undefined && (yield* options.waiting)))
      )
        yield* mountTable(seen);
      if (told === changes) return;
      told = changes;
      yield* onKey(mountsKey);
    }),
  );

  // ---- A user's own tools: the `tools.<tool>` settings' files, run
  // instead of the listed versions (ARCHITECTURE.md, Subprocesses and
  // files, "A user may run their own yt-dlp"), which stay set up ahead
  // beside them, so Use Arroxy's own runs at once, offline too.  Each
  // attempt looks at the file and runs it under a version keyed on its
  // real path, size and time (`lookOwn`), so a warm tool and a fetch's kept
  // data take the user's update as a new version.  `ownSeen`: whether each
  // one's last look found it runnable, which the tools view and the
  // notices read, looked at as the core starts and as the setting or a
  // step looks again.
  const ownSeen = new Map<string, boolean>();
  const own = (): OwnTools => settings.ownTools ?? {};
  // A tool's file where the core reaches it: one in a picked folder may be set
  // by its own path, which counts where the sandbox has the folder only so, as
  // in `inPicked`, told by the last table read.
  const toolAt = (file: string) => {
    const mounts = table?.mounts ?? [];
    return options.sandboxed === true && inSandbox(mountAt(file, mounts, platform))
      ? (pickedOwn.at(file, mounts) ?? file)
      : file;
  };
  const seeOwn = (tool: string, ok: boolean) =>
    Effect.suspend(() => {
      if (ownSeen.get(tool) === ok) return Effect.void;
      ownSeen.set(tool, ok);
      return machine?.onChange ?? Effect.void;
    });
  // The tools a package manager or the PATH put on this computer, none of
  // them run, and the real version of each own file, looked at while the
  // core runs (`watch`).  A version run that hasn't answered in a minute,
  // as a first run an antivirus scans may take, tells none.
  const spawner =
    machine === undefined
      ? noSpawner
      : spawnerLayer(machine.sql, machine.grace === undefined ? {} : { grace: machine.grace });
  const search = machine?.search === false ? undefined : machine?.search;
  const env = search?.env ?? process.env;
  const searchPlatform = search?.platform ?? platform;
  const home = search?.home ?? os.homedir();
  // A Flatpak has this file at its root and a Snap runs from /snap, neither
  // seeing the host's tools; an image-based system's package manager can't
  // install on it.  A test's search is never either.
  const sandbox = Effect.gen(function* () {
    if (search !== undefined) return { sandboxed: false, atomic: false };
    const at = (file: string) =>
      Effect.map(
        Effect.orElseSucceed(files.stat(file), () => undefined),
        (s) => s !== undefined,
      );
    return {
      sandboxed:
        (yield* at("/.flatpak-info")) ||
        process.execPath.startsWith("/snap/") ||
        env["FLATPAK_ID"] !== undefined ||
        env["SNAP"] !== undefined,
      atomic: yield* at("/run/ostree-booted"),
    };
  });
  // Every folder tools are looked for in, at each look: none without a search.
  const searched =
    machine === undefined || machine.search === false
      ? Effect.succeed<ReadonlyArray<string>>([])
      : Effect.map(sandbox, (sb) =>
          toolFolders(env, searchPlatform, home, {
            sandboxed: sb.sandboxed,
            ...(search?.root === undefined ? {} : { root: search.root }),
          }),
        );
  // Whether a folder is one of those, or holds a tool of the user's own, so
  // that a file there may be run by its name or read by a tool beside it: by
  // its path however written, or as the same folder on the disk, which a short
  // name, a mapped drive or a share may lead to.
  const holdsTools = (folder: string): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      const identity = (dir: string) =>
        Effect.map(
          Effect.orElseSucceed(files.stat(dir), () => undefined),
          (s) => (s === undefined || s.ino === 0 ? undefined : s.id),
        );
      const to = yield* pathsOf(folder);
      const id = yield* identity(folder);
      const owns: Array<string> = [];
      // A link's own folder, and the one of the file it leads to.
      for (const f of Object.values(own()))
        if (f !== undefined) owns.push(path.dirname(f), path.dirname((yield* locate(f)).real));
      for (const dir of [...(yield* searched), ...owns])
        if (
          leadsTo(to, yield* pathsOf(dir), true) ||
          (id !== undefined && (yield* identity(dir)) === id)
        )
          return true;
      return false;
    });
  // Whether a file came from the internet, by the mark Windows keeps, or is
  // one Arroxy made.  WinGet marks what it installs as trusted instead.  Fails
  // where either can't be read, so that the file isn't offered.
  const downloaded = (file: string): Effect.Effect<boolean, unknown> =>
    Effect.gen(function* () {
      if (searchPlatform === "win32") {
        const mark = yield* files.read(`${file}:Zone.Identifier`);
        if (mark !== undefined && /^\s*ZoneId\s*=\s*[34]\s*$/im.test(mark.toString())) return true;
      }
      const s = yield* files.stat(file);
      if (s === undefined || machine?.made === undefined) return false;
      const { key: volume, within } = yield* volumeOf(file);
      return yield* machine.made({ volume, within, size: s.size, id: s.id });
    });
  const found =
    machine === undefined || machine.search === false
      ? undefined
      : makeFoundTools({
          files,
          platform: searchPlatform,
          folders: searched,
          downloaded,
          managers: Effect.map(sandbox, (sb) =>
            sb.sandboxed
              ? ("sandboxed" as const)
              : managerPlaces(env, searchPlatform, home, {
                  atomic: sb.atomic,
                  ...(search?.root === undefined ? {} : { root: search.root }),
                }),
          ),
          ...(machine.tools === undefined ? {} : { toolsFolder: machine.tools.folder }),
          stuck: (tool) => tools?.stuck(tool) === true,
          own,
          reach: toolAt,
          run: (ref) =>
            Effect.scoped(
              Effect.gen(function* () {
                const running = yield* (yield* Spawner).spawn({
                  tool: ref,
                  file: ref.tool,
                  args: [ref.tool === "ffmpeg" ? "-version" : "--version"],
                  cwd: ref.dir,
                });
                const line = yield* Stream.runHead(
                  Stream.filter(running.stdout, (l) => l.trim() !== ""),
                );
                // Its exit tells one that had nothing to print from one the
                // system refused a part of.
                if (Option.isNone(line)) yield* running.exit;
                return line;
              }),
            ).pipe(
              // Answered with no line: no version, and no need to ask again.
              Effect.map((line) => Option.getOrElse(line, () => "")),
              Effect.timeout("1 minute"),
              Effect.catch((e) =>
                Effect.succeed(refusedTool(e) === undefined ? undefined : (false as const)),
              ),
              Effect.provide(spawner),
              Effect.provideService(SpawnScope, "host:version"),
            ),
          onChange: Effect.andThen(machine.onChange ?? Effect.void, machine.onFound ?? Effect.void),
          // The downloads that wait for a newer one of it try again.
          onReplaced: (tool) => onKey(toolKey(tool)),
        });
  const finding: Effect.Effect<void> = found?.watch ?? Effect.void;
  // Whether the find at `file` may become the user's own by a yes they give an
  // AI agent's call: still offered (`standing`), and Arroxy never saved what may
  // be a program beside it, nor beside the file its link leads to, which such a
  // tool may load.  The user's own choice, in the window, asks none of it.
  const toolStands = (tool: OwnToolName, file: string): Effect.Effect<boolean> =>
    Effect.gen(function* () {
      const at = yield* found?.standing(tool, file) ?? Effect.succeed(undefined);
      if (at === undefined) return false;
      for (const dir of new Set([file, ...at].map((f) => path.dirname(f)))) {
        const { key: volume, within } = yield* volumeOf(dir);
        if (yield* machine?.madeProgramIn?.({ volume, within }) ?? Effect.succeed(true))
          return false;
      }
      return true;
    }).pipe(Effect.orElseSucceed(() => false));
  // A step's tool, from the user's own file: held `folder_offline` while
  // its drive doesn't answer or isn't mounted, naming the tool, whose fix
  // is Arroxy's own rather than another folder; failed `own_tool_missing`
  // while the file is gone or no longer runs, whose fix unsets the setting
  // and retries.  An own yt-dlp borrows the site-proof provider, the add-on
  // that holds it to its share of the speed limit, and the certificate
  // authorities its FFmpeg verifies TLS with, of the
  // newest listed yt-dlp ready on disk, looked at on each attempt (while
  // a newer version sets up, an older one's, `borrowable`), starting its
  // setup when none is set up or its files are gone and running without
  // the provider until it is ready, with the OS's file of authorities where
  // it keeps one (`systemRoots`).
  const ownTool = (tool: OwnToolName, file: string, at: Micros): Effect.Effect<Readied> =>
    Effect.gen(function* () {
      const dir = path.dirname(file);
      // Woken by its drive, or by a reset of the setting.
      const offline = { _tag: "hold", hold: folderOffline(dir, at, tool) } as const;
      const found = yield* orOffline(lookOwn(files, tool, toolAt(file)), "offline" as const);
      if (found === "offline") return offline;
      if (found._tag === "bad" && found.why === "missing") {
        // Looked at only when the file is gone: a folder the user can't
        // write, such as /usr/bin, is no folder to pick.
        const folder = yield* look(dir, at, 0, 0);
        if (folder._tag === "hold") return offline;
      }
      yield* seeOwn(tool, found._tag === "ready");
      if (found._tag !== "ready")
        return {
          _tag: "failed",
          failure: { code: "own_tool_missing", params: { tool, path: file } },
        } as const;
      let proof: string | undefined;
      let share: string | undefined;
      let roots: string | undefined;
      const borrows = borrowed[tool];
      if (borrows !== undefined && tools !== undefined) {
        const lent = (yield* tools.borrowable(tool, at))?.files;
        proof = lent?.[borrows];
        share = lent?.["share"];
        // Also the certificate authorities that build trusts, for the FFmpeg
        // the own yt-dlp starts.  Until that build is ready, or for a version
        // listed before it carried them, the OS's file stands in (below).
        roots = lent?.["ca-certificates"];
      }
      // Not the build's, then the OS's, where it keeps them in a file: the
      // FFmpeg of a download checks every connection, and with none to check
      // against it refuses them all.
      if (roots === undefined && tool === "yt-dlp") {
        const system = Object.hasOwn(options, "systemRoots")
          ? options.systemRoots
          : platform === "darwin"
            ? "/etc/ssl/cert.pem"
            : undefined;
        if (system !== undefined) {
          const there = yield* orOffline(files.stat(system), "offline" as const);
          if (there !== "offline" && there?.file === true) roots = system;
        }
      }
      const lent = {
        ...(proof === undefined ? {} : { "site-proof": proof }),
        ...(share === undefined ? {} : { share }),
        ...(roots === undefined ? {} : { "ca-certificates": roots }),
      };
      return {
        _tag: "ready",
        ref:
          Object.keys(lent).length === 0
            ? found.ref
            : { ...found.ref, files: { ...found.ref.files, ...lent } },
      } as const;
    });
  // The database another program holds: no params, no action.
  const heldNotice = (): ReadonlyArray<HostNotice> => {
    const at = machine?.heldSince?.();
    return at === undefined ? [] : [{ id: "database_held", code: "database_held", params: {}, at }];
  };
  // The disk with the database, full: only a person can make room.  No
  // action: showing them the folder would offer its files to delete.
  const fullNotice = (): ReadonlyArray<HostNotice> => {
    const full = machine?.fullDisk?.();
    if (full === undefined) return [];
    const { at, folder, downloads } = full;
    return [
      {
        id: "disk_full",
        code: "disk_full",
        params: { path: folder, downloads },
        at,
        needsPerson: true,
      },
    ];
  };
  const ownNotices = (): ReadonlyArray<HostNotice> =>
    Object.entries(own()).flatMap(([tool, file]): ReadonlyArray<HostNotice> => {
      if (file === undefined) return [];
      const ok = ownSeen.get(tool) !== false;
      const code = ok ? "own_tool" : "own_tool_missing";
      return [
        {
          id: `${code}:${tool}`,
          code,
          params: { tool, path: file },
          tool,
          at: settings.ownToolsSince?.[tool as OwnToolName] ?? 0,
          ...(ok ? {} : { needsPerson: true as const }),
          reset: tool,
        },
      ];
    });

  // The notices `audience` reads: the asks (asks.ts) and the page that says what
  // Arroxy is for are for a person only.
  const noticesFor = (audience: Audience) =>
    Effect.map(
      Effect.all([
        tools?.notices ?? Effect.succeed([]),
        whatsNew,
        reportsNotice,
        asks.notices(audience),
        updateNotice,
        firstStartNotices,
        oldDataNotices,
        oldLookNotices,
        audience === "person" ? termsNotice : Effect.succeed([]),
      ]),
      ([t, w, r, f, up, fs, od, look, terms]): ReadonlyArray<HostNotice> => [
        ...heldNotice(),
        ...fullNotice(),
        ...terms,
        ...fs,
        ...r,
        ...f,
        ...up,
        ...t.flatMap((n) => {
          if (n.tool !== undefined && isOwnTool(n.tool) && own()[n.tool] !== undefined) {
            const borrows = borrowed[n.tool];
            if (
              borrows === undefined ||
              n.code === "no_tool_for_platform" ||
              tools?.installedRef(n.tool)?.files[borrows] !== undefined
            )
              return [];
            const { needsPerson: _, ...without } = n;
            return [without];
          }
          const why =
            n.tool !== undefined && isOwnTool(n.tool) ? found?.noInstall(n.tool) : undefined;
          return [why === undefined ? n : { ...n, noInstall: why }];
        }),
        ...ownNotices(),
        ...w,
        ...od,
        ...look,
      ],
    );

  return {
    // The key a step in the question lane waits on for a look-up slot, which
    // its site's spacing names in its holds too: so whichever of the two holds
    // the first of thousands, it stands for those behind it (Dispatcher, "a
    // hold that wakes").
    // The same in the turn lane for a look-up at `site` (`slotStands`).
    askedKeys: (step: StepRef, site?: string): ReadonlyArray<string> => {
      const lane = options.dispatcher?.()?.laneOf(step);
      return lane === "question"
        ? [askedKey("probe")]
        : lane === "turn" && site !== undefined
          ? [slotKey("probe"), siteSlotKey("probe", site)]
          : [];
    },
    // What makes a full slot's hold on a look-up at `site` stand for those behind
    // it in its site's line, as the site's spacing did before: the keys that one
    // held it on, which its line's others still wait on.
    slotStands: (step: StepRef, site: string): Partial<Pick<Hold, "keys" | "wakes">> => {
      const d = options.dispatcher?.();
      const keys = d?.laneOf(step) === "turn" ? d.keysOf(step) : undefined;
      return keys?.includes(siteSlotKey("probe", site)) === true ? { keys, wakes: true } : {};
    },
    // A slot, or the hold that waits for one.  `extra`: how many past its
    // slots Start now and the question lane may run, on a resource they may
    // run past (`pastable`).  Such a lease goes past them while fewer than
    // `extra` do, and into a slot only then; one past them stays past until
    // released or moved into a free slot (`intoSlot`) (ARCHITECTURE.md,
    // Waits, "Start now jumps the queue").  A `step` in the question lane
    // takes turns at the look-up slots with the queue's steps, after Start
    // now's: it gets none while one of those waits and the last went to that
    // lane.
    // `site`: whose look-up it is, by which one site's slow look-ups never
    // hold back another's.  Where none runs at that site, a step in its turn
    // goes beside full slots while fewer than `ASIDE` do, and no site runs more
    // at once in its turn than the slots.  Its hold names the site beside the
    // slot: the Dispatcher then skips the others of that site, and offers those
    // of another.
    // A look-up slot, or a place past or beside them, that came free while a
    // step was offered isn't that step's: it is held, and the first in order
    // goes (`ChosenAt`).  A download may still take its slot so: held, it would
    // look at its folder again first, and a step that needs no look would take
    // the slot meanwhile.
    // Releasing it emits the resource's slot keys, which wakes the steps
    // held on them.
    lease: (
      resource: Resource,
      at: Micros,
      extra = 0,
      step?: StepRef,
      site?: string,
    ): Effect.Effect<Lease | Hold> =>
      Effect.gen(function* () {
        const passes = pastable.has(resource);
        let isPast = passes && past[resource] < extra;
        // Unknown for a step's later attempt, which goes on in its turn.
        const lane =
          resource === "probe" && step !== undefined
            ? options.dispatcher?.()?.laneOf(step)
            : undefined;
        const asks = lane === "question";
        const before = asks ? options.dispatcher?.()?.keysOf(step!) : undefined;
        const isAside =
          !isPast &&
          !asks &&
          site !== undefined &&
          !lookingUpAt.has(site) &&
          aside < ASIDE &&
          isFull(resource);
        const cameFree =
          resource === "probe" && (yield* ChosenAt).woke?.(slotKey(resource)) === true;
        if (
          cameFree ||
          (!isPast &&
            !isAside &&
            (asks
              ? isFull(resource) || (askedLast && othersWait(resource))
              : isFullFor(resource, site)))
        )
          return {
            code: "slot",
            params: { resource },
            since: at,
            // One its site's spacing held before keeps those keys: the steps
            // behind it still wait on them, and would get this hold too.
            keys: asks
              ? before?.includes(askedKey(resource)) === true
                ? before
                : [askedKey(resource)]
              : [slotKey(resource), ...(site === undefined ? [] : [siteSlotKey(resource, site)])],
            ...(asks ? { wakes: true as const } : {}),
            startNow: passes,
            tryNow: false,
          } satisfies Hold;
        used[resource]++;
        const here =
          site === undefined ? undefined : (lookingUpAt.get(site) ?? { all: 0, inTurn: 0 });
        if (here !== undefined) {
          here.all++;
          if (!isPast) here.inTurn++;
          lookingUpAt.set(site!, here);
        }
        if (isPast) past[resource]++;
        else if (isAside) aside++;
        else if (lane !== undefined) askedLast = asks;
        const share = resource === "network" ? yield* shares.join : undefined;
        let released = false;
        return {
          release: Effect.suspend(() => {
            if (released) return Effect.void;
            released = true;
            used[resource]--;
            if (isPast) past[resource]--;
            if (isAside) aside--;
            if (here !== undefined) {
              if (!isPast) here.inTurn--;
              if (--here.all === 0) lookingUpAt.delete(site!);
            }
            return Effect.andThen(share?.leave ?? Effect.void, freed(resource));
          }),
          intoSlot: Effect.sync(() => {
            if (released) return false;
            if (!isPast) return true;
            if (isFullFor(resource, site)) return false;
            past[resource]--;
            if (here !== undefined) here.inTurn++;
            isPast = false;
            return true;
          }),
          ...(share === undefined ? {} : { share }),
        } satisfies Lease;
      }).pipe(Effect.uninterruptible),

    // Call at start and whenever one of these settings changes, with all of
    // them.  A resource whose slots rose emits its slot keys; one whose slots
    // fell lets its running steps finish while new ones wait.  A new speed
    // limit reaches the running downloads (shares.ts).  Usage reports turned
    // off drop the setup reports waiting to be sent.
    // An own tool set, changed or unset looks at its file and emits the
    // tool's key, so a step held or failed on it takes the new one.
    useSettings: (next: HostSettings): Effect.Effect<void> =>
      Effect.gen(function* () {
        const before = resources.map(slots);
        const ownBefore = own();
        const answerBefore = settings.usageReports;
        const tipsBefore = settings.showTips;
        const termsBefore = settings.termsAsked;
        settings = next;
        yield* shares.moved;
        // An answer, or its change, takes the question's notice off, or
        // changes it, for every client.
        if (
          (answerBefore?.allow !== next.usageReports?.allow ||
            answerBefore?.words !== next.usageReports?.words) &&
          machine?.onChange !== undefined
        )
          yield* machine.onChange;
        if (tipsBefore !== next.showTips) yield* machine?.onChange ?? Effect.void;
        if ((termsBefore === undefined) !== (next.termsAsked === undefined)) {
          yield* machine?.onChange ?? Effect.void;
          if (next.termsAsked === undefined) yield* onKey(termsKey);
        }
        yield* Effect.forEach(
          resources.filter((r, i) => slots(r) > before[i]!),
          freed,
          { discard: true },
        );
        const ownNow = own();
        const moved = [...new Set([...Object.keys(ownBefore), ...Object.keys(ownNow)])].filter(
          (t) => ownBefore[t as OwnToolName] !== ownNow[t as OwnToolName],
        ) as ReadonlyArray<OwnToolName>;
        if (moved.length > 0) {
          const at = yield* now;
          for (const tool of moved) {
            ownSeen.delete(tool);
            const file = ownNow[tool];
            if (file !== undefined) yield* ownTool(tool, file, at);
            yield* onKey(toolKey(tool));
          }
          // The file now set is no longer offered, and shows its version.
          yield* found?.lookSoon ?? Effect.void;
          if (machine?.onChange !== undefined) yield* machine.onChange;
        }
        yield* reports?.settingChanged ?? Effect.void;
      }),

    // Whether `file` can run as the user's own `tool`, which a
    // write of its setting checks first: the reason it can't, or none.
    ownToolProblem: (tool: OwnToolName, file: string) => ownToolProblem(files)(tool, toolAt(file)),

    /** Whether a download `client` asked for at `added` waits for a person to read what Arroxy is for (terms.ts). */
    waitsForTerms: (client: string, added: Micros) =>
      waitsForTerms(settings.termsAsked, client, added),
    /**
     * What `reader`, a kind of client that has just added or `log`, hears of
     * what Arroxy is for while nobody has read it: that its downloads wait, each
     * time, where it shows the page; else the note, the first time only.
     */
    termsTold: (reader: string) => (showsTerms(reader) ? termsNotice : termsNote(reader)),

    // A folder's state on this machine, and whether it has room for `need`
    // bytes.  Never makes anything.  A missing folder is ready when the
    // volume it would be on is there; it is held offline when a volume
    // seen mounted closer to it isn't mounted now, which is looked at again
    // after a while, and fails as never seen when the nearest folder that
    // exists is where volumes mount, or a drive's root is missing.
    // One the computer starts things from fails too.
    folderState: (folder: string, at: Micros, need = 0, largest = 0): Effect.Effect<FolderState> =>
      downloadLook(folder, at, need, largest),
    // The same look at a folder a run writes in already, or one Arroxy picks for
    // work of its own, which may be one in Arroxy's own data: a download's was
    // asked for by `folderState` before its run began, and is again before the
    // next.
    runFolderState: (folder: string, at: Micros, need: number): Effect.Effect<FolderState> =>
      look(folder, at, need, 0),
    barred,
    ownPaths,
    // Reads the mount table anew, for a caller that asks where a path leads now.
    freshMounts: freshTable,
    holdsTools,

    // The folders picked in the Flatpak, with their own paths on the computer
    // (`ownFolders`), as the queue's record lists them; none anywhere else.
    picked: pickedOwn.folders,
    // A path in one of those by its own path; any other as it is.
    ownPath: pickedOwn.ownPath,

    // The addresses of the shares and drives Host ever reached, and of those
    // the computer has mounted now, a mapped drive's share among them.
    sharesUsed: Effect.gen(function* () {
      const seen = [...(yield* volumes.all).values()].flatMap((v) => [v.share ?? "", v.mount]);
      return [...seen, ...(yield* mountTable()).flatMap((m) => [m.source, m.point])];
    }),

    // Where a folder choice is now: in the Flatpak, for one given by a picked
    // folder's own path, there (`inPicked`); under a point a drive was last
    // seen mounted at, which nothing holds now, the same folder under where
    // that drive is mounted now; otherwise, or while it isn't mounted, the
    // folder as given.  `folderState` and every file call take a path as
    // given, so a path recorded under the old point reads offline rather
    // than reaching the disk under it.  Reads only.
    follow: (folder: string): Effect.Effect<string> =>
      Effect.gen(function* () {
        // Not part of the wait: a drive that moved is found by it.
        yield* mountTable();
        const located = yield* inRead(`follow\0${folder}`, locate(folder));
        if (Option.isNone(located) || located.value.hung) return folder;
        const { abs, real, here, listed } = located.value;
        const picked = yield* inPicked({ abs, real, here });
        if (picked !== undefined) return picked;
        const points = yield* volumes.points;
        const point = followedFrom(real, here, listed, points.keys(), platform);
        if (point === undefined) return folder;
        const to = yield* mountOf(points.get(point)!);
        if (to === undefined || to === point) return folder;
        return path.join(to, path.relative(point, isUnder(abs, point, platform) ? abs : real));
      }),

    // `folderState`, making the folder when it is ready, and failing for a
    // drive's root on Windows that takes no files (`takesFile`).  Only Library's
    // `begin` calls it, with the folder where it is now (`follow`).
    ensureFolder: (folder: string, at: Micros, need = 0, largest = 0): Effect.Effect<FolderState> =>
      Effect.gen(function* () {
        const state = yield* downloadLook(folder, at, need, largest);
        if (state._tag !== "ready") return state;
        // Made (checked, so a volume that went meanwhile reads offline),
        // too long, or the code the OS refused it with.
        const made = yield* quietly(
          Effect.tap(files.mkdir(folder), () =>
            platform === "win32" && isRoot(folder) ? takesFile(folder) : Effect.void,
          ).pipe(
            Effect.catchIf(
              (e) => !isOffline(e),
              (e) => Effect.succeed((e as NodeJS.ErrnoException).code ?? "EIO"),
            ),
          ),
        );
        if (Option.isNone(made)) return heldOffline(folder, at);
        if (made.value === "made") return state;
        return made.value === "ENOSPC" ? heldFull(folder, at, need, 0) : failed(folder);
      }),

    volumeOf,
    volumeNamed,

    // The dual of `volumeOf`: the path `within` a recorded volume,
    // where the volume is mounted now, or the offline hold of that path under
    // the volume's last mount point while it isn't; the offline answer carries
    // that path too, for a read that wants the file's name while the volume is
    // away, and the drive it waits for as a person knows it (`driveName`).
    // Reads the mount table again unless `fresh` is false, so a drive
    // unplugged a moment ago isn't taken for one there; a caller that only
    // reads may skip it.
    at: (
      volume: string,
      within: string,
      at: Micros,
      fresh = true,
    ): Effect.Effect<
      | { readonly _tag: "mounted"; readonly path: string }
      | {
          readonly _tag: "offline";
          readonly path: string;
          readonly hold: Hold;
          readonly drive?: string;
        }
    > =>
      Effect.gen(function* () {
        const mount = yield* mountOf(volume, fresh);
        if (mount !== undefined)
          return { _tag: "mounted", path: path.join(mount, within) } as const;
        const last = (yield* volumes.all).get(volume)?.mount;
        const where = joinRecorded(last ?? "", within);
        const drive = last === undefined ? undefined : driveName(last);
        return {
          _tag: "offline",
          path: where,
          hold: folderOffline(where, at),
          ...(drive === undefined ? {} : { drive }),
        } as const;
      }),

    // Takes back what a tool made at a volume's last mount point while the
    // volume is away: the folder `within` there, on the disk beneath, with
    // all it holds.  A tool makes its own output folders, past the checked
    // `mkdir`, so a drive gone as its step ran leaves them there.  Under the
    // volume's maker lock and against a fresh mount table, so a volume
    // mounted again meanwhile keeps its own folder.  Nothing on a volume
    // that can't leave.
    takeBack: (volume: string, within: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        let lock = makers.get(volume);
        if (lock === undefined) makers.set(volume, (lock = Semaphore.makeUnsafe(1)));
        yield* lock.withPermits(1)(
          Effect.gen(function* () {
            if ((yield* mountOf(volume, true)) !== undefined) return;
            const last = (yield* volumes.all).get(volume)?.mount;
            if (last === undefined || !thisStyle(last, platform) || !canLeave(last)) return;
            yield* Effect.ignore(raw.remove(path.join(last, within)));
          }),
        );
      }),

    driveIs,

    // What a step with a finished file in `folder` waits on its drive for, told
    // to `tell` as it changes, by a hold with no time, or none: `begin` after a
    // while, `silent` at once, as a call got no answer.  `over`, which every end
    // of the wait runs, tells none and stops.  `shown`: the folder the hold names.
    driveWait: (
      folder: string,
      shown: string,
      tell: (hold: Hold | undefined) => Effect.Effect<void>,
    ) => {
      let said: Hold | undefined;
      let telling: Fiber.Fiber<void> | undefined;
      const say = Effect.gen(function* () {
        const is = yield* ownDriveIs(folder);
        const code =
          is === "answers" ? undefined : is === "writing" ? "drive_writing" : "folder_offline";
        if (code === said?.code) return;
        const at = said?.since ?? (yield* now);
        const of = code === "drive_writing" ? driveWriting(shown, at) : folderOffline(shown, at);
        const { until: _, ...hold } = of;
        said = code === undefined ? undefined : hold;
        yield* tell(said);
      });
      const begin = Effect.uninterruptible(
        Effect.gen(function* () {
          telling ??= yield* Effect.forkDetach(
            Effect.interruptible(
              Effect.andThen(
                Effect.sleep(SLOW_WRITE),
                Effect.forever(Effect.andThen(say, Effect.sleep(SAID_AGAIN))),
              ),
            ),
          );
        }),
      );
      const over = Effect.suspend(() => {
        const stop = telling === undefined ? Effect.void : Fiber.interrupt(telling);
        telling = undefined;
        return Effect.andThen(
          stop,
          Effect.suspend(() => {
            if (said === undefined) return Effect.void;
            said = undefined;
            return tell(undefined);
          }),
        );
      });
      return { begin, silent: Effect.andThen(begin, say), over };
    },
    // The recorded volumes that aren't mounted and may not be known again when
    // they are: the folders picked in the Flatpak that don't open.  Picked again
    // one is known only by the same path and drive (`pickedId`), so not once it
    // was renamed or its stick got another name, and never where the portal
    // tells no path.
    forgotten: Effect.gen(function* () {
      if (options.sandboxed !== true) return [];
      const mounts = yield* mountTable();
      return [...(yield* volumes.all).values()]
        .filter((v) => unopened(v.mount, mountAt(v.mount, mounts, platform)))
        .map((v) => v.key);
    }),

    // Whether a volume Host recorded is mounted now.
    mounted: (key: string): Effect.Effect<boolean> =>
      Effect.map(mountOf(key), (m) => m !== undefined),

    // Where a volume Host recorded is mounted now, or undefined while it
    // isn't; `fresh` reads the mount table again first, for a caller that
    // must not take a volume unplugged a moment ago for one still there.
    mountOf: (key: string, fresh = false): Effect.Effect<string | undefined> => mountOf(key, fresh),

    // Whether a file is there: on a share that doesn't answer in time,
    // offline.  One the OS won't let Arroxy look for, as in a folder closed to
    // the person, counts as there: absent is said only where nothing is.
    present: (file: string): Effect.Effect<"present" | "absent" | "offline"> =>
      Effect.gen(function* () {
        const r = yield* quietly(
          Effect.catchIf(
            files.exists(file),
            (e) => !isOffline(e),
            () => Effect.succeed(true),
          ),
        );
        return Option.isNone(r) ? "offline" : r.value ? "present" : "absent";
      }),

    // Records that a name of `bytes` failed as too long on a volume; its
    // limit only goes down.
    lowerNameLimit: (key: string, bytes: number): Effect.Effect<void> =>
      volumes.lower(key, Math.max(1, Math.floor(bytes))),

    // Opens a file in its app, or reveals it in its folder (`openFile`, which
    // holds the policy); the answer says which, or why neither.  With `ask`,
    // the person at the computer picks the app, asked in `language`; as
    // "folder" it is only revealed, whatever its kind.  A dry
    // run starts nothing and answers by the same policy.
    open: (
      file: string,
      dryRun: boolean,
      how?: "folder" | { readonly language?: string | undefined },
    ): Effect.Effect<Opened> =>
      Effect.promise(() =>
        openFile(
          file,
          dryRun ? inertOpener : (options.opener ?? systemOpener),
          typeof how === "object" ? askWords(how.language) : how,
        ),
      ),

    // Opens a note of Arroxy's in Obsidian, or shows it in its folder (`openNote`).
    openNote: (file: string, dryRun: boolean): Effect.Effect<Opened> =>
      Effect.promise(() => openNote(file, dryRun ? inertOpener : (options.opener ?? systemOpener))),

    // Moves a file to the OS's trash (`trashFile`, or in the Flatpak
    // `trashFromSandbox`); fails when it refuses.  The desktop's trash takes
    // no file in a folder the Flatpak was given through the system's folder
    // picker (`pickedMount`), so there it answers `no_trash`, but for a file
    // that is gone from one that opens.
    // On Windows, only a volume mounted at a drive letter, not a network
    // one, has a Recycle Bin: anywhere else sending a file there may delete
    // it for good, as it may one with a path the bin isn't given
    // (`pathWont`), so it answers `no_trash`.
    trash: (file: string): Effect.Effect<"trashed" | "no_trash", unknown> =>
      Effect.gen(function* () {
        const picked = yield* pickedMount(file);
        if (picked !== undefined)
          return isDocument(picked) && !(yield* files.exists(file)) ? "trashed" : "no_trash";
        if (options.sandboxed === true)
          return yield* trashFromSandbox(file, files, options.desktopTrash ?? desktopTrash);
        const bin = options.recycle ?? recycleBin;
        let volume: string | undefined;
        if (platform === "win32") {
          const drive = binDrive(file, yield* mountTable());
          if (drive === undefined || pathWont(file) !== undefined) return "no_trash";
          volume = drive.volume;
        }
        const recycle = (f: string, signal: AbortSignal) => bin(f, volume, signal);
        return yield* options.home !== undefined
          ? trashFile(file, platform, options.home, files, undefined, recycle)
          : trashFile(
              file,
              platform,
              os.homedir(),
              files,
              process.env["XDG_DATA_HOME"] || undefined,
              recycle,
            );
      }),
    // Answers, for one removal's files, whether `trash` would take a file of
    // `size` bytes: why not where it would answer `no_trash`, the path's
    // reason last, since a shorter or better name helps with none of the
    // others; and `takes` too where the drive can't tell, since `trash` then
    // keeps the file.  Each drive is asked once.
    trashLook: (): ((file: string, size: number) => Effect.Effect<TrashTakes>) => {
      const limits = new Map<string, ReturnType<typeof binLimit>>();
      return (file, size) =>
        platform !== "win32"
          ? Effect.map(pickedMount(file), (m) => (m === undefined ? "takes" : "no_trash"))
          : Effect.gen(function* () {
              const drive = binDrive(file, yield* mountTable());
              if (drive === undefined) return "no_trash" as const;
              const limit =
                limits.get(drive.root) ?? (options.binLimit ?? binLimit)(drive.root, drive.volume);
              limits.set(drive.root, limit);
              const most = yield* Effect.tryPromise(() => limit);
              if (typeof most === "string") return most;
              return size > most ? "too_large" : (pathWont(file) ?? "takes");
            }).pipe(Effect.orElseSucceed(() => pathWont(file) ?? "takes"));
    },
    // Watches `folders` and every folder under them until closed
    // (`watchFolders`); undefined where Host watches no folder.
    watchFolders: watchPlatforms.has(platform)
      ? (
          folders: ReadonlyArray<string>,
          changed: (paths: ReadonlyArray<string>) => void,
        ): Effect.Effect<FolderWatch> =>
          watchFolders(platform, folders, mountTable(), files, changed, options.watchTree)
      : undefined,
    // Whether `p`, no link followed, lies on a network share, by the OS's
    // mount table alone.
    onShare: (p: string): Effect.Effect<boolean> =>
      Effect.map(
        Effect.orElseSucceed(mountTable(), () => []),
        (table) => networkTypes.has(mountAt(p, table, platform).type),
      ),
    // Marks files as downloaded from `link` (`markDownloaded`).
    markDownloaded: (
      paths: ReadonlyArray<string>,
      link: string,
    ): Effect.Effect<ReadonlyArray<Marked>> => markDownloaded(paths, link, platform, files),
    // Every call the core makes on a user's files and folders (files.ts).
    files,

    // The OS's folders by role, which the shipped folders sit in, read once
    // so the planner and the places the schema serves never disagree.
    homes: homesNow,
    // A folder as the user gives one, such as a look-in folder or a file
    // picked for Find it, as a path on this computer: `~`, a place and a
    // root with no drive resolved as a folder choice is (shipped.ts,
    // `folderAt`), and in the Flatpak a path in a picked folder's own
    // (`inPicked`).
    folderAt: (folder: string): Effect.Effect<string> =>
      Effect.gen(function* () {
        const homes = yield* homesNow;
        const at = folderAt(folder, { homes, home: options.home ?? os.homedir() });
        if (options.sandboxed !== true || !path.isAbsolute(at)) return at;
        return (yield* inPicked(yield* locate(at))) ?? at;
      }),

    // The newest listed version of a tool, ready, or the hold or failure
    // that answers the step (tools.ts).  `tryAt`: the task's Try now stamp,
    // which lets one attempt through a `tool_retry` backoff; `outsideSteps`:
    // a caller no step stands behind keeps the setup going to its end.
    ensureTool: (
      tool: ToolName,
      at: Micros,
      tryAt?: Micros,
      opts?: { readonly outsideSteps?: true },
    ): Effect.Effect<Readied> => {
      const file = isOwnTool(tool) ? own()[tool] : undefined;
      if (file !== undefined) return ownTool(tool as OwnToolName, file, at);
      if (tools !== undefined) return tools.ensureTool(tool, at, tryAt, opts);
      return Effect.succeed(
        tool === "js-runtime"
          ? { _tag: "ready", ref: jsRuntime() }
          : { _tag: "failed", failure: { code: "no_tool_for_platform", params: { tool } } },
      );
    },
    // Keeps the tools `refs` on disk until the scope closes, however new a
    // version comes: whoever runs a tool takes this as its work starts
    // (tools.ts, `inUse`).
    inUse: (refs: ReadonlyArray<ToolRef>): Effect.Effect<void, never, Scope.Scope> =>
      tools?.inUse(refs) ?? Effect.void,
    // The version of `tool` to run now, for a caller no step stands behind
    // that only uses a tool once it is set up, as the encoders' warm-up:
    // of Arroxy's, the newest listed version once it is ready, starting no
    // setup, since Host's setup ahead owns it (tools.ts, `ready`); the
    // user's own as a step's ask finds it, which for an own yt-dlp may
    // start the setup of the listed one it borrows from.
    readyTool: (tool: ToolName, at: Micros): Effect.Effect<ToolRef | undefined> => {
      const file = isOwnTool(tool) ? own()[tool] : undefined;
      if (file !== undefined)
        return Effect.map(ownTool(tool as OwnToolName, file, at), (r) =>
          r._tag === "ready" ? r.ref : undefined,
        );
      if (tool === "js-runtime") return Effect.succeed(jsRuntime());
      return tools?.ready(tool) ?? Effect.succeed(undefined);
    },
    // A version of a tool that a step is only the better for, and never waits
    // for (tools.ts, `readyOrOlder`).
    betterTool: (tool: ToolName): Effect.Effect<ToolRef | undefined> =>
      tools?.readyOrOlder(tool) ?? Effect.succeed(undefined),
    // The version `readyTool` gives, for the many downloads that wait for a
    // newer one: cheap to ask, and no promise that its files are still there.
    versionSetUp: (tool: ToolName): Effect.Effect<string | undefined> => {
      const file = isOwnTool(tool) ? own()[tool] : undefined;
      if (file !== undefined)
        return Effect.map(
          orOffline(lookOwn(files, tool as OwnToolName, toolAt(file)), "offline" as const),
          (r) => (r !== "offline" && r._tag === "ready" ? r.ref.version : undefined),
        );
      if (tool === "js-runtime") return Effect.succeed(jsRuntime()?.version);
      return tools?.versionSetUp(tool) ?? Effect.succeed(undefined);
    },
    // Before a request on a route: its `route_down` hold while it is down
    // (routes.ts).
    routeGate: routes.gate,
    // After a request on a route failed as one that may pass: its hold if
    // the route is down.
    routeDownAfter: routes.downAfter,
    // Host liveness, a route's per host (routes.ts): a step's wait while
    // its host is quiet, and how its request to the host ended.
    hostWait: routes.hostWait,
    hostGate: routes.hostGate,
    checkEnd: routes.checkEnd,
    hostEnded: routes.hostEnded,
    // Whether the link a downloader couldn't resolve has a host that doesn't
    // exist (`hostNames.ts`); a test sets its own, so no name server is asked.
    linkHostMissing: (unresolved: Unresolved) =>
      (options.linkHostMissing ?? linkHostMissing)(unresolved),
    // An own tool's row names its file, ready as its last look found it.
    tools: (): ReadonlyArray<ToolRow> => {
      const rows = tools?.tools() ?? [];
      const mine = own();
      const ownRow = (tool: string, file: string): ToolRow => {
        const version = found?.ownVersion(tool as OwnToolName);
        return {
          tool,
          state: ownSeen.get(tool) === false ? "missing" : "ready",
          path: file,
          ...(version === undefined ? {} : { version }),
        };
      };
      return [
        ...rows.map((r) => {
          const file = mine[r.tool as OwnToolName];
          return file === undefined ? r : ownRow(r.tool, file);
        }),
        ...Object.entries(mine)
          .filter(([t, f]) => f !== undefined && !rows.some((r) => r.tool === t))
          .map(([t, f]) => ownRow(t, f!)),
      ];
    },
    // Whether the manifest in force refuses `link`: a site Arroxy doesn't
    // download from (docs/adr/0014-remote-site-refusals.md).  Without a
    // manifest, as in tests that run no tools, none.
    refuses: (link: string): boolean => tools?.refuses(link) ?? false,
    /** The stores that have the browser extension now, by the manifest in force; none without one. */
    extensionStores: () => tools?.extensionStores() ?? [],
    // The downloaders' order at each site the manifest in force gives
    // (`orders.ts`); without a manifest, as in tests that run no tools, none.
    orders: (): { readonly [site: string]: unknown } => tools?.orders() ?? {},
    // Counts a downloader's answer to one turn for the day's usage report
    // (reports.ts); nothing where reports are off or the core has no collector.
    answered: (a: Answer): Effect.Effect<void> =>
      Effect.andThen(
        reports?.onAnswer(a) ?? Effect.void,
        a.identity === "signed_in" && a.answer === "ok"
          ? (uses?.note(["sign_in"]) ?? Effect.void)
          : Effect.void,
      ),
    // Whether usage reports are on as the core ships them, which the
    // setting's record shows as its shipped value: on, unless this computer's
    // place asks first.  A core with no collector sends none, so it ships on.
    reportsOnByDefault: (): boolean =>
      reports === undefined || consent.permit(undefined) !== undefined,
    // The running version's release notes, which What's new opens, also
    // once its line is dismissed.
    releaseNotes: { version, page: releaseNotesPage(version) },
    // The running version's notes and, while What's new stands, those of
    // each release since the version told, or after an upgrade from old
    // Arroxy one list of what is new since it (`unreadNotes`), in the best
    // language the build has them in for `language`, else English; beside
    // them what the offered update brings, where its page was read.
    // `readOffered`: read the offered release's page first, where none of it is held.
    notes: (language?: string, readOffered?: boolean) =>
      Effect.map(
        Effect.andThen((readOffered && machine?.update?.readNotes) || Effect.void, toldNow),
        (t) => {
          const u = machine?.update?.current();
          return {
            language: languageOf(notesData, language),
            releases: unreadNotes(notesData, version, toldRelease(t), language),
            ...(u?.notes === undefined
              ? {}
              : {
                  offered: {
                    version: u.version,
                    page: releaseNotesPage(u.version),
                    lines: u.notes,
                  },
                }),
          };
        },
      ),
    // The core record's notices Host keeps: the manifest's and the tools',
    // a stuck one's with why no command installs the user's own, then
    // What's new.  While the user's own file of a tool is set, the downloads
    // run it, so its own notice stands in for those about Arroxy's build,
    // but for one whose file it borrows (`borrowed`): while no listed
    // version that has it is ready, that build's notice stays, with its fix
    // but not `needsPerson`, as the user's own still downloads, only without
    // that file; with no build for this computer there is never one to borrow.
    // Tasks tells Asks of each finished download, and the tips and usage
    // reports what it was made with: the reports only where they may say it.
    itemDone: (made?: Effect.Effect<Downloaded | undefined, unknown>): Effect.Effect<void> =>
      Effect.andThen(
        asks.itemDone(),
        tips === undefined || made === undefined
          ? Effect.void
          : Effect.flatMap(made, (d) =>
              d === undefined
                ? Effect.void
                : Effect.andThen(
                    tips.finished(d),
                    uses === undefined || mayMark("counted") === undefined
                      ? Effect.void
                      : uses.note(usesOfDownload(d)),
                  ),
            ).pipe(Effect.ignoreCause),
      ),
    itemFailed: (code: Failed["code"]): Effect.Effect<void> =>
      uses?.note(usesOfFailure(code)) ?? Effect.void,
    /** A module finished work a person or their agent asked for, which usage reports count by its name alone (uses.ts). */
    used: (thing: Thing): Effect.Effect<void> => uses?.noteBeside([thing]) ?? Effect.void,
    // A client's call was answered, which the tips and usage reports count as use where it is (uses.ts).
    // An ask up while the person did something in the window was asked then;
    // what answered it Asks notes itself.
    called: (c: Call): Effect.Effect<void> => {
      const used = tips?.called(c) ?? Effect.void;
      if (uses === undefined) return used;
      const names = usesOf(c);
      const noted = Effect.andThen(used, uses.noteBeside(names));
      if (!names.includes("window") || mayMark("star_ask") === undefined) return noted;
      // Beside the call, too: the read waits behind the core's own writes.
      const asked = Effect.flatMap(asks.upNow, uses.noteBeside).pipe(Effect.ignoreCause);
      return Effect.andThen(noted, Effect.forkDetach(asked, { startImmediately: true })).pipe(
        Effect.asVoid,
      );
    },
    notices: noticesFor,
    // The day's tip, what was used and what was shown (tips.ts).
    tips,
    // A client dismissed these notices: What's new goes for every client and
    // every later start of this version, the offered update's goes for that
    // version, and Asks and the tips answer their own.  Answers whether one went, or in a
    // dry run whether it would.
    dismiss: (
      ids: ReadonlyArray<string>,
      dryRun = false,
      by: Audience = "none",
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const t = yield* toldNow;
        // While the import's question is open, only its answer ends it.
        const tells =
          t.version !== version &&
          ids.includes(updatedId) &&
          !(t.version === PREDECESSOR && asking(Option.getOrUndefined(t.upgrade)));
        const newer = machine?.update?.current()?.version;
        const updateTold =
          newer !== undefined &&
          ids.includes(updateAvailableId(newer)) &&
          (yield* dismissedUpdate) !== newer;
        const oldDataTold =
          ids.includes(OLD_DATA_CAME) &&
          Object.keys(accountsAt(Option.getOrUndefined(t.upgrade)?.data, "own")).length > 0 &&
          (dryRun ||
            (yield* changeUpgrade((u) =>
              Effect.succeed(u.data === undefined ? undefined : { ...u, data: dismissed(u.data) }),
            )));
        const lookTold =
          ids.includes(OLD_LOOK) &&
          ["given", "offered"].includes(Option.getOrUndefined(t.upgrade)?.look ?? "") &&
          (dryRun || (yield* changeUpgrade((u) => Effect.succeed({ ...u, look: "told" }))));
        const asked = yield* asks.dismiss(ids, dryRun, by);
        const tipEnded = (yield* tips?.dismiss(ids, dryRun) ?? Effect.succeed(false)) === true;
        const firstStartAnswered =
          options.firstStart === undefined ? false : yield* options.firstStart.answer(ids, dryRun);
        const answered = asked || tipEnded || firstStartAnswered || oldDataTold || lookTold;
        if (!tells && !updateTold) return answered;
        if (dryRun) return true;
        if (tells) {
          if (sql !== undefined)
            yield* sql`UPDATE host_heartbeat SET told_version = ${version}`.pipe(Effect.orDie);
          seen = { ...(yield* toldNow), version };
        }
        if (updateTold) {
          if (sql !== undefined)
            yield* sql`UPDATE host_heartbeat SET update_dismissed = ${newer}`.pipe(Effect.orDie);
          updateDismissed = newer;
        }
        if (machine?.onChange !== undefined) yield* machine.onChange;
        return true;
      }),
    // Whether this core's database was built beside old Arroxy's folder,
    // and that folder where the record kept it: what going back to old
    // Arroxy is offered on, with the folders an answer to the import's
    // question found old Arroxy downloaded to, none before it.
    upgradedFrom: Effect.map(toldNow, (t) => {
      const u = Option.getOrUndefined(t.upgrade);
      return u === undefined
        ? undefined
        : { ...(u.place === undefined ? {} : { old: u.place }), folders: u.folders };
    }),
    // Whether the import's question, the first or the second, is open,
    // answered, or never asked.
    importState: Effect.map(toldNow, (t): "not_asked" | "asking" | "answered" => {
      const u = Option.getOrUndefined(t.upgrade);
      return options.oldArroxy === undefined || u?.place === undefined
        ? "not_asked"
        : asking(u) || askingAgain(u)
          ? "asking"
          : "answered";
    }),
    // What a device's first-start steps depend on that only Host knows
    // (first-start.ts): the import's state and answer, and whether the
    // usage reports question waits to be answered.
    firstStartFacts: Effect.gen(function* () {
      const t = yield* toldNow;
      const u = Option.getOrUndefined(t.upgrade);
      const state =
        options.oldArroxy === undefined || u?.place === undefined
          ? ("not_asked" as const)
          : asking(u)
            ? ("asking" as const)
            : ("answered" as const);
      return {
        importState: state,
        brought: u?.brought === true,
        unticked: u?.unticked ?? [],
        reportsAsk:
          state !== "asking" &&
          reports !== undefined &&
          consent.notice(settings.usageReports) === "ask",
        termsAsk: settings.termsAsked !== undefined,
      };
    }),
    // A device finished first start: What's new, whose report Done already
    // showed, goes unless it still offers something beyond Dismiss or holds
    // notes of releases before this one, which Done doesn't show and which
    // would go with it.
    firstStartDone: Effect.gen(function* () {
      const buttons: ReadonlyArray<FirstStartMark> = [
        "first_start_done",
        ...(importButton === undefined ? [] : [importButton]),
      ];
      yield* uses?.note(buttons) ?? Effect.void;
      const t = yield* toldNow;
      const u = Option.getOrUndefined(t.upgrade);
      if (t.version === version || asking(u) || u?.browser !== undefined) return;
      // What is still coming over, or didn't, is told there.
      if (newsStands(u?.data)) return;
      const unread = notesSince(notesData.structure, version, toldRelease(t));
      if (unread.some((r) => r.version !== version)) return;
      if (sql !== undefined)
        yield* sql`UPDATE host_heartbeat SET told_version = ${version}`.pipe(Effect.orDie);
      seen = { ...t, version };
      if (machine?.onChange !== undefined) yield* machine.onChange;
    }),
    // The import's record: while its question is open, what old Arroxy's
    // files would bring now; once answered, how old downloads and Explore's
    // sign-ins went, where the answer covered either; undefined otherwise,
    // or with no old Arroxy.  Sign-ins that wait carry what the desktop app
    // needs to copy them, which only the core's own computer may be sent.
    importQuestion: Effect.gen(function* () {
      const u = Option.getOrUndefined((yield* toldNow).upgrade);
      if (options.oldArroxy === undefined || u?.place === undefined) return undefined;
      const { place, data = {} } = u;
      if (asking(u)) {
        const q = yield* options.oldArroxy.preview(place);
        const more = offered(yield* lookFor(parts, place, data));
        return { ...q, groups: [...q.groups, ...more], left: stillLeft(parts, q.left) };
      }
      if (askingAgain(u))
        return {
          groups: offered(yield* lookFor(parts, place, data)),
          profiles: [],
          left: [],
          second: true as const,
        };
      const groups = decidedGroups(data);
      if (groups.length === 0) return undefined;
      const keep =
        data.signIns?.state !== "waiting" ? undefined : yield* parts.signIns?.keep ?? noHosts;
      return {
        groups: groups.map((g) =>
          g.signIns === undefined || keep === undefined
            ? g
            : { ...g, signIns: { ...g.signIns, from: place, keep } },
        ),
        profiles: [],
        left: [],
        answered: true as const,
      };
    }).pipe((q): Effect.Effect<ImportQuestion | undefined> => q),
    // Answers the import's question, once, unless the settings it ticks
    // can't be read or written then: that brings nothing, leaves the question
    // open and answers why.  The files are read first, then
    // what is ticked is written beside the record of the answer in one
    // transaction, which finds that question still open or writes nothing,
    // so two clients answering at once write it once.  `beside`: the groups
    // named beside everything, which Explore's sign-ins need (old-data.ts),
    // and `own`: it came from the core's own computer, without which they
    // stay undecided, and what only that computer sets stays behind, said in
    // the report.  `by`: the kind of client that answered.
    // Old downloads and sign-ins are only decided here and come over after.
    // `not_asked` with no question ever, `answered` when none is open, and
    // `unchanged` for one that leaves the second question as it was: all it
    // asks about is sign-ins, on which the answer had no say.
    answerImport: (
      ticked: ImportTicked,
      beside: ReadonlyArray<string> = [],
      own = true,
      by?: string,
    ): Effect.Effect<ImportOutcome> =>
      Effect.gen(function* () {
        const u = Option.getOrUndefined((yield* toldNow).upgrade);
        if (sql === undefined || options.oldArroxy === undefined || u?.place === undefined)
          return "not_asked" as const;
        const { place } = u;
        const second = askingAgain(u);
        if (!second && !asking(u)) return "answered" as const;
        const offers = yield* lookFor(parts, place, u.data ?? {});
        const said = {
          everything: ticked === "everything",
          groups: ticked === "everything" ? beside : ticked.groups,
          own,
        };
        if (second) {
          // What this look found is what stays asked: the question ends
          // with old Arroxy's folder gone since the start.
          unasked = offers;
          const wrote = yield* changeUpgrade((stored) => {
            const data = stored.data ?? {};
            const next = decided(data, offers, said, "own");
            return Effect.succeed(
              next.downloads === data.downloads && next.signIns === data.signIns
                ? undefined
                : { ...stored, data: next },
            );
          });
          toBring.openUnsafe();
          if (wrote) return "done" as const;
          if (askingAgain(Option.getOrUndefined((yield* toldNow).upgrade)))
            return "unchanged" as const;
          if (machine?.onChange !== undefined) yield* machine.onChange;
          return "answered" as const;
        }
        const settingsOnly =
          ticked === "everything"
            ? ticked
            : {
                groups: ticked.groups.filter((g) => g !== DOWNLOADS && g !== SIGN_INS),
                profiles: ticked.profiles,
              };
        const more =
          ticked === "everything" || ticked.groups.some((g) => g === DOWNLOADS || g === SIGN_INS);
        const write = yield* options.oldArroxy.answer(place, settingsOnly, yield* now, more, {
          client: by ?? "core",
          own,
        });
        let failed: Imported["failed"];
        const wrote = yield* changeUpgrade(
          (stored) =>
            Effect.gen(function* () {
              if (!asking(stored)) return undefined;
              const stood = yield* standsChanged;
              const done = yield* write;
              if (mayYetCome(done.report)) {
                failed = done.report.failed;
                return undefined;
              }
              const data = decided(stored.data ?? {}, offers, said, "news");
              const took = [data.downloads?.state, data.signIns?.state].includes("waiting");
              return {
                place: stored.place,
                report: { ...done.report, left: stillLeft(parts, done.report.left) },
                ...(done.browser === undefined ? {} : { browser: done.browser }),
                folders: done.folders,
                brought: done.brought || took,
                came: broughtBy(stood, yield* standsChanged),
                unticked: done.unticked ?? [],
                // This answer carried it, or left it behind; one that found old Arroxy's settings gone did neither, so the next start looks.
                ...(done.report.failed === undefined ? { look: "kept" as const } : {}),
                data,
              };
            }),
          () => void (unasked = offers),
        );
        toBring.openUnsafe();
        if (wrote) {
          const button: FirstStartMark =
            ticked === "everything" || ticked.groups.length + ticked.profiles.length > 0
              ? "import_brought"
              : "import_fresh";
          if (mayMark(button) === undefined) importButton = button;
          else yield* uses?.noteBeside([button]) ?? Effect.void;
          return "done";
        }
        return failed === undefined ? "answered" : { failed };
      }),
    // The desktop app's word on how its copy of Explore's sign-ins ended.
    // Answers whether it changed anything: only the first, while they wait.
    signInsCopied: (
      failed?: NonNullable<Imported["failed"]>,
      // The hosts the copy left alone.
      spared: ReadonlyArray<string> = [],
    ): Effect.Effect<boolean> =>
      Effect.gen(function* () {
        const u = Option.getOrUndefined((yield* toldNow).upgrade);
        const before = u?.data?.signIns;
        if (before?.state !== "waiting") return false;
        const { failed: _, state: __, ...kept } = before;
        const found =
          failed === undefined && parts.signIns !== undefined && u?.place !== undefined
            ? yield* parts.signIns.copied(u.place, kept, spared)
            : {};
        const news = yield* newsUp;
        return yield* changeUpgrade(({ data, ...u }) =>
          Effect.succeed(
            data?.signIns?.state !== "waiting"
              ? undefined
              : {
                  ...u,
                  data: ended(
                    data,
                    {
                      signIns: {
                        ...kept,
                        ...found,
                        ...(failed === undefined ? { state: "done" } : { state: "failed", failed }),
                      },
                    },
                    news,
                  ),
                },
          ),
        );
      }),
    // Reset Arroxy takes `part`, so what old Arroxy would still add to it
    // stays behind: old downloads coming over now stop, while a copy of
    // Explore's sign-ins the desktop app has begun still ends, in moments.
    leaveOldData: (part: string): Effect.Effect<void> =>
      Effect.gen(function* () {
        const group =
          part === "downloads" ? "downloads" : part === "sign_ins" ? "signIns" : undefined;
        if (group === undefined) return;
        const left = yield* changeUpgrade((stored) => {
          const data = leftBehind(stored.data ?? {}, group);
          return Effect.succeed(data === undefined ? undefined : { ...stored, data });
        });
        if (left && group === "downloads") leftBehindNow.openUnsafe();
      }),
    lookPicked,
    // Gives a person who came over before this Arroxy had Aurora their old
    // look back, once, as old-look.ts decides.
    bringOldLook: Effect.gen(function* () {
      const { oldLook } = options;
      const u = Option.getOrUndefined((yield* toldNow).upgrade);
      if (oldLook === undefined || u === undefined || asking(u)) return;
      if (u.look !== undefined) return yield* lookPicked;
      // An import that found old Arroxy's settings gone names everything unticked, which wasn't the person's choice.
      const leftOut =
        u.report?.failed === undefined &&
        (u.brought === false || u.unticked?.includes("preferences") === true);
      const look = yield* lookOf(oldLook, u.place, leftOut);
      yield* changeUpgrade((stored) =>
        Effect.gen(function* () {
          if (stored.look !== undefined) return undefined;
          // Reading old Arroxy's folder takes time, in which a look may have been picked here.
          if ((yield* oldLook.device).wears !== "own") return { ...stored, look: "kept" as const };
          if (look !== "given") return { ...stored, look };
          const stood = yield* standsChanged;
          yield* oldLook.wear;
          const came = broughtBy(stood, yield* standsChanged);
          return { ...stored, look, came: together(stored.came ?? nothingChanged, came) };
        }),
      );
    }),
    // Looks for what a person who already answered was never offered, which
    // opens the second question, and has a failed copy of the sign-ins made
    // again.  It and `bringOldData` run apart from the
    // core's start, so an old list of any length holds up nothing.
    lookForOldData: Effect.gen(function* () {
      const u = Option.getOrUndefined((yield* toldNow).upgrade);
      if (options.oldArroxy === undefined || u?.place === undefined) return;
      if (u.report === undefined) return;
      if (parts.signIns !== undefined)
        yield* changeUpgrade((stored) => {
          const data = retried(stored.data ?? {});
          return Effect.succeed(data === undefined ? undefined : { ...stored, data });
        });
      unasked = yield* lookFor(parts, u.place, u.data ?? {});
      if (offersSome(unasked) && machine?.onChange !== undefined) yield* machine.onChange;
    }),
    /** Whether `bringOldData` is bringing some over right now. */
    bringingOldData: () => bringing,
    // Brings the old downloads over, for as long as the core runs: whenever
    // an answer, or an earlier run cut short, left them waiting, and at its
    // start where the last try may do better now.
    bringOldData: Effect.gen(function* () {
      const place = Option.getOrUndefined((yield* toldNow).upgrade)?.place;
      const { downloads } = parts;
      if (place === undefined || downloads === undefined) return;
      for (let first = true; ; first = false) {
        yield* toBring.await;
        toBring.closeUnsafe();
        const before = Option.getOrUndefined((yield* toldNow).upgrade)?.data?.downloads;
        if (
          before?.state !== "waiting" &&
          !(first && before?.state === "failed" && mayPass(before.failed))
        )
          continue;
        leftBehindNow.closeUnsafe();
        bringing = true;
        const r = yield* downloads.bring(place).pipe(
          Effect.catchCause((c) =>
            Effect.as(Effect.logWarning("old_downloads_failed", c), { failed: "error" as const }),
          ),
          Effect.raceFirst(Effect.as(leftBehindNow.await, undefined)),
          Effect.ensuring(Effect.sync(() => (bringing = false))),
        );
        if (r === undefined) continue;
        const { failed: _, ...kept } = before;
        const news = yield* newsUp;
        yield* changeUpgrade(({ data, ...u }) =>
          Effect.succeed(
            // A reset left them behind just as they ended.
            data?.downloads?.state === "left"
              ? undefined
              : {
                  ...u,
                  data: ended(
                    data ?? {},
                    {
                      downloads: {
                        ...kept,
                        ...("came" in r
                          ? { state: "done", came: r.came }
                          : { state: "failed", failed: r.failed }),
                      },
                    },
                    news,
                  ),
                },
          ),
        );
      }
    }),
    // What a person sends to get help, beside what the front adds:
    // this machine, Host's recent tool setups, oldest first, and what the
    // upgrade from old Arroxy brought, as codes and counts, after What's
    // new is dismissed too.
    diagnostics: Effect.map(Effect.all([systemOf(consent.region), toldNow]), ([system, t]) => {
      const report = Option.getOrUndefined(t.upgrade)?.report;
      return {
        platform: {
          os: system.platform,
          release: system.release,
          arch: system.arch,
          runtime:
            process.versions["electron"] === undefined
              ? `Node ${process.versions.node}`
              : `Electron ${process.versions["electron"]}, Node ${process.versions.node}`,
        },
        setups: [...setups] as ReadonlyArray<SetupLine>,
        ...(report === undefined
          ? {}
          : {
              imported: {
                settings: report.came.settings,
                profiles: report.came.profiles,
                signInSource: report.came.signInSource,
                folder: report.came.folder !== undefined,
                left: report.left.map((l) => l.code),
                ...(report.failed === undefined ? {} : { failed: report.failed }),
              },
            }),
      };
    }),
    // Sends feedback; absent where the core has no address for it.
    feedback,
    // `redact` for this machine's home folder, its user and its name; a
    // test that sets its own home folder names neither, unless it names them.
    redact: <T>(v: T): T =>
      redact(
        v,
        options.home ?? os.homedir(),
        process.platform,
        options.names ??
          (options.home === undefined ? { user: accountName(), host: os.hostname() } : {}),
      ),
    retryTool: (tool: ToolName): Effect.Effect<void> => tools?.retryTool(tool) ?? Effect.void,
    // A look for a newer tools list, now (tools.ts, `lookForNewerTools`).
    lookForNewerTools: tools?.lookForNewerTools ?? Effect.void,
    // When it looks for one (tools.ts, `looks`); none where it never does.
    toolLooks: () => tools?.looks(),
    // The tools the core's downloads may run, which Host sets up before a
    // step asks, while it may download unasked.
    setUpAhead: (names: ReadonlyArray<ToolName>): Effect.Effect<void> =>
      tools?.setUpAhead(names) ?? Effect.void,
    // The signed list's models and what fetches their files, for Models
    // (models.ts); none where Host sets up no tools.
    listedModels:
      tools === undefined
        ? undefined
        : {
            listed: tools.models,
            fetch: tools.fetchModelFile,
            onChange: tools.onModels,
            room: toolOps.room,
          },
    // How far one of Host's holds has come, where it shows any: a tool
    // being set up.
    holdProgress: (hold: Hold): Progress | undefined =>
      hold.code === "tool_setup" && typeof hold.params["tool"] === "string"
        ? tools?.progress(hold.params["tool"])
        : undefined,
    // Call when the route setting changes.
    routeChanged: Effect.andThen(
      routeOffers?.routeChanged ?? Effect.void,
      Effect.andThen(
        tools?.routeChanged ?? Effect.void,
        machine?.update?.routeChanged ?? Effect.void,
      ),
    ),
    // What a download that gets no answer is offered of the route, and that
    // one waits so (proxyApps.ts).
    routeOffers: (): RouteOffers => routeOffers?.offers() ?? noOffers,
    routeWanted: routeOffers?.wanted ?? Effect.void,
    // Where a tool is downloaded from, which a proxy found is tried with.
    toolSource: (tool: ToolName): string | undefined => tools?.sourceOf(tool),
    // Whether a site answers through a route `use_proxy` would set.
    routeAnswers: (route: Route, origin: string): Effect.Effect<boolean> =>
      Effect.tap((options.hostAnswers ?? hostAnswers)(route, origin), (ok) =>
        ok ? Effect.void : (routeOffers?.noHelp(route) ?? Effect.void),
      ),
    // Whether Host may download what no step waits for: until
    // called, it may not.  The daemon calls it once Tasks exists, and at each
    // change of the queue's want, forbidding it while the queue is paused.
    allowUnasked: (allowed: boolean): Effect.Effect<void> =>
      tools?.allowUnasked(allowed) ?? Effect.void,
    spawner,
    // Run for as long as the core runs, in a fiber of its own: while
    // anything waits on a volume, looks at the mount table every 2 s, and on a
    // change, or a volume that answers again, emits `mountsKey`; and looks
    // for the user's own tools every 5 s.
    watch: Effect.andThen(
      Effect.all([watching, finding], { concurrency: 2, discard: true }),
      Effect.never,
    ),
    // The tools found on this computer (found-tools.ts), the one each
    // `tools.<tool>` setting names left out.
    found: (): ReadonlyArray<FoundTool> => found?.found() ?? [],
    // Those of the tools the user has set no file of their own for, which a
    // task that failed for want of one offers.
    foundUnset: (): ReadonlyArray<FoundTool> =>
      (found?.found() ?? []).filter((f) => own()[f.tool] === undefined),
    // What it has of `tool` for a person to choose from (settings.ts, `toolChoices`).
    toolChoices: (tool: OwnToolName): Effect.Effect<ToolChoices> =>
      Effect.map(tools?.notices ?? Effect.succeed([]), (told) => ({
        listed: (tools?.tools() ?? []).some((r) => r.tool === tool),
        failed: told.some((n) => n.fix?.retryTool === tool),
      })),
    toolStands,
    // The command that installs each tool Arroxy can't set up.
    installs: (): ReadonlyArray<InstallCommand> => found?.installs() ?? [],

    // How many changes Host has seen, which `untilMountsChange` waits past.
    // Read it before looking at a volume, so a change that lands between
    // the look and the wait still ends the wait.
    mountsSeen: (): number => changes,
    // The volumes a read of a record may have been told wrongly of, there or
    // away, since this was last asked (`rootThere`).  Ask once a wait for a change
    // ends (`untilMountsChange`): one a read went without an answer for is one.
    misread: (): ReadonlyArray<string> => {
      const all = [...misread];
      misread.clear();
      return all;
    },

    // Waits until Host has seen more than `since` changes, looking at the mount
    // table every 2 s meanwhile (with `watch` running); at once when it has.
    untilMountsChange: (since: number): Effect.Effect<void> =>
      Effect.suspend(() =>
        changes > since
          ? Effect.void
          : Effect.acquireUseRelease(
              Effect.sync(() => void waiters++),
              () =>
                Effect.callback<void>((resume) => {
                  let over = false;
                  const wake = (): void => {
                    if (over) return;
                    if (changes > since) return resume(Effect.void);
                    void next.promise.then(wake);
                  };
                  wake();
                  return Effect.sync(() => void (over = true));
                }),
              () => Effect.sync(() => void waiters--),
            ),
      ),
    // At start, before any task resumes: reads which What's new was told,
    // kills what a crashed daemon left
    // running, deletes tool versions nothing will run, and fetches the tools
    // list, now and hourly, and Arroxy's update feed, now and daily, while the
    // scope is open, as usage reports go out.  Answers what it killed, with the step each
    // had run for, and what it forgot unkilled and why (`Reap`).
    start: Effect.gen(function* () {
      // Which What's new this database has told, read before any client
      // asks: a database's first start takes the running version.
      yield* toldNow;
      if (tips !== undefined) {
        yield* tips.start;
        yield* Effect.forkScoped(tips.days);
      }
      // Where this computer is, before any report or the notice about them;
      // a core that reports nowhere never needs it, and reading it costs
      // each start a registry query on Windows.
      if (reports !== undefined) yield* consent.load;
      // Each own tool as it is now, which may have changed while Arroxy
      // was off; after the tools' own start, since an own yt-dlp may set
      // up the listed one.
      const lookOwnTools = Effect.gen(function* () {
        const at = yield* now;
        for (const [tool, file] of Object.entries(own()))
          if (file !== undefined) yield* ownTool(tool as OwnToolName, file, at);
      });
      if (machine === undefined || route === undefined) {
        yield* lookOwnTools;
        return { killed: [], forgotten: [] } satisfies Reap;
      }
      const reaped = yield* reapLeftovers(machine.sql, machine.tools?.folder);
      if (tools !== undefined) yield* tools.start;
      // After the tools' start, which puts the stored list in force: it may
      // add the place this computer is in, and no report may go out before
      // the verdict reads it.
      if (reports !== undefined) yield* Effect.forkScoped(reports.start);
      if (routeOffers !== undefined) yield* Effect.forkScoped(routeOffers.watch);
      yield* lookOwnTools;
      // A build that ships no tools still updates: the feed goes out on
      // agents of Host's own, which the tools share when there are some.
      const agents =
        tools?.agents ??
        (yield* Effect.acquireRelease(
          Effect.sync(() => makeAgents(route.to)),
          (a) => a.close,
        ));
      if (machine.update !== undefined)
        yield* Effect.forkScoped(
          machine.update.watch({
            route,
            agents,
            files,
            onChange: machine.onChange ?? Effect.void,
          }),
        );
      return reaped;
    }) as Effect.Effect<Reap, unknown, Scope.Scope>,
  };
};
export type Host = ReturnType<typeof makeHost>;

const noSpawner = Layer.succeed(Spawner, {
  spawn: (c) =>
    Effect.fail({
      _tag: "spawn_error" as const,
      tool: c.tool.tool,
      reason: "no tools in this host",
    }),
});

const failed = (
  folder: string,
  state: "never_seen" | "invalid" | "too_big" | FolderBar = "invalid",
): FolderState => ({
  _tag: "failed",
  path: folder,
  state,
});
const notShared = (folder: string, share: FolderShare | undefined): FolderState => ({
  _tag: "failed",
  path: folder,
  state: "not_shared",
  ...(share === undefined ? {} : { share }),
});

// Whether a mount is the Flatpak's sandbox's own: its root, on which it
// makes the folders above those it shares, such as the home, or one in
// memory, such as its `/tmp`.  Each folder it shares, by its manifest, by a
// permission a person gave or through the system's folder picker, is a
// mount of its own there.
const inSandbox = (m: Mount) => m.point === "/" || m.type === "tmpfs";

// Host's own calls: none when the volume doesn't answer; any other
// failure is a defect.
const quietly = <A>(call: Effect.Effect<A, unknown>): Effect.Effect<Option.Option<A>> =>
  orOffline(Effect.map(call, Option.some), Option.none<A>());

// ---- The mount table, read from the OS's own tools or files

// What an OS tool printed, as UTF-8; it fails when the tool failed or took
// over 5 s.
export const toolOutput = (
  file: string,
  args: ReadonlyArray<string>,
): Effect.Effect<string, unknown> => Effect.map(run(file, args, {}), (out) => out.toString("utf8"));
const run = (
  file: string,
  args: ReadonlyArray<string>,
  env: { readonly [k: string]: string },
  timeout = 5_000,
): Effect.Effect<Buffer, unknown> =>
  Effect.callback<Buffer, unknown>((resume) => {
    execFile(
      file,
      args,
      {
        encoding: "buffer",
        timeout,
        windowsHide: true,
        ...(Object.keys(env).length === 0 ? {} : { env: { ...process.env, ...env } }),
      },
      (error, out) => resume(error === null ? Effect.succeed(out) : Effect.fail(error)),
    );
  });

const system32 = (exe: string) =>
  path.win32.join(process.env["SystemRoot"] ?? "C:\\Windows", "System32", exe);

// This machine's mount table, as the OS tells it; fails when the OS
// doesn't answer.
export const readMounts = (
  platform: NodeJS.Platform,
): Effect.Effect<ReadonlyArray<Mount>, unknown> => {
  // Windows: its volumes' letters and folders, then its mapped drives,
  // none when `net use` can't tell: a mapped drive still resolves to its
  // UNC share.
  if (platform === "win32")
    return Effect.flatMap(
      Effect.all([
        run(system32("mountvol.exe"), [], {}),
        Effect.orElseSucceed(run(system32("net.exe"), ["use"], {}), () => Buffer.alloc(0)),
      ]),
      ([vols, mapped]) => windowsMounts(vols, mapped, wholeMounts),
    );
  if (platform === "linux")
    return Effect.flatMap(plainFiles.read("/proc/self/mountinfo"), (b) =>
      b === undefined
        ? Effect.fail(new Error("no /proc/self/mountinfo"))
        : Effect.succeed(parseMountInfo(b.toString("utf8"))),
    );
  // macOS and the BSDs: `mount` with no arguments lists what is mounted,
  // without waiting on a network mount.
  return Effect.map(toolOutput("/sbin/mount", []), parseMountOutput);
};

// A cheap look at what is mounted, so Host reads the whole mount table only
// when it may have changed, not on every look: `stamp` moves whenever it
// may have, and is undefined while the look can't tell; `onChange` hears
// of each change the OS tells of.  What a look can't see, such as Windows'
// folder mounts and mapped drives or a macOS mount outside /Volumes, the
// minute's full read still finds.
export interface MountLook {
  readonly stamp: Effect.Effect<string | undefined>;
  readonly onChange?: (heard: () => void) => void;
}

// This machine's look, given the mount table last read: macOS counts the
// OS's events on /Volumes; Windows asks which drive letters' roots answer,
// past the mapped drives the table lists, which would try to reconnect a
// lost share.  Linux and the BSDs have none: Linux's table is a file read,
// and the BSDs have no folder every drive mounts in.
export const mountLookOf = (
  platform: NodeJS.Platform,
  last: () => ReadonlyArray<Mount>,
): MountLook | undefined => {
  if (platform === "darwin") return folderLook("/Volumes");
  if (platform !== "win32") return undefined;
  return lettersLook(() => {
    const mapped = new Set<string>();
    for (const m of last())
      if (networkTypes.has(m.type) && /^[a-z]:\\$/i.test(m.point))
        mapped.add(m.point[0]!.toUpperCase());
    return mapped;
  });
};

// How long after an event in /Volumes the look can't tell: macOS makes a
// drive's folder before it mounts the drive there, and a share's before it
// signs in to it.
const SETTLE_MS = 10_000;

// Counts the OS's events on `folder`, where each drive gets a folder as it
// mounts and loses it as it goes, and can't tell for `SETTLE_MS` after
// each, so every look then reads.  Watches from its first look on; a watch
// that can't start or fails can't tell from then on.
export const folderLook = (folder: string, watch: WatchDir = watchDir): MountLook => {
  let events = 0;
  let broken = false;
  let watching = false;
  let settling: (() => void) | undefined;
  const heard: Array<() => void> = [];
  const moved = () => {
    events++;
    settling?.();
    settling = pathOps.timer(SETTLE_MS, () => void (settling = undefined));
    for (const f of heard) f();
  };
  const start = () => {
    if (watching || broken) return;
    try {
      const w = watch(folder, moved, () => {
        broken = true;
        w.close();
      });
      watching = true;
    } catch {
      broken = true;
    }
  };
  return {
    stamp: Effect.sync(() => {
      start();
      return broken || settling !== undefined ? undefined : String(events);
    }),
    onChange: (f) => void heard.push(f),
  };
};

// Where Host watches folders: macOS alone.  On Linux an error in Node's
// watch of a tree can end the process; on Windows its watch holds the
// folder open, which stops the user renaming a folder above it and
// likely ejecting its drive.
const watchPlatforms: ReadonlySet<NodeJS.Platform> = new Set(["darwin"]);

// A folder watch: the folders it watches, and its end.
export interface FolderWatch {
  readonly watched: ReadonlyArray<string>;
  readonly close: () => void;
}

// Watches `folders` and every folder under them until closed, telling
// `changed` the paths that changed (`folderWatch`), on the platforms Host
// watches on.  It leaves to Library's other checks a folder on a share,
// whose changes made from another machine never reach a watch, and one
// whose guarded look (`files`) gives no answer, as on a drive that stopped
// answering, since opening a watch isn't guarded: a drive that stops
// right after its look can still hold it up.  A mount table it can't read
// watches nothing.
export const watchFolders = (
  platform: NodeJS.Platform,
  folders: ReadonlyArray<string>,
  mounts: Effect.Effect<ReadonlyArray<Mount>, unknown>,
  files: Pick<Files, "access">,
  changed: (paths: ReadonlyArray<string>) => void,
  tree: WatchTree = watchTree,
): Effect.Effect<FolderWatch> =>
  Effect.gen(function* () {
    const none: FolderWatch = { watched: [], close: () => {} };
    if (!watchPlatforms.has(platform)) return none;
    const table = yield* Effect.option(mounts);
    if (Option.isNone(table)) return none;
    const there: Array<string> = [];
    for (const f of folders)
      if (
        !networkTypes.has(mountAt(f, table.value, platform).type) &&
        (yield* Effect.orElseSucceed(files.access(f), () => false))
      )
        there.push(f);
    return folderWatch(platform, there, changed, tree);
  });

// How long a watch gathers changed paths before it tells them, so a file
// written in many steps is told once.
export const GATHER_MS = 1_000;

// Watches each of `folders` and the folders under it until closed, and
// tells `changed` the paths that changed, gathered for `GATHER_MS`.  A
// watch that fails tells its whole folder and reports nothing more, until
// the folders are watched again; an event that names no file, as the OS's
// sign that it dropped events, tells the whole folder too.  A folder whose watch can't start
// isn't among those it watches.
export const folderWatch = (
  platform: NodeJS.Platform,
  folders: ReadonlyArray<string>,
  changed: (paths: ReadonlyArray<string>) => void,
  tree: WatchTree = watchTree,
): FolderWatch => {
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const gathered = new Set<string>();
  let cancel: (() => void) | undefined;
  let closed = false;
  const heard = (p: string) => {
    if (closed) return;
    gathered.add(p);
    cancel ??= pathOps.timer(GATHER_MS, () => {
      cancel = undefined;
      const paths = [...gathered];
      gathered.clear();
      if (!closed) changed(paths);
    });
  };
  const open: Array<{ close(): void }> = [];
  const watched: Array<string> = [];
  for (const folder of folders) {
    let failed = false;
    let w: { close(): void } | undefined;
    // macOS names the watched folder itself, deleted or renamed, by its
    // own name, as if it held a folder of that name.
    const self = path.basename(folder);
    try {
      w = tree(
        folder,
        (name) => {
          if (!failed) heard(name === null || name === self ? folder : join(folder, name));
        },
        () => {
          if (failed) return;
          failed = true;
          heard(folder);
          w?.close();
        },
      );
    } catch {
      continue;
    }
    if (failed) w.close();
    open.push(w);
    watched.push(folder);
  }
  return {
    watched,
    // Tells what it gathered first, so a watch made again loses nothing.
    close: () => {
      if (closed) return;
      closed = true;
      cancel?.();
      if (gathered.size > 0) changed([...gathered]);
      for (const w of open) w.close();
    },
  };
};

// The drive letters whose roots answer, A: to Z:, past those `skip` names:
// a mapped drive that lost its share would try to reconnect.  A letter
// whose look gives no answer for a while counts as there, and isn't looked
// at again until that look answers, so a stuck drive never takes another
// of libuv's threads.
export const lettersLook = (
  skip: () => ReadonlySet<string>,
  there: (root: string) => Promise<boolean> = (root) =>
    Effect.runPromise(
      Effect.orElseSucceed(
        Effect.map(plainFiles.stat(root), (s) => s !== undefined),
        () => false,
      ),
    ),
): MountLook => {
  const stuck = new Set<string>();
  const one = (letter: string) =>
    new Promise<boolean>((resolve) => {
      if (stuck.has(letter)) return resolve(true);
      const cancel = pathOps.timer(NO_ANSWER_MS, () => {
        stuck.add(letter);
        resolve(true);
      });
      const done = (there: boolean) => {
        stuck.delete(letter);
        cancel();
        resolve(there);
      };
      pathOps.call(() => there(`${letter}:\\`)).then(done, () => done(false));
    });
  return {
    stamp: Effect.promise(async () => {
      const skipped = skip();
      const letters = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].filter((l) => !skipped.has(l));
      const answers = await Promise.all(letters.map(one));
      return letters.filter((_, i) => answers[i]).join("");
    }),
  };
};

// macOS's and the BSDs' `mount` output: `<source> on <point> (<type>, <options>)`.
// The point isn't escaped, so it may hold spaces and parentheses.
export const parseMountOutput = (text: string): ReadonlyArray<Mount> =>
  text.split("\n").flatMap((line) => {
    const m = /^(.+?) on (.+) \(([^()]*)\)$/.exec(line.trimEnd());
    if (m === null) return [];
    return [{ source: m[1]!, point: m[2]!, type: m[3]!.split(",")[0]!.trim() }];
  });

// Linux's `/proc/self/mountinfo`: `<id> <parent> <dev> <root> <point>
// <options> [optional fields] - <type> <source> <super options>`, with
// spaces, tabs, newlines and backslashes octal-escaped.  `root` is the
// folder of the filesystem mounted there: a bind mount or a btrfs
// subvolume shares its filesystem's ID with the rest of it.
export const parseMountInfo = (text: string): ReadonlyArray<Mount> =>
  text.split("\n").flatMap((line) => {
    const f = line.trim().split(" ");
    const dash = f.indexOf("-");
    if (dash < 6 || f[dash + 2] === undefined) return [];
    const unescape = (s: string) =>
      s.replace(/\\([0-7]{3})/g, (_, o: string) => String.fromCharCode(Number.parseInt(o, 8)));
    return [
      {
        point: unescape(f[4]!),
        type: f[dash + 1]!,
        source: unescape(f[dash + 2]!),
        root: unescape(f[3]!),
        instance: f[0]!,
        ...(f[dash + 3]?.split(",").includes("flush") === true ? { flush: true as const } : {}),
      },
    ];
  });

// Windows' mount table from what `mountvol` and `net use` printed, which
// is in the console's OEM code page, such as 437: a letter the page lacks
// is already lost there, as `_` in a folder `mountvol` names and `?` in a
// share `net use` names (checked on Windows 11 at code page 437,
// 2026-12-09), and Node can't decode a letter it has.  So a table with a
// byte past ASCII, a share holding `?` (which no Windows name may), or
// any folder mount point, whose name may have lost a letter as `_`, is read
// again whole (`whole`), once per distinct output, since a mount table
// rarely changes.  The whole read names the volumes' mount points and the
// SMB drives; a drive `net use` maps that it doesn't name, such as a
// WebDAV one, keeps the tools' reading.  When that read fails, the tools'
// reading stands for 10 minutes, so a machine that refuses PowerShell isn't
// asked each minute, and one whose first read at login ran out of time
// gets its table whole soon after.
export const windowsMounts = (
  vols: Buffer,
  mapped: Buffer,
  whole: Effect.Effect<ReadonlyArray<Mount>, unknown>,
): Effect.Effect<ReadonlyArray<Mount>> => {
  const read = [
    ...parseMountvol(vols.toString("latin1")),
    ...parseNetUse(mapped.toString("latin1")),
  ];
  const plain =
    vols.every((b) => b < 0x80) &&
    mapped.every((b) => b < 0x80) &&
    read.every((m) => (m.type === "smb" ? !m.source.includes("?") : /^[A-Z]:\\$/.test(m.point)));
  if (plain) return Effect.succeed(read);
  const key = `${vols.toString("latin1")}\0${mapped.toString("latin1")}`;
  return Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    const known = wholeRead.get(key);
    if (known !== undefined && (known.until === undefined || at < known.until)) return known.table;
    const got = yield* Effect.orElseSucceed(whole, () => undefined);
    const table =
      got === undefined
        ? read
        : [
            ...got,
            ...read.filter((m) => m.type === "smb" && !got.some((g) => g.point === m.point)),
          ];
    if (wholeRead.size >= 16) wholeRead.clear();
    wholeRead.set(key, got === undefined ? { table, until: at + 10 * 60_000 } : { table });
    return table;
  });
};
const wholeRead = new Map<
  string,
  { readonly table: ReadonlyArray<Mount>; readonly until?: number }
>();

// Windows' mount table asked of WMI through PowerShell, which keeps every
// letter: each volume's mount points (`Win32_MountPoint`) and each mapped
// drive, an unavailable one included (`MSFT_SmbMapping`), a line each,
// printed as base64 of UTF-16, never in the console's code page; any error
// fails the whole read, so a half of it never stands for the table.  It takes
// about a third of a second, two on a busy machine, and has 15 for one busier
// still; it runs only where `windowsMounts` needs it.  Ruled out: `mountvol`
// and `net use` in a console set to UTF-8, where `net use` still loses the
// letters.
export const wholeMounts: Effect.Effect<ReadonlyArray<Mount>, unknown> = Effect.flatMap(
  run(
    osProgram("powershell"),
    [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `${dotNetOnly}$ErrorActionPreference = 'Stop'; $r = ''; ` +
        "foreach ($m in ([wmisearcher]'SELECT * FROM Win32_MountPoint').Get()) " +
        '{ $r += "local`t" + $m[\'Directory\'] + "`t" + $m[\'Volume\'] + "`n" }; ' +
        "foreach ($m in [System.Management.ManagementObjectSearcher]::new(" +
        "'root\\Microsoft\\Windows\\SMB', 'SELECT * FROM MSFT_SmbMapping').Get()) " +
        '{ $r += "smb`t" + $m[\'LocalPath\'] + "`t" + $m[\'RemotePath\'] + "`n" }; ' +
        "[Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($r))",
    ],
    {},
    15_000,
  ),
  (out) =>
    Effect.try(() => {
      const table = parseWholeMounts(
        Buffer.from(out.toString("latin1").trim(), "base64").toString("utf16le"),
      );
      // Windows has its own drive at least, so a table with none wasn't read.
      if (!table.some((m) => m.type === "local")) throw new Error("no volume in the mount table");
      return table;
    }),
);

// `wholeMounts`' lines as the table's entries, each point as the tools'
// parsers write it: a drive's root in capitals with its backslash, a
// folder without one.  WMI names a folder and a volume by a reference,
// `Win32_Directory.Name="C:\\Data"`, its backslashes doubled.  A connection
// with no letter maps none and is left out, and so is a folder on a volume
// with no letter (`\\?\Volume{…}\dir`), which `parseMountvol` leaves out too
// and no user's path starts with.
export const parseWholeMounts = (text: string): ReadonlyArray<Mount> =>
  text.split("\n").flatMap((line) => {
    const [type, a = "", b = ""] = line.split("\t");
    if (type !== "local" && type !== "smb") return [];
    const named = (ref: string) =>
      type === "smb" ? ref : (/="(.*)"$/.exec(ref)?.[1] ?? "").replace(/\\(.)/g, "$1");
    const point = named(a).replace(/\\+$/, "");
    const source = named(b);
    if (point === "" || source === "" || point.startsWith("\\\\?\\")) return [];
    return [{ point: /^[a-z]:$/i.test(point) ? `${point.toUpperCase()}\\` : point, type, source }];
  });

// Windows' `mountvol` with no arguments: each volume's name
// (`\\?\Volume{…}\`) on a line of its own, then each folder it is mounted
// at, a drive letter's root or a folder on another volume, indented below
// it.  Read by its shape alone, as its words are in the OS's language.
export const parseMountvol = (text: string): ReadonlyArray<Mount> => {
  let volume: string | undefined;
  return text.split(/\r?\n/).flatMap((line) => {
    const l = line.trim();
    if (/^\\\\\?\\Volume\{[^}]+\}\\$/i.test(l)) {
      volume = l;
      return [];
    }
    if (volume === undefined || !/^[a-z]:\\/i.test(l)) return [];
    const point = /^[a-z]:\\$/i.test(l) ? l.toUpperCase() : l.replace(/\\+$/, "");
    return [{ point, type: "local", source: volume }];
  });
};

// Windows' `net use`: a row per mapped drive, `<status> <letter>: <remote>
// <network>`, the remote ending two or more spaces before the network or
// at the line's end, as a long one wraps the network over, whatever the status
// (an unavailable drive stays mapped).  Read by its shape alone, as its
// words are in the OS's language.  A connection with no letter maps none.
export const parseNetUse = (text: string): ReadonlyArray<Mount> =>
  text.split(/\r?\n/).flatMap((line) => {
    const m = /(?:^|\s)([a-z]:)\s+(\\\\[^\\\s]+\\.+?)(?:\s{2,}|$)/i.exec(line.trimEnd());
    return m === null ? [] : [{ point: `${m[1]!.toUpperCase()}\\`, type: "smb", source: m[2]! }];
  });

// The drive whose Recycle Bin a file on Windows goes to, or none where it can
// have none: only a volume mounted at a drive letter, not a network one, has
// one.
const binDrive = (
  file: string,
  mounts: ReadonlyArray<Mount>,
): { readonly root: string; readonly volume: string | undefined } | undefined => {
  const m = mountAt(file, mounts, "win32");
  if (!/^[a-z]:\\$/i.test(m.point) || networkTypes.has(m.type)) return undefined;
  return { root: m.point, volume: /\{[0-9a-f-]+\}/i.exec(m.source)?.[0] };
};
// Why no Recycle Bin on Windows is given a file by its path, if none is: some
// versions' shell call deletes one longer than `MAX_PATH` for good and answers
// success (Windows 11 26300's takes it), and in a path with a name that ends
// in a dot or a space every one's drops that end, so it takes the file of the
// name without it.
const pathWont = (file: string): "long_path" | "odd_name" | undefined =>
  file.length > pathLimit("win32")
    ? "long_path"
    : /[. ](?:\\|$)/.test(file)
      ? "odd_name"
      : undefined;
const networkTypes = new Set([
  "smb", // a Windows mapped drive (`parseNetUse`)
  "smbfs",
  "cifs",
  "smb3",
  "afpfs",
  "nfs",
  "nfs4",
  "webdav",
  "davfs",
  "fuse.sshfs",
  "sshfs",
]);
// Share names on SMB and AFP servers ignore case.
const caseless = new Set(["smb", "smbfs", "cifs", "smb3", "afpfs"]);

const decode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

// A network mount's server and share from its source: `//user@server/share`
// (SMB, AFP), `scheme://server/path` (WebDAV), `server:/path` (NFS, SSHFS).
export const shareOf = (
  source: string,
  type: string,
): { readonly server: string; readonly path: string } | undefined => {
  const s = source.replace(/^[a-z][a-z0-9+.-]*:\/\//i, "//");
  let host: string;
  let rest: string;
  if (s.startsWith("//")) {
    const slash = s.indexOf("/", 2);
    host = slash < 0 ? s.slice(2) : s.slice(2, slash);
    rest = slash < 0 ? "" : s.slice(slash);
  } else {
    const m = /^([^:/]+):(.*)$/.exec(s);
    if (m === null) return undefined;
    host = m[1]!;
    rest = m[2]!;
  }
  const server = decode(host.replace(/^.*@/, "")).toLowerCase().replace(/\.$/, "");
  if (server === "") return undefined;
  const share = `/${decode(rest).replace(/^\/+|\/+$/g, "")}`;
  return { server, path: caseless.has(type) ? share.toLowerCase() : share };
};

// A network mount's share as Host matches it, `<server><path>`.  Windows
// writes a share's path with backslashes.
const shareKeyOf = (m: Mount): string | undefined => {
  if (!networkTypes.has(m.type)) return undefined;
  const s = shareOf(m.source.startsWith("\\\\") ? m.source.replace(/\\/g, "/") : m.source, m.type);
  return s === undefined ? undefined : `${s.server}${s.path}`;
};

// A local mount's filesystem ID as the OS keeps it, or undefined
// where Host can't read one: macOS's VolumeUUID, Linux's UUID with the
// folder of it mounted there unless that is its root, Windows' volume serial,
// read through Host's guarded `files`; in the Flatpak, what a picked folder is
// known by (documents.ts).
const readFsId = (
  m: Mount,
  platform: NodeJS.Platform,
  files: Files,
): Effect.Effect<string | undefined> => {
  if (platform === "darwin")
    return Effect.map(
      Effect.orElseSucceed(toolOutput("/usr/sbin/diskutil", ["info", "-plist", m.point]), () => ""),
      (out) => /<key>VolumeUUID<\/key>\s*<string>([^<]+)<\/string>/.exec(out)?.[1],
    );
  if (isDocument(m)) return pickedId(m, files);
  if (platform === "linux") return linuxFsId(m);
  if (platform === "win32")
    return Effect.map(
      quietly(
        files.stat(m.point).pipe(
          Effect.catchIf(
            (e) => !isOffline(e),
            () => Effect.succeed(undefined),
          ),
        ),
      ),
      (s) =>
        Option.isSome(s) && (s.value?.dev ?? 0) !== 0 ? s.value!.dev.toString(16) : undefined,
    );
  return Effect.succeed(undefined);
};

// A Linux mount's UUID, from udev's links to each filesystem's device, which
// a container or a drive just plugged in may not have yet.
const linuxFsId = (m: Mount): Effect.Effect<string | undefined> =>
  Effect.gen(function* () {
    const dir = "/dev/disk/by-uuid";
    const device = yield* plainFiles.realpath(m.source);
    for (const uuid of yield* plainFiles.readdir(dir)) {
      const link = path.join(dir, uuid);
      if ((yield* Effect.orElseSucceed(plainFiles.realpath(link), () => link)) === device)
        return m.root === undefined || m.root === "/" ? uuid : `${uuid}:${m.root}`;
    }
    return undefined;
  }).pipe(Effect.orElseSucceed(() => undefined)); // no device, or no links

// `abs` with the links of its nearest folder that exists resolved; itself
// when they can't be or give no answer for a while, so a share that stopped
// answering never hangs this look.  Makes nothing.
const realNow = (abs: string): Effect.Effect<string> =>
  Effect.promise(
    () =>
      new Promise<string>((resolve) => {
        const cancel = pathOps.timer(NO_ANSWER_MS, () => resolve(abs));
        const done = (p: string) => {
          cancel();
          resolve(p);
        };
        pathOps.call(async () => (await resolvePath(abs)).real).then(done, () => done(abs));
      }),
  );

// Whether `folder` is on a network share: under a mount of a network type,
// which on Windows a UNC path is, as a mapped drive's resolves to, judged by
// where it really is (`realNow`).
export const onShare = (
  folder: string,
  mounts: Effect.Effect<ReadonlyArray<Mount>, unknown> = readMounts(process.platform),
) =>
  Effect.gen(function* () {
    const real = yield* realNow(path.resolve(folder));
    const table = yield* Effect.orElseSucceed(mounts, () => []);
    return networkTypes.has(mountAt(real, table, process.platform).type);
  });

// The deepest point a volume was seen mounted at that holds `real`, a
// path with its links resolved, closer to it than `here`, the mount it is
// on now: nothing is mounted there now.  Undefined when there is none.
export const vacated = (
  real: string,
  here: Mount,
  points: Iterable<string>,
  platform: string,
): string | undefined => {
  let point: string | undefined;
  for (const p of points)
    if (
      p.length > here.point.length &&
      isUnder(real, p, platform) &&
      (point === undefined || p.length > point.length)
    )
      point = p;
  return point;
};
// The point `follow` looks a drive up by, which it may have left for another:
// `vacated`'s, or on Windows the drive letter itself while the table
// doesn't list it, as a drive's letter that is gone.
export const followedFrom = (
  real: string,
  here: Mount,
  listed: boolean,
  points: Iterable<string>,
  platform: string,
): string | undefined => {
  const all = [...points];
  return (
    vacated(real, here, all, platform) ??
    (platform === "win32" && !listed
      ? all.find((p) => p.toLowerCase() === here.point.toLowerCase())
      : undefined)
  );
};

const isUnder = (p: string, dir: string, platform: string): boolean => {
  if (platform === "win32") {
    const a = p.toLowerCase().replace(/\//g, "\\");
    const d = dir.toLowerCase().replace(/[\\/]+$/, "");
    return a === d || a.startsWith(`${d}\\`);
  }
  return dir === "/" || p === dir || p.startsWith(`${dir}/`);
};

// The mount an absolute path, its links resolved, is on: the table's entry
// whose point holds it most closely, the later of two at one point, which
// is mounted over the earlier.  An automounter's entry only mounts the
// share it names when a path is opened, so it is never the mount: until
// the share is mounted over it, the path is on the mount below.  A path
// no entry holds is on the root, or on Windows on its UNC share or drive
// letter, as an entry with no source.
export const mountAt = (p: string, mounts: ReadonlyArray<Mount>, platform: string): Mount => {
  let best: Mount | undefined;
  for (const m of mounts)
    if (
      m.type !== "autofs" &&
      isUnder(p, m.point, platform) &&
      (best === undefined || m.point.length >= best.point.length)
    )
      best = m;
  if (best !== undefined) return best;
  if (platform !== "win32") return { point: "/", type: "", source: "" };
  const w = p.replace(/^\\\\\?\\UNC\\/i, "\\\\").replace(/^\\\\\?\\/, "");
  const unc = /^[\\/]{2}([^\\/]+)[\\/]+([^\\/]+)/.exec(w);
  if (unc !== null) {
    const point = `\\\\${unc[1]!}\\${unc[2]!}`;
    return { point, type: "smb", source: point };
  }
  const drive = /^([a-z]):/i.exec(w);
  return { point: drive === null ? w : `${drive[1]!.toUpperCase()}:\\`, type: "", source: "" };
};

// The table's entries a path can be on (`mountAt`): no automounter's, and
// of two at one point only the later.
const visibleMounts = (mounts: ReadonlyArray<Mount>): ReadonlyArray<Mount> =>
  mounts.filter(
    (m, i) =>
      m.type !== "autofs" &&
      !mounts.slice(i + 1).some((n) => n.type !== "autofs" && n.point === m.point),
  );

const sameMounts = (a: ReadonlyArray<Mount>, b: ReadonlyArray<Mount>) =>
  a.length === b.length &&
  a.every(
    (m, i) =>
      m.point === b[i]!.point &&
      m.type === b[i]!.type &&
      m.source === b[i]!.source &&
      m.root === b[i]!.root &&
      m.instance === b[i]!.instance &&
      m.flush === b[i]!.flush,
  );

// What Host tells of a mounted filesystem: where it is mounted, and
// a network mount's share or a local one's filesystem ID, where it has one.
export interface Seen {
  readonly point: string;
  readonly share?: string;
  readonly id?: string;
  // Only one folder ever opens at this point, as at a document of the Flatpak's
  // portal, so the volume last mounted there is this one, whatever its ID.
  readonly ofPlace?: boolean;
}
// A volume as Host keeps it: what it matches a mounted filesystem by.
export interface VolumeRow extends Volume, Omit<Seen, "point" | "ofPlace"> {
  readonly seenAt: Micros;
}
// The `seenAt` of a volume a file names that Host never saw mounted.
const NEVER_SEEN = 0;

// Which volume each mounted filesystem of one read of the table is:
// a share's by its share, or else the one only named at its point
// (`volumeNamed`), which takes its share; else the one with its filesystem ID last mounted
// at its point, then, where only one folder opens (`ofPlace`), the one last
// mounted there, which takes this ID, then the one with its ID seen most
// lately; else, by its point, the one last mounted there with no share, which, having no ID
// yet, takes this one's.  A volume is taken by at most one local mount of
// the read, so of two disks with one ID (a clone) the one at the volume's
// last point keeps it, and another disk at an old point never takes the
// key of the disk that is gone.  Answers each matched point's key, and the
// ID or share a volume takes.
interface Matched {
  readonly key: string;
  readonly id?: string;
  readonly share?: string;
}
export const matchMounts = (
  seen: ReadonlyArray<Seen>,
  rows: Iterable<VolumeRow>,
): Map<string, Matched> => {
  const all = [...rows].sort((a, b) => b.seenAt - a.seenAt);
  const out = new Map<string, Matched>();
  const taken = new Set<string>();
  const take = (s: Seen, r: VolumeRow | undefined) => {
    if (r === undefined || out.has(s.point)) return;
    if (r.share === undefined) taken.add(r.key);
    out.set(s.point, {
      key: r.key,
      ...(s.id !== undefined && (r.id === undefined || s.ofPlace === true) ? { id: s.id } : {}),
      ...(s.share !== undefined && r.share === undefined ? { share: s.share } : {}),
    });
  };
  const free = (r: VolumeRow) => !taken.has(r.key) && r.share === undefined;
  for (const s of seen)
    if (s.share !== undefined)
      take(
        s,
        all.find((r) => r.share === s.share) ??
          all.find(
            (r) => free(r) && r.seenAt === NEVER_SEEN && r.mount === s.point && r.id === undefined,
          ),
      );
  for (const s of seen)
    if (s.id !== undefined)
      take(
        s,
        all.find((r) => free(r) && r.id === s.id && r.mount === s.point),
      );
  for (const s of seen)
    if (s.ofPlace === true)
      take(
        s,
        all.find((r) => free(r) && r.mount === s.point),
      );
  for (const s of seen)
    if (s.id !== undefined)
      take(
        s,
        all.find((r) => free(r) && r.id === s.id),
      );
  for (const s of seen)
    if (s.share === undefined)
      take(
        s,
        all.find(
          (r) => free(r) && r.mount === s.point && (s.id === undefined || r.id === undefined),
        ),
      );
  return out;
};

// The volumes Host has seen mounted, by key, and every point one was seen
// mounted at, kept in the core's database when it has one.
const volumeStore = (sql?: SqlClient.SqlClient) => {
  // `points`: every point a volume was seen mounted at, and the volume
  // last seen there, which a folder under it follows: a folder
  // chosen while another disk sat there follows the later one.
  type Store = { readonly rows: Map<string, VolumeRow>; readonly points: Map<string, string> };
  let store: Store | undefined;
  const load: Effect.Effect<Store> = Effect.suspend(() => {
    if (store !== undefined || sql === undefined)
      return Effect.succeed((store ??= { rows: new Map(), points: new Map() }));
    return Effect.gen(function* () {
      const rows = yield* sql<{
        key: string;
        fs_id: string | null;
        share: string | null;
        mount: string;
        name_limit: number | null;
        seen_at: number;
      }>`SELECT key, fs_id, share, mount, name_limit, seen_at FROM host_volumes`;
      const points = yield* sql<{
        point: string;
        volume: string;
      }>`SELECT point, volume FROM host_mount_points`;
      return (store ??= {
        rows: new Map(
          rows.map((r) => [
            r.key,
            {
              key: r.key,
              mount: r.mount,
              seenAt: r.seen_at,
              ...(r.fs_id === null ? {} : { id: r.fs_id }),
              ...(r.share === null ? {} : { share: r.share }),
              ...(r.name_limit === null ? {} : { nameLimit: r.name_limit }),
            },
          ]),
        ),
        points: new Map(points.map((p) => [p.point, p.volume])),
      });
    }).pipe(Effect.orDie);
  });
  // Changes wait for `flush`, which writes each volume as it is then, so
  // nothing that holds Host's matching lock ever waits on the database.  A
  // record's read that comes across a volume writes it once the read has
  // answered (`afterRead`), in a write transaction of its own.
  const unsaved = {
    keys: new Set<string>(),
    points: new Map<string, { readonly key: string; readonly at: Micros }>(),
  };
  const put = (s: Store, v: VolumeRow) => {
    s.rows.set(v.key, v);
    unsaved.keys.add(v.key);
    if (s.points.get(v.mount) !== v.key) unsaved.points.set(v.mount, { key: v.key, at: v.seenAt });
    s.points.set(v.mount, v.key);
  };
  // Writes the volumes not yet saved, in the caller's transaction or, with
  // none, one of its own, so what names a volume commits with its row.  It
  // copies them inside that transaction, once it holds the writer, never
  // before: a flush that waited for the writer would otherwise write a row
  // older than one a write committed meanwhile.  A volume leaves `unsaved`
  // only when the transaction commits and no newer put replaced what was
  // written; after a rollback, a rolled-back savepoint or a failed commit it
  // stays, and the next flush writes it, so its key is never minted again
  // for another volume.
  const flushTo = (sql: SqlClient.SqlClient): Effect.Effect<void> =>
    sql
      .withTransaction(
        Effect.gen(function* () {
          const s = yield* load;
          const keys = [...unsaved.keys].map((key) => [key, s.rows.get(key)!] as const);
          const points = [...unsaved.points];
          for (const [, v] of keys) {
            yield* sql`INSERT INTO host_volumes (key, fs_id, share, mount, name_limit, seen_at)
        VALUES (${v.key}, ${v.id ?? null}, ${v.share ?? null}, ${v.mount}, ${v.nameLimit ?? null},
          ${v.seenAt})
        ON CONFLICT (key) DO UPDATE SET fs_id = excluded.fs_id, share = excluded.share,
          mount = excluded.mount,
          name_limit = excluded.name_limit, seen_at = excluded.seen_at`.pipe(Effect.orDie);
          }
          for (const [point, { key, at }] of points)
            yield* sql`INSERT INTO host_mount_points (point, volume, seen_at)
        VALUES (${point}, ${key}, ${at})
        ON CONFLICT (point) DO UPDATE SET volume = excluded.volume, seen_at = excluded.seen_at`.pipe(
              Effect.orDie,
            );
          yield* sql.afterCommit(
            Effect.sync(() => {
              for (const [key, v] of keys) if (s.rows.get(key) === v) unsaved.keys.delete(key);
              for (const [point, entry] of points)
                if (unsaved.points.get(point) === entry) unsaved.points.delete(point);
            }),
          );
        }),
      )
      .pipe(Effect.orDie);
  const flush: Effect.Effect<void> = afterRead(
    sql === undefined
      ? Effect.sync(() => {
          unsaved.keys.clear();
          unsaved.points.clear();
        })
      : // Nothing to write never waits on the database.  A put after
        // this look belongs to a caller whose own flush writes it.
        Effect.suspend(() =>
          unsaved.keys.size === 0 && unsaved.points.size === 0 ? Effect.void : flushTo(sql),
        ),
  );
  return {
    all: Effect.map(load, (s) => s.rows as ReadonlyMap<string, VolumeRow>),
    flush,
    points: Effect.map(load, (s) => s.points as ReadonlyMap<string, string>),
    // The volumes of one read of the table (`matchMounts`), each recorded as
    // mounted where it is now; by point, their keys.
    match: (seen: ReadonlyArray<Seen>, at: Micros): Effect.Effect<Map<string, string>> =>
      Effect.gen(function* () {
        const s = yield* load;
        const found = matchMounts(seen, s.rows.values());
        const keys = new Map<string, string>();
        for (const [point, m] of found) {
          keys.set(point, m.key);
          const v = s.rows.get(m.key)!;
          if (v.mount !== point || (m.id !== undefined && m.id !== v.id) || m.share !== undefined)
            put(s, {
              ...v,
              mount: point,
              seenAt: at,
              ...(m.id === undefined ? {} : { id: m.id }),
              ...(m.share === undefined ? {} : { share: m.share }),
            });
        }
        return keys;
      }),
    // Records a volume Host never saw, under a key of its own.
    create: (seen: Seen, at: Micros): Effect.Effect<VolumeRow> =>
      Effect.gen(function* () {
        const s = yield* load;
        let n = 1;
        for (const k of s.rows.keys()) n = Math.max(n, Number(k.slice(2)) + 1);
        const v: VolumeRow = {
          key: `v_${n}`,
          mount: seen.point,
          seenAt: at,
          ...(seen.id === undefined ? {} : { id: seen.id }),
          ...(seen.share === undefined ? {} : { share: seen.share }),
        };
        put(s, v);
        return v;
      }),
    // A volume's name limit becomes at most `bytes`.
    lower: (key: string, bytes: number): Effect.Effect<void> =>
      Effect.gen(function* () {
        const s = yield* load;
        const known = s.rows.get(key);
        if (known === undefined || (known.nameLimit !== undefined && known.nameLimit <= bytes))
          return;
        put(s, { ...known, nameLimit: bytes });
        yield* flush;
      }),
  };
};

// ---- Home folders

// The OS's folders by role under a home folder.  On Linux, the XDG user
// folders file's text (`user-dirs.dirs`), when there is one, names them; a
// role it leaves out, or sets to the home folder itself (turned off), takes
// the usual folder.  On Windows, the text `reg query` prints for the user's
// shell folders key (`windowsFoldersKey`) names the known folders a user
// moved (a OneDrive backup, a folder's Location tab); `env` expands the
// variables they hold, and a role it doesn't resolve takes the usual folder.
export const homesOf = (
  platform: string,
  home: string,
  userDirs?: string,
  env: { readonly [name: string]: string | undefined } = {},
): Homes => {
  const join = platform === "win32" ? path.win32.join : path.posix.join;
  const usual: Homes = {
    downloads: join(home, "Downloads"),
    music: join(home, "Music"),
    videos: join(home, platform === "darwin" ? "Movies" : "Videos"),
    pictures: join(home, "Pictures"),
    documents: join(home, "Documents"),
    desktop: join(home, "Desktop"),
  };
  if (userDirs === undefined) return usual;
  if (platform === "win32") return windowsFolders(home, userDirs, env, usual);
  if (platform !== "linux") return usual;
  const set = new Map<string, string>();
  for (const line of userDirs.split("\n")) {
    const m = /^\s*(XDG_[A-Z]+_DIR)\s*=\s*"((?:[^"\\]|\\.)*)"\s*$/.exec(line);
    if (m === null) continue;
    const value = m[2]!.replace(/\\(.)/g, "$1");
    const p = path.posix.normalize(
      value === "$HOME" || value.startsWith("$HOME/") ? home + value.slice(5) : value,
    );
    if (path.posix.isAbsolute(p) && p.replace(/\/$/, "") !== home) set.set(m[1]!, p);
  }
  const xdg = (role: keyof Homes, name: string) => set.get(`XDG_${name}_DIR`) ?? usual[role];
  return {
    downloads: xdg("downloads", "DOWNLOAD"),
    music: xdg("music", "MUSIC"),
    videos: xdg("videos", "VIDEOS"),
    pictures: xdg("pictures", "PICTURES"),
    documents: xdg("documents", "DOCUMENTS"),
    desktop: xdg("desktop", "DESKTOP"),
  };
};

/** Where Windows keeps each user's shell folders (`readRegistryText`). */
export const windowsFoldersKey =
  "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";

// The values of that key by role: Windows names Downloads by its known
// folder's id.
const windowsNames: { readonly [K in keyof Homes]: string } = {
  downloads: "{374DE290-123F-4565-9164-39C4925E467B}",
  music: "My Music",
  videos: "My Video",
  pictures: "My Pictures",
  documents: "Personal",
  desktop: "Desktop",
};

const windowsFolders = (
  home: string,
  text: string,
  env: { readonly [name: string]: string | undefined },
  usual: Homes,
): Homes => {
  const vars = new Map<string, string>();
  for (const [k, v] of Object.entries(env)) if (v !== undefined) vars.set(k.toLowerCase(), v);
  vars.set("userprofile", home);
  const found = (name: string): string | undefined => {
    const m = new RegExp(
      `^\\s*${name.replace(/[{}]/g, "\\$&")}\\s+REG_(?:EXPAND_)?SZ\\s+(.*?)\\s*$`,
      "mi",
    ).exec(text);
    if (m === null) return undefined;
    let unresolved = false;
    const value = m[1]!.replace(/%([^%]+)%/g, (_, v: string) => {
      const x = vars.get(v.toLowerCase());
      if (x === undefined) unresolved = true;
      return x ?? "";
    });
    // Text in a code page this decode can't read has U+FFFD in it: no folder.
    if (unresolved || value.includes("\uFFFD")) return undefined;
    const p = path.win32.normalize(value);
    return /^[A-Za-z]:[\\/]/.test(p) || /^\\\\[^\\]/.test(p) ? p : undefined;
  };
  const role = (r: keyof Homes) => found(windowsNames[r]) ?? usual[r];
  return {
    downloads: role("downloads"),
    music: role("music"),
    videos: role("videos"),
    pictures: role("pictures"),
    documents: role("documents"),
    desktop: role("desktop"),
  };
};

/** `readRegistry` (`@arroxy/os/registry`) as an effect. */
export const readRegistryText = (key: string): Effect.Effect<string | undefined> =>
  Effect.promise(() => readRegistry(key));

const readUserDirs = (platform: string): Effect.Effect<string | undefined> => {
  if (platform === "win32") return readRegistryText(windowsFoldersKey);
  if (platform !== "linux") return Effect.succeed(undefined);
  // The XDG spec ignores a relative one.
  const xdg = process.env["XDG_CONFIG_HOME"];
  const config =
    xdg !== undefined && path.isAbsolute(xdg) ? xdg : path.join(os.homedir(), ".config");
  return plainFiles.read(path.join(config, "user-dirs.dirs")).pipe(
    Effect.map((b) => b?.toString("utf8")),
    Effect.orElseSucceed(() => undefined),
  );
};

// The usual folders in the Flatpak whose `/.flatpak-info` reads `info`: a
// place its sandbox can't write, which a library type or a profile may still
// name, is the Downloads folder.  So is one on none of the computer's
// `mounts`, its links resolved by `real`: Flatpak passes over a folder its
// permissions name that isn't there, or that the person has turned off
// (`xdg-user-dirs`).  With `mounts` unread, the permissions alone tell.
export const placesIn = (
  homes: Homes,
  info: string,
  mounts: ReadonlyArray<Mount> | undefined,
  real: (folder: string) => string = (folder) => folder,
): Homes => {
  const writable = writableXdgPlaces(info);
  const shared = (folder: string) =>
    mounts === undefined || !inSandbox(mountAt(real(folder), mounts, "linux"));
  return Object.fromEntries(
    placeNames.map((p) => [p, writable.has(p) && shared(homes[p]) ? homes[p] : homes.downloads]),
  ) as unknown as Homes;
};
// The usual folders a client may offer as places: all six, but in the
// Flatpak only Downloads and those `placesIn` left a folder of their own.
export const placesOffered = (homes: Homes, inFlatpak: boolean): ReadonlyArray<Place> =>
  inFlatpak
    ? placeNames.filter((p) => p === "downloads" || homes[p] !== homes.downloads)
    : placeNames;
// The OS's folders by role on this computer, which the shipped folders sit
// in: Host's, and old Arroxy's import's, which reads them before Host is made.
// `inFlatpak`: whether this is Arroxy's Flatpak, as the daemon knows from its
// install, since its environment doesn't say (environment.ts).
export const homes = (platform: string, inFlatpak: boolean): Effect.Effect<Homes> =>
  Effect.gen(function* () {
    const dirs = yield* readUserDirs(platform);
    const here = homesOf(platform, os.homedir(), dirs, process.env);
    const info = inFlatpak ? thisFlatpak(process.env, os.homedir())?.info : undefined;
    if (info === undefined) return here;
    const mounts = yield* Effect.orElseSucceed(readMounts("linux"), () => undefined);
    const real = new Map(
      yield* Effect.forEach(
        Object.values(here),
        (folder) => Effect.map(realNow(folder), (r) => [folder, r] as const),
        { concurrency: "unbounded" },
      ),
    );
    return placesIn(here, info, mounts, (folder) => real.get(folder) ?? folder);
  });

// Whether `file` can run as the user's own `tool`, which a write of
// its setting checks first: the reason it can't, or none.
const ownToolProblem =
  (on: Pick<Files, "stat" | "realpath">): OwnToolCheck =>
  (tool, file) =>
    Effect.map(orOffline(lookOwn(on, tool, file), { _tag: "bad", why: "missing" } as const), (r) =>
      r._tag === "bad" ? r.why : undefined,
    );
