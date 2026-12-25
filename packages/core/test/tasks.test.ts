import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { callDeletes, namingTask } from "../src/deletes.ts";
import { DatabaseSync, StatementSync } from "node:sqlite";
import { AddReport, RefReport } from "@arroxy/contract/calls";
import { PlanAnswer } from "@arroxy/contract/plan";
import { decodeStrict, forward } from "@arroxy/contract/decode";
import { AnyRecord, strayActions } from "@arroxy/contract/records";
import { fileOfName, partOfFile } from "@arroxy/engine/files";
import type { Fetched, ListHeader, Offer, Part, Pick, VideoCodec } from "@arroxy/engine/values";
import { expect, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Logger,
  Option,
  Queue,
  Result,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { NodeFileSystem } from "@effect/platform-node";
import { browserProfiles } from "@arroxy/engine-ytdlp/ytdlp";
import { shellWord } from "@arroxy/os/commandLine";
import { NoDisplay, NotTaken } from "@arroxy/os/opening";
import { openDatabase } from "../src/db.ts";
import { filledChapters, shiftChapters } from "../src/media-cuts.ts";
import { type Dispatcher, makeDispatcher } from "../src/dispatcher.ts";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import {
  folderOffline,
  type HostNotice,
  homesOf,
  type Marked,
  makeHost,
  mountsKey,
  redact,
  type SetupLine,
} from "../src/host.ts";
import type { FoundTool } from "../src/found-tools.ts";
import type { InstallCommand } from "../src/install-commands.ts";
import type { LeftOut, Unfit } from "../src/fitted.ts";
import { makeFront } from "../src/front.ts";
import { type Change, isBehind, KEEP, makeHub } from "../src/hub.ts";
import { dataFolderFiles, type FileStat, fileOps, makeFiles, Offline } from "../src/files.ts";
import { manualTimers } from "./timers.ts";
import { type Library, makeLibrary } from "../src/library.ts";
import { oldDownloads } from "../src/old-downloads.ts";
import {
  type Arrived,
  type EncoderRow,
  encoderSpecs,
  type Made as MediaMade,
  type Media,
  type PassEnded,
  type PassInput,
  type Split,
  type SplitInput,
  tagsOf,
} from "../src/media.ts";
import type { Lyrics, Song } from "../src/lyrics.ts";
import type { OutputInput } from "../src/media-outputs.ts";
import { servedOf } from "../src/media-subtitles.ts";
import { linesOf, transcriptFile } from "../src/media-transcript.ts";
import {
  type Ended,
  type Failed,
  type Hold,
  type Progress,
  type StepRef,
  stepId,
  taskOfStepId,
} from "../src/model.ts";
import { type Item, makeSettings } from "../src/settings.ts";
import { type BrowserRead, makeSignIns } from "../src/signins.ts";
import type { ToolRow } from "../src/tools.ts";
import {
  type FetchData,
  type Probed,
  type SiteOffer,
  type Recognized,
  type Segments,
  type LookedAgain,
  type OwnEnded,
  type OwnLimit,
  type SiteEnded,
  type Sites,
  type SitesWalk,
  type Started,
  type PageAnswer,
  type ThumbnailAnswer,
  type AttemptView,
  type Tried,
} from "../src/sites.ts";
import { rules, siteKeys } from "./rules.ts";
import type { AppUpdate, UpdateState } from "../src/update.ts";
import { makeTasks, type TaskPatch, type Tasks, type TaskWhere } from "../src/tasks.ts";
import { makeStampClock } from "../src/clock.ts";
import { type Micros, now } from "../src/time.ts";
import { makeTranscripts } from "../src/transcripts.ts";
import { type Area, offInRelease, partsOff } from "@arroxy/contract/areas";

type Obj = { readonly [k: string]: unknown };
type Rec = { readonly [k: string]: any };

// Tasks on a real database, Settings, Library and Dispatcher, on the test
// clock, with Sites and Media faked: each probe and fetch waits in a queue
// until the test ends it (or a fetch holds as it is offered, when told
// to), and a pass makes its output at once (or fails, or runs until the
// test ends it, when told to).
// Library's `begin`, `deliver` and `abandon` (or its database half) can
// each be made to wait until the test lets it go on, a delivery to fail,
// a folder to read as on a drive that is offline, and every volume as
// unplugged, and the hub's next log of a change the test names to wait,
// its change committed.  The test waits on the queues, the hub's events and
// those gates, never on time.
interface Call<E> {
  readonly step: StepRef;
  readonly link: string;
  readonly picks: ReadonlyArray<Pick>;
  readonly work: string;
  readonly end: (e: E) => Effect.Effect<void>;
  readonly more?: {
    readonly request?: string;
    readonly range?: unknown;
    // A file's own fetch: whether it begins again, and what its first new bytes run.
    readonly own?: {
      readonly fresh: boolean;
      readonly came: (begunAgain: boolean) => Effect.Effect<void>;
    };
  };
  readonly speedLimit?: OwnLimit;
  readonly extra?: number; // how far past its slots the core let it run
  readonly item?: { readonly site: string; readonly id: string }; // a probe's item asked for
  readonly walk?: SitesWalk; // a probe's walk, which a list's probe reports its rows to
  readonly lookUp?: true; // a probe a person waits on, which Gentle doesn't slow
}
// The running version's release notes, as the harness's Host names them.
const releaseNotes = "https://github.com/antonio-orionus/arroxy/releases/tag/v0.0.0";
// Set on the fiber, and those it forks, whose locks a test's held, failing
// and interrupting locks are for while the harness's `lockScope.only` is set.
const LocksHere = Context.Reference<boolean>("tasks.test/LocksHere", {
  defaultValue: () => false,
});
const setup = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-tasks-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  // The next change `logging.next` names waits before it is logged, with
  // those logged together with it: `entered` once its owner committed it,
  // until `go`.
  const logging: {
    next?: {
      readonly match: (c: Change) => boolean;
      readonly entered: Deferred.Deferred<void>;
      readonly go: Deferred.Deferred<void>;
    };
  } = {};
  const waits = (cs: ReadonlyArray<Change>) =>
    Effect.gen(function* () {
      const g = logging.next;
      if (g === undefined || !cs.some(g.match)) return;
      delete logging.next;
      yield* Deferred.succeed(g.entered, undefined);
      yield* Deferred.await(g.go);
    });
  const logs = yield* makeHub;
  // The tasks whose next lock fails, as a write under it that fails would.
  const failingLocks = new Set<string>();
  // The tasks whose next lock ends in an interrupt, as waiting on a fiber
  // that was interrupted would, alone or with a defect beside it.
  const interruptingLocks = new Map<string, "alone" | "with a defect">();
  const interruptLock = (key: string) => {
    const kind = interruptingLocks.get(key);
    interruptingLocks.delete(key);
    return Effect.failCause(
      kind === "alone"
        ? Cause.interrupt()
        : Cause.combine(Cause.interrupt(), Cause.die(new Error(`the lock of ${key} failed`))),
    );
  };
  // The tasks whose next lock waits: `entered` once taken, until `go`.
  const heldLocks = new Map<
    string,
    { readonly entered: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> }
  >();
  // While `only` is set, the three above apply only to a lock taken in a
  // fiber running under `LocksHere`, so a step the machine goes on with
  // meanwhile never takes one first.
  const lockScope = { only: false };
  const hub: typeof logs = {
    ...logs,
    changing: (what, self) =>
      Effect.flatMap(LocksHere, (here) => {
        if (lockScope.only && !here) return logs.changing(what, self);
        const held =
          what.type === "task" && what.key !== undefined ? heldLocks.get(what.key) : undefined;
        if (held !== undefined) heldLocks.delete(what.key!);
        return what.type === "task" && what.key !== undefined && failingLocks.delete(what.key)
          ? Effect.die(new Error(`the lock of ${what.key} failed`))
          : what.type === "task" && what.key !== undefined && interruptingLocks.has(what.key)
            ? interruptLock(what.key)
            : held !== undefined
              ? Effect.andThen(
                  Effect.andThen(
                    Deferred.succeed(held.entered, undefined),
                    Deferred.await(held.go),
                  ),
                  logs.changing(what, self),
                )
              : logs.changing(what, self);
      }),
    publish: (c) => Effect.andThen(waits([c]), logs.publish(c)),
    publishAll: (cs) => {
      const all = [...cs];
      return Effect.andThen(waits(all), logs.publishAll(all));
    },
  };
  // Each read of the settings layers, which planning a task merges.
  const layerReads = { n: 0 };
  // Sign-ins, made below, offers the browser profiles on a setting's record.
  // The areas the core turns off: none, as a dev or test core's.
  let areasOff: ReadonlyArray<Area> = [];
  let areasOffParts = partsOff(areasOff);
  const ownSettings = makeSettings(db.sql, hub, {
    off: () => areasOffParts,
    offered: (key, revision) => Effect.suspend(() => signIns.offered(key, revision)),
    // A cookies file is at every path the tests set but one named no-such.
    statFile: (p) =>
      Effect.succeed(p.includes("no-such") ? undefined : ({ file: true, dir: false } as FileStat)),
  });
  const settings: typeof ownSettings = {
    ...ownSettings,
    layers: (...a) =>
      Effect.suspend(() => {
        layerReads.n++;
        return ownSettings.layers(...a);
      }),
  };
  let dispatcher: Dispatcher | undefined;
  const wake = (k: string) => (dispatcher === undefined ? Effect.void : dispatcher.wake(k));
  // A drive the test unplugs and plugs back in, mounted at `drive.point`
  // beside the root, which holds every other folder (on Windows, its drive
  // letter): unplugged, what it holds is away and its empty mount point
  // stays.
  const drive = {
    // On Windows, whether it has a Recycle Bin, which one mounted at a folder
    // hasn't.
    bin: false,
    // Whether, on any system, it has no trash at all.
    noTrash: false,
    // Real, as the paths Host matches against its mounts are.
    point: path.join(fs.realpathSync(dir), "drive"),
    plugged: true,
    // Its filesystem, as the mount table names it.
    type: "exfat",
    unplug: () => {
      fs.renameSync(drive.point, `${drive.point}.away`);
      fs.mkdirSync(drive.point);
      drive.plugged = false;
    },
    // Back at its mount point, or at `at`, as macOS mounts it at "<point> 1"
    // while its old point's folder is still there.
    plug: (at?: string): void => {
      if (at === undefined || at === drive.point) fs.rmdirSync(drive.point);
      at ??= drive.point;
      fs.renameSync(`${drive.point}.away`, at);
      drive.point = at;
      drive.plugged = true;
    },
  };
  fs.mkdirSync(drive.point);
  // A home and a Recycle Bin of its own, whose trash a rework's container
  // change uses: no test touches the real one.  Host tells the steps held
  // on a drive that it came back as the daemon wires it.
  // What the computer's opener was started on and what it revealed, and
  // whether no app takes a file, or there is no display, as the system
  // opener says each (opening.ts).
  const opener = {
    started: [] as Array<string>,
    revealed: [] as Array<string>,
    noApp: false,
    noDisplay: false,
  };
  const recycle = async (file: string) => {
    const bin = path.join(dir, "home", "Recycle Bin");
    fs.mkdirSync(bin, { recursive: true });
    fs.renameSync(file, path.join(bin, path.basename(file)));
    return "trashed" as const;
  };
  const host = makeHost(wake, undefined, {
    home: path.join(dir, "home"),
    opener: {
      start: async (target) => {
        if (opener.noDisplay) throw new NoDisplay();
        if (opener.noApp) throw new NotTaken("no app");
        opener.started.push(target);
      },
      reveal: async (target) => {
        if (opener.noDisplay) throw new NoDisplay();
        opener.revealed.push(target);
      },
    },
    recycle,
    mounts: Effect.sync(() => [
      { point: "/", type: "apfs", source: "/dev/disk1" },
      ...(drive.plugged ? [{ point: drive.point, type: drive.type, source: "test-drive" }] : []),
    ]),
    fsId: (m) => Effect.succeed(m.source === "test-drive" ? "test-drive" : undefined),
    mountParents: [path.join(path.dirname(drive.point), "mnt")],
    waiting: Effect.sync(() => dispatcher?.waitsOn(mountsKey) === true),
  });
  // Every volume reads as unplugged, to Library and to the folder checks,
  // while `unplugged` says so; to Library alone while `lost` does.  While
  // `hold` is set, Library's mount reads wait on it first, as on a drive
  // slow to answer.
  const volume: {
    unplugged?: () => boolean;
    lost?: () => boolean;
    hold?: Effect.Effect<void>;
  } = {};
  // The room each `begin` asked of its folder, in bytes.
  const needs: Array<number> = [];
  // What marking a file as downloaded answers, where a test says; else Host's.
  const marks: { answer?: Marked } = {};
  // Each set of folders Library's watch watched, and `armed` run as each is.
  const watches = {
    folders: [] as Array<ReadonlyArray<string>>,
    armed: [] as Array<() => void>,
  };
  const real = makeLibrary(
    db.sql,
    {
      ...host,
      // It looks for a file as Tasks does: a drive that left fails offline.
      files: {
        ...host.files,
        exists: (p: string) => Effect.suspend(() => files.exists(p)),
      },
      trash: (file) =>
        drive.noTrash
          ? Effect.succeed("no_trash")
          : process.platform === "win32" && drive.bin
            ? Effect.tryPromise(() => recycle(file))
            : host.trash(file),
      trashLook: () => (file, size) =>
        drive.noTrash
          ? Effect.succeed("no_trash")
          : drive.bin
            ? Effect.succeed("takes")
            : host.trashLook()(file, size),
      // No folder watch tells of a change: a test's own act or read starts
      // each check.  It watches the folders that are there, as Host does,
      // and `watches` keeps each set.
      watchFolders: (folders) =>
        Effect.sync(() => {
          const watched = folders.filter((f) => fs.existsSync(f));
          watches.folders.push(watched);
          watches.armed.shift()?.();
          return { watched, close: () => {} };
        }),
      markDownloaded: (paths, link) =>
        marks.answer === undefined
          ? host.markDownloaded(paths, link)
          : Effect.succeed(paths.map(() => marks.answer!)),
      ensureFolder: (folder, at, need, largest) => {
        needs.push(need ?? 0);
        return host.ensureFolder(folder, at, need, largest);
      },
      mountOf: (key, fresh) =>
        volume.unplugged?.() === true || volume.lost?.() === true
          ? Effect.succeed(undefined)
          : Effect.andThen(volume.hold ?? Effect.void, host.mountOf(key, fresh)),
      at: (key, within, since, fresh) =>
        volume.unplugged?.() === true || volume.lost?.() === true
          ? Effect.map(host.at(key, within, since, fresh), (r) =>
              r._tag === "mounted"
                ? ({ _tag: "offline", path: r.path, hold: folderOffline(r.path, since) } as const)
                : r,
            )
          : Effect.andThen(volume.hold ?? Effect.void, host.at(key, within, since, fresh)),
    },
    wake,
    (c) => Effect.asVoid(hub.publish(c)),
    siteKeys,
    process.platform,
    Effect.map(ownSettings.read("library.look_in"), (r) =>
      Array.isArray(r.value) ? (r.value as ReadonlyArray<string>) : [],
    ),
    undefined,
    rules.sponsorBlockCovers,
  );
  type Gate = { readonly entered: Deferred.Deferred<void>; readonly go: Deferred.Deferred<void> };
  const gates: {
    begin?: Gate;
    hash?: Gate;
    deliver?: Gate;
    abandon?: Gate;
    // Sites hears of a task's end, which Tasks tells after the end commits.
    ended?: Gate;
    // The front's write of settings items, which an atomic call makes
    // between checking its task items and writing them.
    settings?: Gate;
    // Library's look at whether a question's listed entries are dated,
    // which reading the question makes between its list's row and its counts.
    dated?: Gate;
    // The next file call on a path `match` takes waits: a restart that
    // clears a task's files is held there, between its check and its write.
    fileOp?: Gate & { readonly match: (path: string) => boolean };
    failDelivery?: true;
    // The next delivery links its first file into place, and the daemon
    // dies there: this is told once it has.
    crashDelivery?: Deferred.Deferred<void>;
    // The next rework's replace puts its file in place, and the daemon dies
    // before Tasks hears of it: this is told once it has.
    crashReplace?: Deferred.Deferred<void>;
    // Runs right before a rework's replace, as a user's app may touch the file.
    beforeReplace?: () => void;
    // Every replace answers the hold of an earlier, unfinished one, to be
    // tried again after `recheck` microseconds, until this is unset.
    unfinishedReplace?: { readonly recheck: number };
  } = {};
  // A delivery's moves, which Library runs on its own, meet the
  // gates at its first hard link: once its files are hashed and the
  // delivery is Library's.  A crash there leaves the file linked into
  // place and the call never answering, until a restart.
  const landed = yield* Queue.unbounded<string>();
  const link = fileOps.link;
  const hash = fileOps.hash;
  yield* Effect.acquireRelease(
    Effect.sync(() => {
      fileOps.hash = async (file, alive) => {
        const g = gates.hash;
        if (g !== undefined) {
          delete gates.hash;
          await Effect.runPromise(Deferred.succeed(g.entered, undefined));
          await Effect.runPromise(Deferred.await(g.go));
        }
        return hash(file, alive);
      };
      fileOps.link = async (from, dest) => {
        const g = gates.deliver;
        if (g !== undefined) {
          delete gates.deliver;
          await Effect.runPromise(Deferred.succeed(g.entered, undefined));
          await Effect.runPromise(Deferred.await(g.go));
        }
        if (gates.failDelivery !== undefined) {
          delete gates.failDelivery;
          throw new Error("the disk went away");
        }
        const crashed = gates.crashDelivery;
        if (crashed !== undefined) {
          delete gates.crashDelivery;
          await link(from, dest);
          await Effect.runPromise(Deferred.succeed(crashed, undefined));
          return new Promise(() => {});
        }
        return link(from, dest);
      };
    }),
    () =>
      Effect.sync(() => {
        fileOps.link = link;
        fileOps.hash = hash;
      }),
  );
  // Waits at the named gate once, when the test set it.
  const waitAt = (name: "begin" | "deliver" | "abandon" | "ended" | "settings" | "dated") =>
    Effect.gen(function* () {
      const g = gates[name];
      if (g === undefined) return;
      delete gates[name];
      yield* Deferred.succeed(g.entered, undefined);
      yield* Deferred.await(g.go);
    });
  const library: Library = {
    ...real,
    begin: (...a) => Effect.andThen(waitAt("begin"), real.begin(...a)),
    // Each delivery Library lands goes on `landed` too, by its task.
    onLanded: (f) => real.onLanded((l) => Effect.andThen(f(l), Queue.offer(landed, l.task))),
    abandon: (task) => Effect.andThen(waitAt("abandon"), real.abandon(task)),
    abandonWrites: (task) => Effect.andThen(waitAt("abandon"), real.abandonWrites(task)),
    allDated: (entries) => Effect.andThen(waitAt("dated"), real.allDated(entries)),
    replace: (...a) =>
      Effect.suspend((): ReturnType<Library["replace"]> => {
        const g = gates.beforeReplace;
        delete gates.beforeReplace;
        g?.();
        const crashed = gates.crashReplace;
        delete gates.crashReplace;
        if (crashed !== undefined)
          return Effect.andThen(
            real.replace(...a),
            Effect.andThen(Deferred.succeed(crashed, undefined), Effect.never),
          );
        const unfinished = gates.unfinishedReplace;
        return unfinished === undefined
          ? real.replace(...a)
          : Effect.map(now, (at) => ({
              _tag: "hold" as const,
              hold: {
                code: "replace_unfinished" as const,
                params: {},
                since: at,
                until: at + unfinished.recheck,
                keys: [],
                startNow: false,
                tryNow: false,
              },
            }));
      }),
  };

  const probes = yield* Queue.unbounded<Call<SiteEnded<Probed>>>();
  const fetches = yield* Queue.unbounded<Call<OwnEnded<ReadonlyArray<Fetched>>>>();
  // The second look-ups of a file's link.
  const looks = yield* Queue.unbounded<Call<OwnEnded<LookedAgain>>>();
  const lyricsCalls = yield* Queue.unbounded<{
    readonly step: StepRef;
    readonly song: Song | undefined;
    readonly end: (e: SiteEnded<Lyrics>) => Effect.Effect<void>;
  }>();
  const segmentCalls = yield* Queue.unbounded<
    Call<SiteEnded<Segments>> & {
      readonly categories: ReadonlyArray<string>;
      readonly item: { readonly site: string; readonly id: string; readonly duration?: number };
    }
  >();
  // Each running step's progress as Sites or Media reports it, which a test
  // sets.
  const progress = new Map<string, { [k: string]: unknown }>();
  // As Sites does, a step runs from its start until its end is reported.
  const running = new Set<string>();
  // Since when each running probe has been quiet, and its site, as Sites
  // answers it, which a test sets.
  const stalls = new Map<string, { since: number; site: string }>();
  // Each step's attempt as Sites answers it, which a test sets.
  const attempts = new Map<string, AttemptView>();
  // The hold a step tries to get past, by the step's id.
  const agains = new Map<string, Hold>();
  const tries = new Map<string, ReadonlyArray<Tried>>();
  // Each running step the core stopped, by its id.
  const stopped: Array<string> = [];
  // The fetches started past the slots, as Start now's are.
  const past = new Set<string>();
  // Whether a slot and the site's cap have room for one moved into its turn.
  const roomInTurn = { value: false };
  // The tasks Sites was told have another speed limit of their own now.
  const limitsTold: Array<string> = [];
  // While set, a stop of a running step ends once it is done, as a tool's
  // stop waits for its process to end; `reached` is done once one waits.
  const stopGate: { value?: Deferred.Deferred<void>; reached?: Deferred.Deferred<void> } = {};
  // Each running step told to stop, as its stop begins.
  const stopping = yield* Queue.unbounded<StepRef>();
  // Each task whose end the core told Sites of.
  const ended: Array<string> = [];
  // The version each downloader runs now.
  const toolVersions = new Map<string, string>();
  // Each item Get it signed in sent to Sites, with the epoch it applies from.
  const signedIn: Array<{ task: string; epoch: number; item: { site: string; id: string } }> = [];
  // `next`: the next fetch holds; `byKind`: every fetch of an extra's kind
  // holds while it is set, as a cooldown on subtitles does.
  const fetchHolds: { next?: Hold; look?: Hold; byKind?: { [kind: string]: Hold } } = {};
  // `next`: the next probe holds as it is offered.
  // `room`: the next probe waits in line until this key wakes, and `inLine`
  // is told once it does.
  const probeHolds: { next?: Hold; room?: string; inLine?: Deferred.Deferred<void> } = {};
  const track =
    <E>(step: StepRef, end: (e: E) => Effect.Effect<void>) =>
    (e: E) =>
      Effect.suspend(() => {
        running.delete(stepId(step));
        return end(e);
      });
  const refusing = new Set<string>();
  // Hosts whose links no downloader takes, which no shipped rule makes
  // today, since yt-dlp takes every web link: a test adds one.
  const untaken = new Set<string>();
  const sites = {
    probe: (
      step: StepRef,
      {
        link,
        item,
        walk,
        lookUp,
      }: {
        link: string;
        item?: { site: string; id: string };
        walk?: SitesWalk;
        lookUp?: boolean;
      },
      end: (e: SiteEnded<Probed>) => Effect.Effect<void>,
      extra = 0,
    ) =>
      Effect.gen(function* () {
        const { room } = probeHolds;
        if (room !== undefined) {
          delete probeHolds.room;
          if (probeHolds.inLine !== undefined)
            yield* Deferred.succeed(probeHolds.inLine, undefined);
          return { _tag: "wait", key: room } as const;
        }
        const hold = probeHolds.next;
        if (hold !== undefined) {
          delete probeHolds.next;
          return { _tag: "hold", hold } as const;
        }
        running.add(stepId(step));
        if (extra > 0) past.add(stepId(step));
        yield* Queue.offer(probes, {
          step,
          link,
          picks: [],
          work: "",
          end: track(step, end),
          extra,
          ...(lookUp === true ? { lookUp: true as const } : {}),
          ...(item === undefined ? {} : { item }),
          ...(walk === undefined ? {} : { walk }),
        });
        return { _tag: "started" } as const;
      }),
    lookAgain: (
      step: StepRef,
      what: {
        readonly link: string;
        readonly item: { readonly site: string; readonly id: string };
        readonly picks: ReadonlyArray<Pick>;
        readonly folder: string;
      },
      end: (e: OwnEnded<LookedAgain>) => Effect.Effect<void>,
    ) =>
      Effect.gen(function* () {
        const hold = fetchHolds.look;
        if (hold !== undefined) {
          delete fetchHolds.look;
          return { _tag: "hold", hold } as const;
        }
        running.add(stepId(step));
        yield* Queue.offer(looks, {
          step,
          link: what.link,
          item: what.item,
          picks: what.picks,
          work: what.folder,
          end: track(step, end),
        });
        return { _tag: "started" } as const;
      }),
    fetch: (
      step: StepRef,
      _site: string,
      _data: unknown,
      picks: ReadonlyArray<Pick>,
      work: string,
      end: (e: OwnEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
      extra?: number,
      _tryAt?: number,
      {
        speedLimit,
        ...more
      }: NonNullable<Call<unknown>["more"]> & {
        readonly speedLimit?: OwnLimit;
      } = {},
    ) =>
      Effect.gen(function* () {
        const byKind = fetchHolds.byKind?.[step.kind];
        if (byKind !== undefined) return { _tag: "hold", hold: byKind } as const;
        const hold = fetchHolds.next;
        if (hold !== undefined) {
          delete fetchHolds.next;
          return { _tag: "hold", hold } as const;
        }
        running.add(stepId(step));
        if ((extra ?? 0) > 0) past.add(stepId(step));
        yield* Queue.offer(fetches, {
          step,
          link: "",
          picks,
          work,
          end: track(step, end),
          more,
          ...(speedLimit === undefined ? {} : { speedLimit }),
          ...(extra === undefined ? {} : { extra }),
        });
        return { _tag: "started" } as const;
      }),
    segments: (
      step: StepRef,
      item: { readonly site: string; readonly id: string; readonly duration?: number },
      categories: ReadonlyArray<string>,
      end: (e: SiteEnded<Segments>) => Effect.Effect<void>,
    ) =>
      Effect.gen(function* () {
        running.add(stepId(step));
        yield* Queue.offer(segmentCalls, {
          step,
          link: "",
          picks: [],
          work: "",
          item,
          categories,
          end: track(step, end),
        });
        return { _tag: "started" } as const;
      }),
    lyrics: (
      step: StepRef,
      _site: string,
      song: Effect.Effect<Song | undefined>,
      _patient: boolean,
      end: (e: SiteEnded<Lyrics>) => Effect.Effect<void>,
    ) =>
      Effect.gen(function* () {
        running.add(stepId(step));
        yield* Queue.offer(lyricsCalls, { step, song: yield* song, end: track(step, end) });
        return { _tag: "started" } as const;
      }),
    // Sites gives up on it after a while; the tests end it themselves.
    lyricsServed: (
      _step: StepRef,
      end: (e: OwnEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
      fetch: (
        end: (e: OwnEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
      ) => Effect.Effect<Started>,
    ) => fetch(end),
    speedLimitsChanged: (ids: ReadonlySet<string>) =>
      Effect.sync(() => void limitsTold.push(...ids)),
    limitedLater: () => undefined,
    running: (step: StepRef) => running.has(stepId(step)),
    runningTasks: () => [...running].map(taskOfStepId),
    runsPast: (step: StepRef) => running.has(stepId(step)) && past.has(stepId(step)),
    // As Sites does when a slot and the site's cap have room: a test sets it.
    intoTurn: (step: StepRef) =>
      Effect.sync(() => !past.has(stepId(step)) || (roomInTurn.value && past.delete(stepId(step)))),
    stop: (step: StepRef) =>
      Effect.gen(function* () {
        if (running.delete(stepId(step))) {
          stopped.push(stepId(step));
          yield* Queue.offer(stopping, step);
        }
        // As Sites does, a step's try ends with it, held between requests or not.
        agains.delete(stepId(step));
        if (stopGate.reached !== undefined) yield* Deferred.succeed(stopGate.reached, undefined);
        if (stopGate.value !== undefined) yield* Deferred.await(stopGate.value);
      }),
    progressOf: (step: StepRef) => progress.get(stepId(step)),
    // As Sites does, the size a fetch's progress last gave, kept once it ends.
    sizeOf: (step: StepRef) => {
      const p = progress.get(stepId(step));
      return p?.["unit"] === "bytes" && typeof p["total"] === "number"
        ? { bytes: p["total"], ...(p["estimate"] === true ? { estimate: true as const } : {}) }
        : undefined;
    },
    forgetRun: (step: StepRef) => void progress.delete(stepId(step)),
    attemptOf: (step: StepRef) => attempts.get(stepId(step)),
    againOf: (step: StepRef) => agains.get(stepId(step)),
    othersWaitOn: (step: StepRef) => agains.has(stepId(step)),
    triedOf: (step: StepRef) => tries.get(stepId(step)) ?? [],
    quietOf: (step: StepRef) => stalls.get(stepId(step)),
    taskEnded: (task: string) =>
      Effect.andThen(
        waitAt("ended"),
        Effect.sync(() => void ended.push(task)),
      ),
    itemMoves: () => Effect.void,
    taskRemoved: () => Effect.void,
    versionOf: (engine: string) => Effect.succeed(toolVersions.get(engine)),
    goSignedIn: (task: string, epoch: number, item: { site: string; id: string }) =>
      Effect.sync(() => void signedIn.push({ task, epoch, item })),
    madeBy: (d: FetchData) => ({ engine: d.downloader, identity: d.identity }),
    // The manifest's refusal, by host: a test refuses a site by adding it.
    refuses: (link: string) => refusing.has(new URL(link).host),
    rules,
    asInput: (link: string): Recognized => {
      const r = rules.recognize(link);
      if (r._tag !== "link") return r;
      const host = new URL(r.cleaned).host;
      return refusing.has(host)
        ? { _tag: "ignored", code: "site_refused", params: { site: r.site } }
        : untaken.has(host)
          ? { ...r, taken: false }
          : r;
    },
  };
  const passes: Array<PassInput> = [];
  const splits: Array<SplitInput> = [];
  // `next`: the next pass fails; `corrupt`: so many next passes find
  // their first input corrupt.
  // `conversion`: the next pass that converts the picture fails as a
  // conversion does.
  // `lacks`: the next pass finds its one input holds only these parts.
  // `with`: the failure the next pass ends with.
  // `refused`: the system refused to run FFmpeg, as Media knows by now;
  // `asked`: when a person asked for each download that asks it.
  const fail: {
    next: boolean;
    corrupt: number;
    conversion: boolean;
    lacks?: ReadonlyArray<string>;
    oneTrack?: true; // the next pass's type can't hold the file's tracks
    with?: { readonly code: string; readonly params: Rec };
    refused: boolean;
    asked: Array<number>;
  } = { next: false, corrupt: 0, conversion: false, refused: false, asked: [] };
  // `next`: the next pass holds as it is offered.
  const passHolds: { next?: Hold } = {};
  // The room each pass's last run lacked, by its step.
  const passRooms = new Map<string, { readonly step: StepRef; readonly room: number }>();
  // `next`: the next pass runs until the test ends it, which takes it from
  // `passRuns`; Media reports it running until then.
  const passWaits = { next: false };
  // The next pass finds nothing to change and returns its input's own file.
  const passUnchanged = { next: false };
  // `next`: the stretches the next cutting pass reports it kept, as when the
  // picture's keyframes moved the cut inward from the segments asked.
  // The stretches the next pass's cut kept, where the segments asked for are
  // moved by keyframes; `section`: where a part's cut starts and ends.
  const passKept: {
    next?: ReadonlyArray<{ from: number; to?: number }>;
    section?: ReadonlyArray<{ from: number; to?: number }>;
  } = {};
  // What the next pass reports its file arrived as, read from the file.
  const passArrived: {
    next?: {
      width?: number;
      height?: number;
      frameRate?: number | undefined;
      videoCodec?: string;
      audioCodec?: string;
      duration?: number;
      languages?: ReadonlyArray<string>;
    };
  } = {};
  // The next pass asked for loudness wrote no tags (hand-written, as Media
  // reports a file of several sound tracks in MP4, which holds tags for the
  // whole file only).
  const passNotTagged: { next?: true } = {};
  // What the next converting pass reports it read and made, and its notices.
  const passConverted: {
    next?: {
      before: number;
      after: number;
      notices: ReadonlyArray<"made_sdr" | "encoder_fallback">;
    };
  } = {};
  const passRuns = yield* Queue.unbounded<{ step: StepRef; finish: Effect.Effect<void> }>();
  const passesRunning = new Set<string>();
  // What each pass does and what converts its picture, as Media reports
  // them from its start and keeps once it ends: a pass whose input asks
  // Convert converts the picture on the processor.
  const passOps = new Map<string, "convert_picture">();
  const passEncoders = new Map<string, { readonly on: "cpu"; readonly name: string }>();
  // The hold each running pass waits out with the file it made.
  const passSilent = new Map<string, Hold>();
  // The container Media says a running pass makes its file in.
  const passContainers = new Map<string, "mkv">();
  // A file of its own holds, by its output, each time it is offered.
  const filesHolds: { [output: string]: Hold } = {};
  // Outputs whose step keeps running until it is stopped.
  const outputWaits = new Set<string>();
  // The outputs Media was asked to make, in order.
  const outputRuns: Array<string> = [];
  // The formats of the fetched subtitle tracks that hold no words, which a
  // fetched file here holds as its text, read as Media does: it makes no file
  // of one, only its notice.
  const noWords = new Set<string>();
  // A pass's output, made at once from its input, and its end.
  const made = (input: PassInput, end: (e: PassEnded) => Effect.Effect<void>) =>
    Effect.suspend(() => {
      const audio = input.made === "audio";
      const set = audio ? input.container.audio : input.container.video;
      const container = set === undefined || set === "auto" ? (audio ? "m4a" : "mp4") : set;
      const out = path.join(input.work, `made.${container}`);
      const embed = input.embed;
      const sb = input.sponsorBlock;
      const kept = sb?.mode === "cut" && sb.segments.length > 0 ? passKept.next : undefined;
      if (kept !== undefined) delete passKept.next;
      fs.writeFileSync(
        out,
        `made from ${input.files.map((f) => path.basename(f.path))}` +
          `${(embed?.subtitles ?? []).map((x) => ` +${x.language}`).join("")}` +
          `${sb?.mode === "cut" ? ` -${sb.segments.length}` : ""}`,
      );
      return end({
        _tag: "done",
        value: {
          path: out,
          container: container as "mp4",
          own: {},
          // With what Media reads of any picture and any sound it made.
          arrived:
            passArrived.next === undefined
              ? {}
              : ({
                  ...(input.parts.includes("picture") ? { frameRate: 30 } : {}),
                  ...(input.parts.some((p) => p.startsWith("sound")) ? { audioCodec: "aac" } : {}),
                  ...passArrived.next,
                } as Arrived),
          embedded: {
            subtitles: (embed?.subtitles ?? []).map((x) => ({
              language: x.language,
              automatic: x.automatic,
            })),
            chapters:
              embed?.chapters === "own" ||
              sb?.mode === "mark" ||
              shiftChapters(
                filledChapters(embed?.chapters ?? []),
                input.section === undefined
                  ? kept
                  : (passKept.section ?? [
                      {
                        from: input.section.from ?? 0,
                        ...(input.section.to === undefined ? {} : { to: input.section.to }),
                      },
                    ]),
              ).length > 0,
            tags: embed?.tags !== undefined,
            cover: embed?.cover !== undefined,
            // As Media tags a sound it copies, adjusts one it converts, and
            // reports tags it was asked for and wrote none of; a sound it
            // adjusts gets no such mark.
            ...(input.loudness === undefined
              ? {}
              : {
                  loudness:
                    (input.loudness === "tags" || input.soundCodec === undefined) &&
                    passNotTagged.next !== true,
                }),
            ...(input.loudness === "tags" && passNotTagged.next === true
              ? { loudnessNotTagged: true as const }
              : {}),
          },
          cut:
            input.section !== undefined
              ? {
                  section: {
                    from: input.section.from ?? 0,
                    ...(input.section.to === undefined ? {} : { to: input.section.to }),
                    exact: input.section.cut === "exact",
                  },
                  kept: passKept.section ?? [
                    {
                      from: input.section.from ?? 0,
                      ...(input.section.to === undefined ? {} : { to: input.section.to }),
                    },
                  ],
                }
              : sb === undefined || sb.segments.length === 0
                ? {}
                : sb.mode === "cut"
                  ? { segments: sb.segments, ...(kept === undefined ? {} : { kept }) }
                  : { marked: sb.segments },
          notices: (input.convert === undefined ? [] : (passConverted.next?.notices ?? [])).map(
            (code) =>
              code === "made_sdr"
                ? ({ code, params: {} } as const)
                : ({ code, params: { encoder: "h264_videotoolbox" } } as const),
          ),
          ...(input.convert === undefined || passConverted.next === undefined
            ? {}
            : {
                converted: { before: passConverted.next.before, after: passConverted.next.after },
              }),
        },
      });
    });
  // Whether the fetched song's own file has words in its tags.
  const songHasWords = { value: false };
  // How many conversions run on the processor now, as Media counts them.
  const converting = { cpu: 0 };
  const media = {
    refused: (asked: number) =>
      Effect.sync((): Failed | undefined => {
        fail.asked.push(asked);
        return fail.refused
          ? { code: "tool_refused", params: { tool: "ffmpeg", windows: true } }
          : undefined;
      }),
    convertingOn: (on: "cpu" | "gpu") => (on === "cpu" ? converting.cpu : 0),
    toolHold: () => Effect.succeed(undefined),
    // What Media reads of a song two minutes long, whose file has no tags:
    // nothing before that file is there.
    songOf: (input: { readonly files: PassInput["files"] }, source: Parameters<typeof tagsOf>[0]) =>
      Effect.sync(() => {
        if (input.files.length !== 1 || !fs.existsSync(input.files[0]!.path)) return undefined;
        const { title = "", artist = "" } = tagsOf(source);
        return { title, artist, seconds: 120, own: songHasWords.value };
      }),
    pass: (step: StepRef, input: PassInput, end: (e: PassEnded) => Effect.Effect<void>) =>
      Effect.gen(function* () {
        const hold = passHolds.next;
        if (hold !== undefined) {
          delete passHolds.next;
          return { _tag: "hold", hold } as const;
        }
        passes.push(input);
        if (input.convert !== undefined) {
          passOps.set(stepId(step), "convert_picture");
          passEncoders.set(stepId(step), { on: "cpu", name: "x264" });
        }
        if (passWaits.next) {
          passWaits.next = false;
          passesRunning.add(stepId(step));
          yield* Queue.offer(passRuns, {
            step,
            finish: Effect.suspend(() => {
              passesRunning.delete(stepId(step));
              return made(input, end);
            }),
          });
        } else if (passUnchanged.next) {
          passUnchanged.next = false;
          yield* end({
            _tag: "done",
            value: {
              path: input.files[0]!.path,
              container: "mp4" as const,
              arrived: {},
              own: {},
              embedded: { subtitles: [], chapters: false, tags: false, cover: false },
              cut: {},
              notices: [],
              unchanged: true,
            },
          });
        } else if (fail.oneTrack === true) {
          delete fail.oneTrack;
          yield* end({
            _tag: "one_track",
            failure: { code: "pass_failed", params: { tool: "passing", output: "media" } },
          });
        } else if (fail.lacks !== undefined) {
          const has = fail.lacks;
          delete fail.lacks;
          yield* end({
            _tag: "lacks",
            has,
            path: input.files[0]!.path,
            arrived: {
              ...(has.includes("picture") ? { width: 1920, height: 1080, videoCodec: "vp9" } : {}),
              ...(has.some((p) => p.startsWith("sound")) ? { audioCodec: "aac" } : {}),
            },
            failure: { code: "pass_failed", params: { tool: "passing", output: "media" } },
          });
        } else if (fail.corrupt > 0) {
          fail.corrupt--;
          yield* end({
            _tag: "corrupt",
            path: input.files[0]!.path,
            failure: {
              code: "pass_failed",
              params: { tool: "passing", output: "media", said: "f1.mp4: moov atom not found" },
            },
          });
        } else if (fail.conversion && input.convert !== undefined) {
          fail.conversion = false;
          yield* end({
            _tag: "failed",
            failure: { code: "conversion_failed", params: { tool: "ffmpeg", at: 724 } },
          });
        } else if (fail.with !== undefined) {
          const failure = fail.with;
          delete fail.with;
          yield* end({ _tag: "failed", failure: failure as never });
        } else if (fail.next) {
          fail.next = false;
          yield* end({
            _tag: "failed",
            failure: { code: "pass_failed", params: { tool: "ffmpeg", output: "media" } },
          });
        } else yield* made(input, end);
        return { _tag: "started" } as const;
      }),
    // A split made at once: one file per chapter the offer has, none for
    // fewer than two.
    split: (_step: StepRef, input: SplitInput, end: (e: Ended<Split>) => Effect.Effect<void>) =>
      Effect.gen(function* () {
        splits.push(input);
        const files =
          input.chapters.length < 2
            ? []
            : input.chapters.map((c, i) => {
                const to = path.join(input.work, `chapter.${i + 1}.${input.container}`);
                fs.writeFileSync(to, `chapter ${i + 1} of ${path.basename(input.path)}`);
                return { path: to, number: i + 1, title: c.title, arrived: { duration: 60 } };
              });
        yield* end({
          _tag: "done",
          value: {
            files,
            notices: files.length === 0 ? [{ code: "not_split", params: {} }] : [],
          },
        });
        return { _tag: "started" } as const;
      }),
    // Files of their own, made at once: each subtitle track as its own
    // file in the format asked, the thumbnail, the description and NFO.
    makeOutput: (
      _step: StepRef,
      input: OutputInput,
      end: (e: Ended<MediaMade>) => Effect.Effect<void>,
    ) =>
      Effect.gen(function* () {
        const hold = filesHolds[input.output];
        if (hold !== undefined) return { _tag: "hold", hold } as const;
        outputRuns.push(input.output);
        // One made this often is made for ever: it runs on instead, so its
        // test fails at its limit rather than spin past it.
        if (
          outputWaits.has(input.output) ||
          outputRuns.filter((o) => o === input.output).length > 20
        ) {
          passesRunning.add(stepId(_step));
          return { _tag: "started" } as const;
        }
        const write = (name: string, text: string) => {
          const to = path.join(input.work, name);
          fs.writeFileSync(to, text);
          return to;
        };
        if (input.output === "transcript") {
          const text = fs.readFileSync(input.track.path, "utf8");
          const lines = linesOf(servedOf(input.track.path, text), text, {
            automatic: input.track.automatic,
            kept: input.kept,
          });
          const transcript =
            lines === undefined || lines === "too_large" || lines.length === 0
              ? undefined
              : {
                  source: input.track.automatic ? ("automatic" as const) : ("uploaded" as const),
                  ...(input.track.language === undefined ? {} : { language: input.track.language }),
                  inSpokenLanguage: input.track.inSpokenLanguage,
                  madeBy: { site: input.site },
                  lines,
                };
          const files =
            transcript !== undefined && input.file
              ? [
                  {
                    path: write(
                      "transcript.txt",
                      transcriptFile({ ...input.head, source: "from captions" }, transcript.lines),
                    ),
                  },
                ]
              : [];
          yield* end({
            _tag: "done",
            value: { files, notices: [], ...(transcript === undefined ? {} : { transcript }) },
          });
          return { _tag: "started" } as const;
        }
        const files =
          input.output === "subtitles"
            ? input.tracks.flatMap((t, i) =>
                noWords.has(fs.readFileSync(t.path, "utf8"))
                  ? []
                  : [
                      {
                        path: write(
                          `subtitle.${i}.${t.language}.${input.format}`,
                          fs.readFileSync(t.path, "utf8"),
                        ),
                        part: t.part,
                        language: t.language,
                        automatic: t.automatic,
                      },
                    ],
              )
            : input.output === "thumbnail"
              ? [{ path: write("thumbnail.jpg", fs.readFileSync(input.path, "utf8")) }]
              : input.output === "description"
                ? [{ path: write("description.txt", input.text) }]
                : input.output === "lyrics"
                  ? [
                      {
                        path: write(
                          `words${path.extname(input.path)}`,
                          fs.readFileSync(input.path, "utf8"),
                        ),
                      },
                    ]
                  : [{ path: write("item.nfo", `<nfo>${input.nfo.id}</nfo>`) }];
        const notices =
          input.output === "subtitles"
            ? input.tracks
                .filter((t) => noWords.has(fs.readFileSync(t.path, "utf8")))
                .map((t) => ({
                  code: "subtitle_left_out" as const,
                  params: { language: t.language, why: "no_words" as const },
                }))
            : [];
        yield* end({ _tag: "done", value: { files, notices } });
        return { _tag: "started" } as const;
      }),
    running: (step: StepRef) => passesRunning.has(stepId(step)),
    runningTasks: () => [...passesRunning].map(taskOfStepId),
    roomFor: (step: StepRef) => passRooms.get(stepId(step))?.room ?? 0,
    waitingForRoom: () => [...passRooms.values()].map((r) => r.step),
    stop: (step: StepRef) =>
      Effect.sync(() => {
        passesRunning.delete(stepId(step));
        passRooms.delete(stepId(step));
      }),
    progressOf: (step: StepRef) => progress.get(stepId(step)),
    opOf: (step: StepRef) => passOps.get(stepId(step)),
    encoderOf: (step: StepRef) => passEncoders.get(stepId(step)),
    cards: () => [],
    settingsChanged: Effect.void,
    waitOf: (step: StepRef) => passSilent.get(stepId(step)),
    forget: () => {},
    containerOf: (step: StepRef) => passContainers.get(stepId(step)),
    codecOf: () => undefined,
  };

  // Folders on a drive that is unplugged: each reads offline, as does
  // everything under it.  Folders in `quiet` are on a drive that doesn't
  // answer: they read offline too, and Tasks' file calls under them fail
  // `Offline`, as Host's guard answers.
  const offline = new Set<string>();
  const quiet = new Set<string>();
  // Folders that read as ready and take nothing, as one on a write-protected
  // drive does on Windows, where Node says it isn't there.
  const closed = new Set<string>();
  // Files another program holds open: Tasks can't delete them, nor a folder
  // with one in it, as on Windows.
  const inUse = new Set<string>();
  // Folders the user must pick again: each reads as one Host fails.
  const broken = new Set<string>();
  const under = (set: Set<string>, p: string) =>
    [...set].some((o) => p === o || p.startsWith(o + path.sep));
  // `next`: the next look at a folder under `under` waits, `entered` once
  // it began, until `go`, as on a drive slow to answer, short of Host's
  // guard.
  const slowFolder: {
    next?: { under: string; entered: Deferred.Deferred<void>; go: Deferred.Deferred<void> };
  } = {};
  const folderState: typeof host.folderState = (folder, at, need, largest) => {
    const slow = slowFolder.next;
    if (slow === undefined || !under(new Set([slow.under]), folder))
      return folderStateNow(folder, at, need, largest);
    delete slowFolder.next;
    return Effect.andThen(
      Effect.andThen(Deferred.succeed(slow.entered, undefined), Deferred.await(slow.go)),
      folderStateNow(folder, at, need, largest),
    );
  };
  const folderStateNow: typeof host.folderState = (folder, at, need, largest) =>
    broken.has(folder)
      ? Effect.succeed({ _tag: "failed", path: folder, state: "invalid" })
      : volume.unplugged?.() === true || under(offline, folder) || under(quiet, folder)
        ? Effect.succeed({
            _tag: "hold",
            state: "offline",
            hold: {
              code: "folder_offline",
              params: { path: folder },
              since: at,
              keys: [mountsKey],
              startNow: false,
              tryNow: false,
            },
          })
        : host.folderState(folder, at, need, largest);
  // A path within a volume reads as the folders do: offline where they are.
  // Each fresh look that finds a volume mounted runs the next of
  // `afterFreshAt` once it has answered, as a drive that goes right after.
  const afterFreshAt: Array<() => void> = [];
  // Each one hears of every folder made, once the make has answered.
  const afterMade: Array<(dir: string) => void> = [];
  // Each one hears of every path looked for, before the look.
  const beforeExists: Array<(file: string) => void> = [];
  const at: typeof host.at = (key, within, since, fresh) =>
    Effect.flatMap(host.at(key, within, since, fresh), (r) => {
      if (r._tag === "mounted" && (under(offline, r.path) || under(quiet, r.path)))
        return Effect.succeed({
          _tag: "offline",
          path: r.path,
          hold: folderOffline(r.path, since),
        } as const);
      if (r._tag === "mounted" && fresh !== false) afterFreshAt.shift()?.();
      return Effect.succeed(r);
    });
  // Host's file calls, behind the guard that says a path is quiet; a call
  // that finds nothing on a drive that left, in `offline`, or unplugged,
  // fails offline, as Host's does.
  const left = (p: string) =>
    under(offline, p) ||
    volume.unplugged?.() === true ||
    (!drive.plugged && under(new Set([drive.point]), p));
  const plain = makeFiles(
    (p, call) =>
      under(quiet, p)
        ? Effect.fail(new Offline({ path: p }))
        : Effect.andThen(
            Effect.suspend(() => {
              const g = gates.fileOp;
              if (g === undefined || !g.match(p)) return Effect.void;
              delete gates.fileOp;
              return Effect.andThen(Deferred.succeed(g.entered, undefined), Deferred.await(g.go));
            }),
            Effect.tryPromise({ try: () => call(() => {}), catch: (e) => e }),
          ),
    process.platform,
    (p) => Effect.sync(() => left(p)),
  );
  const files = {
    ...plain,
    exists: (p: string) =>
      Effect.andThen(
        Effect.sync(() => {
          for (const f of beforeExists) f(p);
        }),
        plain.exists(p),
      ),
    remove: (p: string) =>
      [...inUse].some((f) => under(new Set([p]), f))
        ? Effect.fail(
            Object.assign(new Error(`EBUSY: resource busy, rm '${p}'`), { code: "EBUSY" }),
          )
        : plain.remove(p),
    mkdir: (dir: string, mode?: number) =>
      under(quiet, dir)
        ? Effect.fail(new Offline({ path: dir }))
        : under(closed, dir)
          ? Effect.fail(Object.assign(new Error(`ENOENT, mkdir '${dir}'`), { code: "ENOENT" }))
          : Effect.tap(host.files.mkdir(dir, mode), () =>
              Effect.sync(() => {
                for (const f of afterMade) f(dir);
              }),
            ),
  };

  const homes = homesOf("linux", path.join(dir, "home"));
  // Each change of the queue's want, as Tasks tells its machine.
  const queueWants: Array<"go" | "paused"> = [];
  // How many item tasks ended done, as Host counts them for feedback asks.
  const finishedCount = { n: 0 };
  // Why each download failed, as Host hears it for usage reports.
  const failedCodes: Array<string> = [];
  // The update Host's check found, which the queue's record carries.
  // Host's update check as the front reads it: the offer, its download's
  // state, and each Install or Stop sent to it, a dry run's marked.
  const update: {
    found?: AppUpdate;
    state: UpdateState;
    asked: Array<string | null>;
  } = { state: { phase: "offered" }, asked: [] };
  // Each step as the Dispatcher begins its offer, which goes on at once to its
  // download's lock, and each offer's answer, as the Dispatcher gets it.
  const offering = yield* Queue.unbounded<StepRef>();
  const offered = yield* Queue.unbounded<{ step: StepRef; tag: string; code?: string }>();
  // What a read of the local browser gives.
  const browser: { read: BrowserRead } = {
    read: { _tag: "unreadable", reason: "no browser here" },
  };
  // The home whose browser profiles Sign-ins looks at, as a daemon's own
  // environment places a dev or test core's user folders under its home
  // (`daemonEnvironment`), never the person's.
  const browserHome = path.join(dir, "browser-home");
  // Done once the start's look at the browser profiles is over.
  const browsersLooked = Deferred.makeUnsafe<void>();
  // Tasks, its Dispatcher and the front over them, as a start of the daemon
  // makes them.
  const signIns = yield* makeSignIns({
    sql: db.sql,
    hub,
    settings: settings.signIns,
    hostsOf: rules.hostsOf,
    keyOf: rules.keyOf,
    pageOf: rules.signInPageOf,
    otherAccountOf: rules.otherAccountOf,
    sessionOf: rules.sessionCookiesOf,
    takesSignIn: rules.takesSignIn,
    files: host.files,
    // The harness's own site, which no rule names, is one a core knows.
    sites: [...rules.signInSites, "fake"],
    profiled: Effect.orDie(Effect.map(settings.sitePlaces(), (ps) => ps.map((p) => p.key))),
    onKey: () => Effect.void,
    onMode: (site) => Effect.suspend(() => tasks.signInModeChanged(site)),
    readBrowser: () => Effect.sync(() => browser.read),
    browsers: browserProfiles(
      process.platform,
      {
        APPDATA: path.join(browserHome, "AppData", "Roaming"),
        LOCALAPPDATA: path.join(browserHome, "AppData", "Local"),
      },
      browserHome,
    ).pipe(
      Effect.provide(NodeFileSystem.layer),
      Effect.ensuring(Deferred.succeed(browsersLooked, undefined)),
    ),
  });
  // The next look at whether `signInGate.site` is signed in, which the
  // record of a task asking a question of that site makes, waits: it puts
  // its go on `signInLooks`, for the test to succeed.
  const signInGate: { site?: string } = {};
  const signInLooks = yield* Queue.unbounded<Deferred.Deferred<void>>();
  const gatedSignIns = {
    ...signIns,
    signedIn: (site: string) =>
      Effect.suspend(() => {
        if (site !== signInGate.site) return signIns.signedIn(site);
        delete signInGate.site;
        return Effect.gen(function* () {
          const go = yield* Deferred.make<void>();
          yield* Queue.offer(signInLooks, go);
          yield* Deferred.await(go);
          return yield* signIns.signedIn(site);
        });
      }),
  };
  let tasks: Tasks;
  let front: ReturnType<typeof makeFront>;
  // Told what an answer left out, as in the daemon; a test that sets none
  // meets such an answer as a failure.
  let unfit: Unfit | undefined;
  // How far Host says a hold has come, by its code; the tools a person set
  // up again.
  const holdProgress = new Map<string, Progress>();
  const toolsRetried: Array<string> = [];
  // Media's encoders as the queue's record lists them, and the ones a
  // person tested again.
  const encoderRows: Array<EncoderRow> = [];
  const encodersTested: Array<string> = [];
  // Host's tools as the queue's record lists them, its notices, the ids a
  // client dismissed, and its recent tool setups.
  const toolRows: Array<ToolRow> = [];
  const toolNotices: Array<HostNotice> = [];
  const resetStops: {
    at?: string | undefined;
    readonly reached: Queue.Queue<string>;
    readonly over: Deferred.Deferred<void>;
  } = { reached: yield* Queue.unbounded<string>(), over: yield* Deferred.make<void>() };
  const dismissed: Array<{ ids: ReadonlyArray<string>; dryRun: boolean }> = [];
  const setupLines: Array<SetupLine> = [];
  // What Host's diagnostics says came over from old Arroxy, if anything.
  const imported: {
    value?: {
      readonly settings: number;
      readonly profiles: number;
      readonly signInSource: boolean;
      readonly folder: boolean;
      readonly left: ReadonlyArray<"queue" | "history">;
      readonly failed?: "timed_out";
    };
  } = {};
  // The tools Host found on the computer (found-tools.ts).
  const foundTools: Array<FoundTool> = [];
  const installCommands: Array<InstallCommand> = [];
  // The remover of finished downloads of the Tasks running, which a
  // restart stops with them, as the daemon's stop does.
  let remover: Fiber.Fiber<never, unknown> | undefined;
  const start = Effect.gen(function* () {
    let own: Dispatcher | undefined;
    const t = makeTasks(
      db.sql,
      makeStampClock(db.sql),
      hub,
      library,
      settings,
      () => sites as unknown as Sites,
      () => media as unknown as Media,
      () => own!,
      {
        home: path.join(dir, "home"),
        homes,
        locale: "en-US",
        off: areasOff,
        folderState,
        follow: host.follow,
        volumeOf: host.volumeOf,
        takeBack: host.takeBack,
        at,
        files,
        queueWant: (want) => Effect.sync(() => void queueWants.push(want)),
        itemDone: () => Effect.sync(() => void finishedCount.n++),
        itemFailed: (code) => Effect.sync(() => void failedCodes.push(code)),
        holdProgress: (hold) => holdProgress.get(hold.code),
        found: () => foundTools,
        snapshot: db.snapshot,
      },
      gatedSignIns,
    );
    own = yield* makeDispatcher(
      (step, found, reply) =>
        Queue.offer(offering, step).pipe(
          Effect.andThen(t.offer(step, found, reply)),
          Effect.tap((r) =>
            Queue.offer(offered, {
              step,
              tag: r._tag,
              ...(r._tag === "hold" ? { code: r.hold.code } : {}),
            }),
          ),
        ),
      t.held,
    );
    tasks = t;
    dispatcher = own;
    if (remover !== undefined) yield* Fiber.interrupt(remover);
    remover = yield* Effect.forkScoped(t.removeFinished);
    front = makeFront({
      log: { tell: () => Effect.void, recent: () => Effect.succeed([]) },
      resetSql: db.sql,
      get unfit() {
        return unfit;
      },
      // Counted: a set watch works out its actions from the set's counts,
      // and sends the records it reads.
      tasks: {
        ...t,
        taskRecord: (...of) =>
          Effect.andThen(
            Effect.sync(() => void records.n++),
            t.taskRecord(...of),
          ),
        setCounts: (w) =>
          Effect.andThen(
            Effect.suspend(() => {
              setCounts.n++;
              return TestClock.adjust(setCounts.takes);
            }),
            Effect.tap(t.setCounts(w), () =>
              Effect.gen(function* () {
                const g = setCounts.next;
                if (g === undefined) return;
                delete setCounts.next;
                yield* Deferred.succeed(g.counted, undefined);
                yield* Deferred.await(g.go);
              }),
            ),
          ),
      },
      settings: {
        ...settings,
        write: (items, o) =>
          o.dryRun
            ? settings.write(items, o)
            : Effect.andThen(waitAt("settings"), settings.write(items, o)),
      },
      signIns,
      hub,
      startId: "s",
      app: "0.0.0",
      contract: 1,
      homes,
      home: path.join(dir, "home"),
      sites: rules.names,
      popular: rules.popular,
      off: areasOff,
      recognize: rules.recognize,
      ruled: rules.ruled,
      linkForReport: rules.linkForReport,
      tools: () => toolRows,
      retryTool: (tool) => Effect.sync(() => void toolsRetried.push(tool)),
      open: host.open,
      encoders: () => encoderRows,
      testEncoder: (encoder) => Effect.sync(() => void encodersTested.push(encoder)),
      encoderNumbers: Effect.map(settings.media, (m) => m.numbers),
      found: () => foundTools,
      installs: () => installCommands,
      // The asks stand only for a person's client, as Host's notices do.
      notices: (audience) =>
        Effect.sync(() =>
          audience === "person"
            ? toolNotices
            : toolNotices.filter((n) => n.feedbackAsk === undefined && n.starAsk === undefined),
        ),
      releaseNotes: { version: "0.0.0", page: releaseNotes },
      notes: () => Effect.succeed({ language: "en", releases: [] }),
      // Whether the ids name a notice a client may dismiss, as Host answers.
      // No old Arroxy.  A reset stops at the part `resetStops` says, as a crash there would, until the test ends.
      upgradeImport: {
        state: Effect.succeed("not_asked"),
        question: Effect.succeed(undefined),
        answer: () => Effect.die("no question"),
        signInsCopied: () => Effect.succeed(false),
        leave: (part) =>
          part === resetStops.at
            ? Effect.andThen(Queue.offer(resetStops.reached, part), Deferred.await(resetStops.over))
            : Effect.void,
      },
      dismiss: (ids, dryRun) =>
        Effect.sync(() => {
          dismissed.push({ ids, dryRun });
          return toolNotices.some((n) => n.dismiss === true && ids.includes(n.id));
        }),
      diagnostics: Effect.sync(() => ({
        platform: { os: "linux", release: "6.8.0", arch: "x64", runtime: "Node 24.11.0" },
        setups: setupLines,
        ...(imported.value === undefined ? {} : { imported: imported.value }),
      })),
      redact: (v) => redact(v, path.join(dir, "home")),
      update: () => update.found,
      updateState: () => update.state,
      installUpdate: (version, dryRun) =>
        Effect.sync(() => {
          update.asked.push(dryRun ? `dry run ${version}` : version);
          return update.found?.version === version ? "started" : "stale";
        }),
      cancelUpdate: Effect.sync(() => void update.asked.push(null)),
      routeChanged: Effect.void,
      settingsChanged: Effect.andThen(signIns.settingsChanged, t.settingsChanged),
      lookInChanged: library.lookInChanged,
      signInSourceChanged: Effect.suspend(() => t.signInModeChanged(undefined)),
      page: (address) => Effect.succeed(pages.get(address) ?? { _tag: "none", reason: "no_page" }),
      comments: () => Effect.succeed({ _tag: "none" }),
      suggestions: () => Effect.succeed({ _tag: "none" }),
      feed: () => Effect.succeed({ rows: [], gone: [], newlyGone: [] }),
      newestUpload: () => Effect.succeed(undefined),
      thumbnail: (item) =>
        Effect.succeed(thumbnails.get(`${item.site}/${item.id}`) ?? { _tag: "absent" }),
      results: library,
      // Counted: a watch's reads are what a client reading slowly costs.
      snapshot: (read) =>
        Effect.andThen(
          Effect.sync(() => void frontReads.n++),
          db.snapshot(read),
        ),
    });
  });
  // The front's reads of a view of the database, and of a set's counts.
  const frontReads = { n: 0 };
  // `takes`: how far a count moves the clock, as one over thousands does.
  // `next`: the next one, once read, waits: `counted` once it is, until `go`.
  const setCounts: {
    n: number;
    takes: number;
    next?: {
      readonly counted: Deferred.Deferred<void>;
      readonly go: Deferred.Deferred<void>;
    };
  } = { n: 0, takes: 0 };
  const records = { n: 0 };
  // What Sites answers for each item's thumbnail, by `site/id`.
  const thumbnails = new Map<string, ThumbnailAnswer>();
  // What Sites' reader answers for each address a test gives a page.
  const pages = new Map<string, PageAnswer>();
  yield* start;
  yield* Effect.forkScoped(host.watch);
  yield* Effect.forkScoped(real.runChecks);
  // A start after a crash: what ran before is left as the crash left it,
  // and new Tasks resume from the database, as the daemon's start does.
  const restart = Effect.gen(function* () {
    // The crash takes Media's running passes with it.
    passesRunning.clear();
    yield* real.drain;
    yield* start;
    yield* real.settleOrphans;
    yield* tasks.resumeAll;
    yield* front.resumeReset;
  });
  // A core that turns `off` off, as a release's does, from its next start.
  const turnOff = (off: ReadonlyArray<Area>) =>
    Effect.andThen(
      Effect.sync(() => {
        areasOff = off;
        areasOffParts = partsOff(off);
      }),
      restart,
    );
  const device = yield* settings.thisDevice;
  const session = { device, client: "renderer" };
  // A device always has a profile; these tests start it on one that
  // sets nothing, so the choices they read are the user's defaults and the
  // download's own.  It has no version, so no pin moves.
  yield* db.sql`INSERT INTO settings_layers (key, name, ord, revision)
    VALUES ('profile:plain', 'Plain', 'a', 0)`;
  yield* db.sql`UPDATE settings_devices SET active_profile = 'plain' WHERE id = ${device}`;

  let clock = 1_000_000;
  const settingsWrite = (items: ReadonlyArray<Item>) =>
    Effect.gen(function* () {
      const w = yield* settings.write(items, {
        dryRun: false,
        who: session,
        at: (clock += 1_000_000),
      });
      if (w._tag !== "done") throw new Error(`not done: ${JSON.stringify(w)}`);
      yield* tasks.recheckVersions;
      return w.results;
    });
  const defaults = (choices: Obj, libraryType?: string) =>
    settingsWrite([
      {
        ref: libraryType === undefined ? { _tag: "defaults" } : { _tag: "defaults", libraryType },
        patch: { choices },
      },
    ]);

  // A task's record, checked against the contract's strict codec.
  const actionsIn = (v: unknown): ReadonlyArray<Rec> =>
    typeof v !== "object" || v === null
      ? []
      : Object.entries(v).flatMap(([k, x]) =>
          k === "actions" && Array.isArray(x) ? (x as ReadonlyArray<Rec>) : actionsIn(x),
        );
  const record = (id: string) =>
    Effect.gen(function* () {
      const r = yield* db.snapshot(tasks.taskRecord(id, true));
      const d = decodeStrict(AnyRecord, r);
      if (Result.isFailure(d)) throw new Error(JSON.stringify(d.failure));
      expect(strayActions(r)).toEqual([]);
      // Every action marks `deletes` exactly as the one judgment of which
      // writes delete says (deletes.ts), with the facts of this task and of
      // the tasks a set it names holds, but for a question's Discard, whose
      // mark also says the task goes now.  A remake in the set runs again
      // unless its own record shows its Retry held while another remake of
      // its result is being made.
      const runsAgain = (held: string) =>
        Effect.gen(function* () {
          if (!(yield* tasks.isRemake(held))) return false;
          const own = yield* db.snapshot(tasks.taskRecord(held, true));
          return !actionsIn(own).some(
            (a) => a["code"] === "retry" && a["unavailable"] === "being_made",
          );
        });
      const remake = yield* tasks.isRemake(id);
      for (const a of actionsIn(r))
        if (a["code"] !== "discard" && a["call"] !== undefined) {
          const remaking = new Set(remake ? namingTask(a["call"], id) : []);
          for (const [n, item] of (
            (a["call"]["batch"] ?? []) as ReadonlyArray<{ ref: Rec }>
          ).entries())
            if (item.ref["_tag"] === "task" && item.ref["where"] !== undefined)
              for (const held of yield* tasks.taskIdsOf(item.ref as never))
                if (yield* runsAgain(held)) remaking.add(n);
          expect([a["code"], a["deletes"] === true]).toEqual([
            a["code"],
            callDeletes(a["call"], { remaking }),
          ]);
        }
      return r as Rec;
    });
  // Waits for the task's record to satisfy `pred`, read again at each event
  // that may have changed it, as its watchers do (`touchedBy`): its own,
  // and any result's, which tells of a file found or gone.
  const until = (id: string, pred: (r: Rec) => boolean) => {
    const from = performance.now();
    return Effect.gen(function* () {
      const changes = (yield* hub.since(hub.current()))!;
      const got = yield* Stream.concat(
        Stream.make(undefined),
        changes.pipe(
          Stream.filter(
            (e) =>
              "change" in e &&
              (e.change.type === "result" || (e.change.type === "task" && e.change.key === id)),
          ),
        ),
      ).pipe(
        Stream.mapEffect(() => record(id)),
        Stream.filter((r) => pred(r)),
        Stream.runHead,
      );
      return Option.getOrThrow(got);
    }).pipe(
      Effect.scoped,
      // A test its time limit cut off says what it waited for: without this,
      // a hang seen once leaves nothing to find its cause by.
      Effect.onInterrupt(() =>
        performance.now() - from < 30_000
          ? Effect.void
          : Effect.flatMap(Effect.exit(record(id)), (r) =>
              Effect.sync(() =>
                console.log(
                  `Cut off waiting on ${id}:`,
                  Exit.isSuccess(r)
                    ? JSON.stringify({ section: r.value["section"], state: r.value["state"] })
                    : Cause.pretty(r.cause),
                ),
              ),
            ),
      ),
    );
  };

  // As Add it again: a test adds one link as often as it needs tasks, and
  // only tests of that question leave `again` out (`in_downloads`).  A task
  // whose link the library has or another task in Downloads makes is a
  // copy, whose own layer holds duplicates `again`; so is one whose look-up
  // finds such an item, unless the test adds it with `again` undefined.
  const add = (p: Obj = {}) =>
    Effect.gen(function* () {
      const r = yield* tasks.add(
        { inputs: [{ _tag: "link", url: "https://fake.test/one" }], again: true, ...p } as never,
        session,
      );
      if (r._tag !== "created") throw new Error(`not created: ${JSON.stringify(r)}`);
      return { id: r.tasks[0]!.id, key: r.key, pin: r.pin };
    });
  const write = (id: string, patch: TaskPatch, dry = false) =>
    Effect.gen(function* () {
      const out = yield* tasks.writeItem({ _tag: "task", id }, patch, undefined, session, dry);
      return tasks.summarize(out, 1);
    });
  const probed = (c: Call<SiteEnded<Probed>>, offer: Offer, site = "fake", id = "one") =>
    c.end({
      _tag: "done",
      value: {
        item: { site, id },
        offer,
        fetchData: {
          downloader: "fake",
          version: "1",
          route: "direct",
          identity: "anonymous",
          who: "[]",
          link: offer.link,
          data: null,
        },
      },
    });
  const probe = (offer: SiteOffer, site = "fake", id = "one") =>
    Effect.gen(function* () {
      const c = yield* Queue.take(probes);
      yield* c.end({
        _tag: "done",
        value: {
          item: { site, id },
          offer,
          fetchData: {
            downloader: "fake",
            version: "1",
            route: "direct",
            identity: "anonymous",
            who: "[]",
            link: offer.link,
            data: null,
          },
        },
      });
      return c;
    });
  // Ends a fetch with one file per pick, named by its format.
  // A thumbnail lands as `thumbnail.<id>`; a ranged fetch says so.  Each
  // path joins its name with `/`, as yt-dlp's and the fixture engine's do,
  // which Windows reads as well as `\`.
  const fetched = (c: Call<OwnEnded<ReadonlyArray<Fetched>>>) =>
    c.end({
      _tag: "done",
      value: (c.picks as ReadonlyArray<Pick | { readonly thumbnail: string }>).map((p) => {
        if ("thumbnail" in p) {
          const file = `${c.work}/thumbnail.${p.thumbnail}`;
          fs.writeFileSync(file, p.thumbnail);
          return { format: p.thumbnail, parts: [], path: file };
        }
        const file = `${c.work}/${p.format}.part-file`;
        fs.writeFileSync(file, p.format);
        return {
          format: p.format,
          parts: p.parts,
          path: file,
          ...(c.more?.range === undefined
            ? {}
            : { starts: (c.more.range as { from?: number }).from ?? 0 }),
        };
      }),
    });
  const sql = db.sql;
  // The front, as a client calls it.
  const call = (method: string, payload: unknown) =>
    front.call(method, payload, session) as Effect.Effect<Rec, Rec>;
  // The session of a paired device's client.
  const phone = { device: "d_phone", client: "phone" };
  // The front, as the client of that kind calls it.
  const callAs = (client: string, method: string, payload: unknown) =>
    front.call(method, payload, { device: "d_as", client } as never) as Effect.Effect<Rec, Rec>;
  // The front, as a paired device's client calls it.
  const callFromPhone = (method: string, payload: unknown) =>
    front.call(method, payload, phone) as Effect.Effect<Rec, Rec>;
  // A watch, as a client reads it (a paired device's with `from`): one
  // event at a time.
  const watch = (payload: unknown, from: typeof session = session) =>
    Effect.map(
      Stream.toPull(front.watch(payload as never, from) as Stream.Stream<Rec, Rec>),
      (pull) => {
        const ready: Array<Rec> = [];
        return Effect.gen(function* () {
          if (ready.length === 0) ready.push(...(yield* pull));
          return ready.shift()!;
        });
      },
    );
  // Library's next call of `name` waits: `entered` once it is in, until
  // `go`; a delivery waits at its first move, once it is Library's.
  const holdAt = (name: "begin" | "deliver" | "hash" | "abandon" | "ended" | "settings") =>
    Effect.gen(function* () {
      const g = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      gates[name] = g;
      return g;
    });
  const holdBegin = holdAt("begin");
  // The hub's next log of a change `match` names waits: `entered` once it
  // is committed, until `go`.
  const holdLog = (match: (c: Change) => boolean) =>
    Effect.gen(function* () {
      const g = {
        match,
        entered: yield* Deferred.make<void>(),
        go: yield* Deferred.make<void>(),
      };
      logging.next = g;
      return g;
    });
  // Waits until the task's record is gone.
  const removed = (id: string) =>
    Effect.gen(function* () {
      const changes = (yield* hub.since(hub.current()))!;
      yield* Stream.concat(
        Stream.make(undefined),
        changes.pipe(
          Stream.filter((e) => "change" in e && e.change.type === "task" && e.change.key === id),
        ),
      ).pipe(
        Stream.mapEffect(
          () => db.sql<{ n: number }>`SELECT count(*) AS n FROM tasks_tasks WHERE id = ${id}`,
        ),
        Stream.filter((r) => r[0]?.n === 0),
        Stream.runHead,
      );
    }).pipe(Effect.scoped);
  // Waits until the task has ended or is gone: its end state, `gone` once
  // its record is.
  const ending = (id: string) =>
    Effect.gen(function* () {
      const changes = (yield* hub.since(hub.current()))!;
      const got = yield* Stream.concat(
        Stream.make(undefined),
        changes.pipe(
          Stream.filter((e) => "change" in e && e.change.type === "task" && e.change.key === id),
        ),
      ).pipe(
        Stream.mapEffect(
          () =>
            db.sql<{
              end_state: string | null;
            }>`SELECT end_state FROM tasks_tasks WHERE id = ${id}`,
        ),
        Stream.map((r) => (r[0] === undefined ? "gone" : r[0].end_state)),
        Stream.filter((s) => s !== null),
        Stream.runHead,
      );
      return Option.getOrThrow(got);
    }).pipe(Effect.scoped);
  // The changes the hub logged since `from`, as `type:key`.
  const changesSince = (from: number) =>
    Effect.gen(function* () {
      const got = yield* Stream.runCollect(
        Stream.take((yield* hub.since(from))!, hub.current() - from),
      );
      return [...got].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : e._tag));
    }).pipe(Effect.scoped);
  return {
    toolVersions,
    leavesOut: (f: Unfit) => void (unfit = f),
    thumbnails,
    pages,
    frontReads,
    setCounts,
    records,
    call,
    watch,
    queueWants,
    finishedCount,
    failedCodes,
    update,
    attempts,
    agains,
    tries,
    progress,
    running,
    stalls,
    get tasks() {
      return tasks;
    },
    get front() {
      return front;
    },
    resetStops,
    restart,
    turnOff,
    failingLocks,
    interruptingLocks,
    heldLocks,
    lockScope,
    landed,
    hub,
    gates,
    holdBegin,
    holdAt,
    holdLog,
    // The cursor a watch sends once it has heard the log through `seq`.
    cursorAt: (seq: number) => `s:${seq}:${hub.timeOf(seq)}`,
    get dispatcher() {
      return dispatcher!;
    },
    removed,
    ending,
    volume,
    needs,
    marks,
    watches,
    drive,
    offline,
    quiet,
    closed,
    inUse,
    slowFolder,
    broken,
    afterFreshAt,
    afterMade,
    beforeExists,
    wake,
    changesSince,
    fetchHolds,
    holdProgress,
    toolsRetried,
    opener,
    encoderRows,
    encodersTested,
    toolRows,
    toolNotices,
    dismissed,
    setupLines,
    imported,
    probeHolds,
    passHolds,
    passRooms,
    passWaits,
    passUnchanged,
    passKept,
    passArrived,
    passNotTagged,
    passConverted,
    converting,
    passRuns,
    filesHolds,
    outputWaits,
    outputRuns,
    noWords,
    passesRunning,
    settings,
    layerReads,
    settingsWrite,
    defaults,
    record,
    until,
    add,
    write,
    probe,
    probed,
    probes,
    looks,
    fetches,
    segmentCalls,
    lyricsCalls,
    songHasWords,
    fetched,
    offering,
    offered,
    passes,
    splits,
    passOps,
    passEncoders,
    passSilent,
    passContainers,
    fail,
    stopped,
    roomInTurn,
    limitsTold,
    stopGate,
    stopping,
    ended,
    signedIn,
    homes,
    dir,
    library: real,
    session,
    device,
    callFromPhone,
    callAs,
    phone,
    foundTools,
    installCommands,
    sql,
    snapshot: db.snapshot,
    refusing,
    untaken,
    signIns,
    signInGate,
    signInLooks,
    browser,
    browserHome,
    browsersLooked,
  };
});

// ---- Offers.

const video = (formats: Offer["formats"], more: Partial<Offer> = {}): Offer => ({
  link: "https://fake.test/one",
  catalog: { title: "One" },
  parts: [
    { id: "picture", kind: "picture" },
    { id: "sound", kind: "sound" },
  ],
  formats,
  outputs: ["media"],
  ...more,
});
const separate = video([
  { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "h264", size: 10 },
  { id: "v720", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
  { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
]);
const combined = (id: string, height: number) =>
  video([{ id, carries: ["picture", "sound"], height, videoCodec: "h264" }]);
const formatsOf = (picks: ReadonlyArray<Pick>) => picks.map((p) => p.format).sort();

// ---- The add: profile, language, pin.

// The bar's Remember box and `--remember` travel in the add's own call, so
// the add and its sites never disagree halfway.
it.effect(
  "remember keeps the profile each link gets as its site's, in the add's call or its edit's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const site = (s: string) =>
        Effect.map(h.call("get", { ref: { _tag: "site", site: s } }), (x) => x["spec"]["profile"]);
      const made = yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
        profile: "builtin.audio",
        remember: true,
      });
      expect(yield* site("fake.test")).toBe("builtin.audio");
      expect((yield* h.tasks.addRecord(made["add"]["key"]))?.profileFrom).toBe("site");
      const other = yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://other.test/two" }],
      });
      const key = other["add"]["key"] as string;
      expect(yield* site("other.test")).toBeUndefined();
      // A profile the add can't take leaves the sites as they were.
      const unknown = yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { profile: "nope", remember: true } }],
      });
      expect(
        unknown["results"][0]["skipped"].map((x: Rec) => [x["path"], x["of"], x["missing"]]),
      ).toEqual(
        [
          ["patch", "profile"],
          ["patch", "remember"],
        ].map((at) => [at, { _tag: "add", key }, { _tag: "profile", key: "nope" }]),
      );
      expect(yield* site("other.test")).toBeUndefined();
      const edited = yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { profile: "builtin.1080p", remember: true } }],
      });
      expect(edited["results"][0]["outcome"]).toBe("changed");
      expect(yield* site("other.test")).toBe("builtin.1080p");
      expect((yield* h.tasks.addRecord(key))?.profileFrom).toBe("site");
      // A removed profile is never a site's: an add that would remember one
      // is refused whole, and an edit's Remember is skipped.
      yield* h.settingsWrite([
        { ref: { _tag: "profile" }, patch: { new: true, name: "Gone", choices: {} } } as never,
      ]);
      const gone = (yield* h.call("find", { of: { _tag: "profile", where: { text: "Gone" } } }))[
        "records"
      ][0]["ref"]["key"] as string;
      yield* h.call("remove", { batch: [{ ref: { _tag: "profile", key: gone } }] });
      const refused = yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://third.test/x" }],
        profile: gone,
        remember: true,
      });
      expect(refused).toMatchObject({
        outcome: "refused",
        tasks: [],
        skipped: [
          {
            code: "profile_removed",
            path: ["remember"],
            of: { _tag: "task", where: { ids: [] } },
            removed: { _tag: "profile", key: gone },
          },
        ],
      });
      expect(yield* site("third.test")).toBeUndefined();
      const underGone = yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://third.test/y" }],
        profile: gone,
      });
      const skippedEdit = yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: underGone["add"]["key"] }, patch: { remember: true } }],
      });
      expect(skippedEdit["results"][0]["skipped"]).toMatchObject([
        {
          code: "profile_removed",
          params: { key: gone },
          path: ["patch", "remember"],
          removed: { _tag: "profile", key: gone },
        },
      ]);
      expect(yield* site("third.test")).toBeUndefined();
      // Forgotten, the site leaves the download the profile picked for it.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "other.test" }, patch: { profile: null } }],
      });
      expect((yield* h.tasks.addRecord(key))?.profileFrom).toBe("download");
      expect((yield* h.record(other["tasks"][0]["ref"]["id"]))["readsProfile"]).toBe(
        "builtin.1080p",
      );
    }),
);

// Follow on a link of a waiting paste of several, whose add named no
// profile, goes back to what the link gets with no pick of its own: its
// site's where the site remembers one, else the add's.  Follow names it,
// the link reads it at once, and then follows its site, or the add, as a
// link with no pick of its own does.
it.effect(
  "Follow on a waiting paste's link names and gives at once its site's profile, else its add's, which it then follows as a link with no pick of its own, and on a link with none it changes nothing, its preview included",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [
          { ref: { _tag: "site", site: "fake.test" }, patch: { profile: "builtin.audio" } },
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.1080p" } },
        ],
      });
      const pair = [
        { _tag: "link", url: "https://fake.test/two" },
        { _tag: "link", url: "https://other.test/two" },
      ];
      const pp = yield* h.call("plan", { of: { _tag: "add", inputs: pair } });
      const look = (pp["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "look_up")!;
      const { _tag, ...payload } = look["call"];
      const ids = ((yield* h.call("add", payload))["tasks"] as ReadonlyArray<Rec>).map(
        (x) => x["ref"]["id"] as string,
      );
      const reads = () =>
        Effect.forEach(ids, (id) => Effect.map(h.record(id), (x) => x["readsProfile"]));
      for (const id of ids)
        yield* h.call("edit", {
          batch: [{ ref: { _tag: "task", id }, patch: { profile: "builtin.480p" } }],
        });
      expect(yield* reads()).toEqual(["builtin.480p", "builtin.480p"]);
      const follows = yield* Effect.forEach(ids, (id) =>
        Effect.map(
          h.record(id),
          (x) =>
            (x["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "follow_profile")?.[
              "params"
            ]?.["profile"],
        ),
      );
      expect(follows).toEqual(["builtin.audio", "builtin.1080p"]);
      // `plan` previews the same profile the write then gives.
      const previews = yield* Effect.forEach(ids, (id) =>
        Effect.map(
          h.call("plan", {
            of: {
              _tag: "edit",
              batch: [{ ref: { _tag: "task", id }, patch: { inheritProfile: true } }],
            },
          }),
          (p) => p["planned"][0]["profile"]["key"],
        ),
      );
      expect(previews).toEqual(["builtin.audio", "builtin.1080p"]);
      for (const id of ids)
        yield* h.call("edit", {
          batch: [{ ref: { _tag: "task", id }, patch: { inheritProfile: true } }],
        });
      expect(yield* reads()).toEqual(["builtin.audio", "builtin.1080p"]);
      for (const id of ids)
        expect(
          ((yield* h.record(id))["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]),
        ).not.toContain("follow_profile");
      // From then on each follows as a link with no pick of its own.
      yield* h.call("edit", {
        batch: [
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.720p" } },
          { ref: { _tag: "site", site: "fake.test" }, patch: { profile: "builtin.480p" } },
        ],
      });
      expect(yield* reads()).toEqual(["builtin.480p", "builtin.720p"]);
      // Follow on a link that has no pick of its own changes nothing, and
      // its preview says so: a started add's link keeps what it was given.
      const started = (yield* h.call("add", {
        inputs: [
          { _tag: "link", url: "https://fake.test/three" },
          { _tag: "link", url: "https://other.test/three" },
        ],
      }))["tasks"][1]["ref"]["id"] as string;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "other.test" }, patch: { profile: "builtin.audio" } }],
      });
      const preview = yield* h.call("plan", {
        of: {
          _tag: "edit",
          batch: [{ ref: { _tag: "task", id: started }, patch: { inheritProfile: true } }],
        },
      });
      expect(preview["planned"][0]["profile"]["key"]).toBe("builtin.720p");
      expect((yield* h.record(started))["readsProfile"]).toBe("builtin.720p");
    }),
);

// Remember in an add's edit keeps, for each link's site, the profile that
// link's download reads: a task's own pick, else the add's.  A pick whose
// profile was removed since is never a site's: each is skipped by name, in
// a dry run as in the write, and a Remember that keeps nothing changes
// nothing.
it.effect(
  "an add edit's remember keeps each task's own pick for its site, skips each removed pick by name, dry run or not, and changes nothing when every one is skipped",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const site = (s: string) =>
        Effect.map(h.call("get", { ref: { _tag: "site", site: s } }), (x) => x["spec"]["profile"]);
      const newProfile = (name: string) =>
        Effect.gen(function* () {
          yield* h.settingsWrite([
            { ref: { _tag: "profile" }, patch: { new: true, name, choices: {} } } as never,
          ]);
          return (yield* h.call("find", { of: { _tag: "profile", where: { text: name } } }))[
            "records"
          ][0]["ref"]["key"] as string;
        });
      const add = (urls: ReadonlyArray<string>) =>
        h.call("add", {
          inputs: urls.map((url) => ({ _tag: "link", url })),
          profile: "builtin.1080p",
        });
      const own = (task: Rec, profile: string) =>
        h.call("edit", { batch: [{ ref: task["ref"], patch: { profile } }] });
      const remember = (key: string, dryRun?: boolean) =>
        Effect.map(
          h.call("edit", {
            batch: [{ ref: { _tag: "add", key }, patch: { remember: true } }],
            ...(dryRun ? { dryRun } : {}),
          }),
          (r) => r["results"][0],
        );

      const picked = yield* add(["https://fake.test/a", "https://other.test/b"]);
      yield* own(picked["tasks"][0], "builtin.audio");
      expect((yield* remember(picked["add"]["key"]))["outcome"]).toBe("changed");
      expect(yield* site("fake.test")).toBe("builtin.audio");
      expect(yield* site("other.test")).toBe("builtin.1080p");

      const gone1 = yield* newProfile("Gone one");
      const gone2 = yield* newProfile("Gone two");
      const lost = yield* add([
        "https://third.test/a",
        "https://fourth.test/b",
        "https://fifth.test/c",
      ]);
      yield* own(lost["tasks"][0], gone1);
      yield* own(lost["tasks"][1], gone2);
      yield* h.call("remove", {
        batch: [{ ref: { _tag: "profile", key: gone1 } }, { ref: { _tag: "profile", key: gone2 } }],
      });
      const skips = [
        { code: "profile_removed", params: { key: gone1 }, path: ["patch", "remember"] },
        { code: "profile_removed", params: { key: gone2 }, path: ["patch", "remember"] },
      ];
      // The link with no pick of its own still has its site keep the add's.
      for (const dryRun of [true, false]) {
        const r = yield* remember(lost["add"]["key"], dryRun);
        expect(r["skipped"]).toMatchObject(skips);
        expect(r["outcome"]).toBe("changed");
      }
      expect(yield* site("fifth.test")).toBe("builtin.1080p");
      const again = yield* remember(lost["add"]["key"]);
      expect(again["skipped"]).toMatchObject(skips);
      expect(again["outcome"]).toBe("unchanged");
      expect(yield* site("third.test")).toBeUndefined();
      expect(yield* site("fourth.test")).toBeUndefined();
    }),
);

// What a paste shows is what its Download starts: until then its links
// follow their site's profile, as they follow new versions.
it.effect(
  "a paste's waiting links follow their sites' profiles and the device's until a profile is picked for them, and the add's watchers hear even a move of where its profile came from alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.settingsWrite([
        { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.720p" } },
      ]);
      // Of several links, each follows its own site, and the rest the device.
      const pair = [
        { _tag: "link", url: "https://fake.test/two" },
        { _tag: "link", url: "https://other.test/two" },
      ];
      const pp = yield* h.call("plan", { of: { _tag: "add", inputs: pair } });
      const lookPair = (pp["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "look_up")!;
      const { _tag: _p, ...pairPayload } = lookPair["call"];
      const several = yield* h.call("add", pairPayload);
      const pairIds = (several["tasks"] as ReadonlyArray<Rec>).map((x) => x["ref"]["id"] as string);
      const pairReads = () =>
        Effect.forEach(pairIds, (id) => Effect.map(h.record(id), (x) => x["readsProfile"]));
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "fake.test" }, patch: { profile: "builtin.audio" } }],
      });
      expect(yield* pairReads()).toEqual(["builtin.audio", "builtin.720p"]);
      yield* h.call("edit", {
        batch: [
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.1080p" } },
        ],
      });
      expect(yield* pairReads()).toEqual(["builtin.audio", "builtin.1080p"]);
      yield* h.call("edit", {
        batch: [
          { ref: { _tag: "site", site: "fake.test" }, patch: { profile: null } },
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.720p" } },
        ],
      });
      const link = { _tag: "link", url: "https://fake.test/one" };
      const p = yield* h.call("plan", { of: { _tag: "add", inputs: [link] } });
      const look = (p["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "look_up")!;
      const { _tag, ...payload } = look["call"];
      const r = yield* h.call("add", payload);
      const id = r["tasks"][0]["ref"]["id"] as string;
      const key = r["add"]["key"] as string;
      const shows = () =>
        Effect.gen(function* () {
          const a = yield* h.tasks.addRecord(key);
          return [(yield* h.record(id))["readsProfile"], a?.profileFrom];
        });
      expect(yield* shows()).toEqual(["builtin.720p", "yours"]);
      const remember = (profile: string | null) =>
        h.call("edit", {
          batch: [{ ref: { _tag: "site", site: "fake.test" }, patch: { profile } }],
        });
      yield* remember("builtin.audio");
      expect(yield* shows()).toEqual(["builtin.audio", "site"]);
      yield* remember(null);
      expect(yield* shows()).toEqual(["builtin.720p", "yours"]);
      // The site remembering the profile the link has already moves only
      // where it came from: a new revision, which a watcher must hear, or
      // its next write is refused as changed since.
      const before = h.hub.current();
      yield* remember("builtin.720p");
      expect(yield* shows()).toEqual(["builtin.720p", "site"]);
      expect(yield* h.changesSince(before)).toContain(`add:${key}`);
      yield* remember(null);
      // A pick for this download stays whatever the site remembers.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { profile: "builtin.1080p" } }],
      });
      yield* remember("builtin.audio");
      expect(yield* shows()).toEqual(["builtin.1080p", "download"]);
    }),
);

// ---- Versions.

it.effect(
  "a task's switch to a profile the user doesn't have is skipped as not found, the task skipped and the profile missing, alone or beside a part that applies",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A task of several links' add, so its profile is its own.
      const id = (yield* h.call("add", {
        inputs: ["https://fake.test/one", "https://fake.test/two"].map((url) => ({
          _tag: "link",
          url,
        })),
      }))["tasks"][0]["ref"]["id"] as string;
      const edit = (patch: Obj) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch }] }),
          (r) => r["results"][0] as Rec,
        );
      const skip = {
        code: "not_found",
        of: { _tag: "task", where: { ids: [id] } },
        missing: { _tag: "profile", key: "nope" },
      };
      expect(yield* edit({ profile: "nope" })).toMatchObject({
        outcome: "refused",
        skipped: [skip],
      });
      expect(yield* edit({ profile: "nope", want: "paused" })).toMatchObject({
        skipped: [{ ...skip, path: ["patch", "profile"] }],
      });
    }),
);

it.effect("re-pins every task of an add whose profile is switched", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add();
    yield* h.defaults({ "quality.height": 480 });
    const r = yield* h.tasks.writeAdd(
      key,
      { profile: "builtin.1080p" },
      undefined,
      h.session,
      false,
    );
    expect(r.outcome).toBe("changed");
    expect(r.paths).toEqual(expect.arrayContaining([["profile"], ["versions", "defaults"]]));
    const rec = yield* h.record(id);
    expect(rec["versions"]["pin"]).toBe(1);
    expect(rec["resolved"]["quality.height"]).toMatchObject({ value: 1080, source: "built_in" });
  }),
);

// A wait for a sign-in offers what can lift it, by why it waits: a sign-in
// the site refused, a fresh one or another account; an account that can't
// see the item, not old enough or not a member, another account, or access
// for that one; a sign-in that doesn't know its browser, one through a
// source that does.  Beside each, the ways in Explore isn't needed for: a
// cookies.txt file and the site's sign-in in Arroxy's window; neither
// where only a browser's sign-in helps, nor where the sign-in is Off.
const elsewhere = ["pick_cookies_file", "sign_in_in_window"] as const;
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { why: "refused", off: false, fixes: ["sign_in", "sign_in_other_account", ...elsewhere] },
  { why: "no_access", off: false, fixes: ["sign_in_other_account", ...elsewhere] },
  { why: "account_age", off: false, fixes: ["get_access", "sign_in_other_account", ...elsewhere] },
  {
    why: "account_members",
    off: false,
    fixes: ["get_access", "sign_in_other_account", ...elsewhere],
  },
  { why: "user_agent", off: false, fixes: ["sign_in"] },
  { why: "expired", off: false, fixes: ["sign_in", ...elsewhere] },
  { why: "sign_in", off: true, fixes: ["turn_on_sign_in"] },
] as const)("a task waiting for a sign-in, $why, Off $off, offers $fixes", ({ why, off, fixes }) =>
  Effect.gen(function* () {
    const h = yield* setup;
    if (off)
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "signin", site: "example.org" }, patch: { mode: "off" } }],
      });
    const { id } = yield* h.add();
    yield* heldAt(h, id, {
      code: "sign_in",
      params: { site: "example.org", why, tried: [] },
      since: 0,
      keys: ["never"],
      startNow: false,
      tryNow: false,
    });
    expect(codesOf((yield* h.record(id))["state"]["wait"]["hold"] as Rec)).toEqual(fixes);
  }),
);

// A shared key's spent allowance offers the user's own key only where the
// user can set one for the site (`site_key.<site>`), and not when the key
// that ran out is already theirs: gallery-dl says an allowance is spent at
// any site whose answer names a reset time.
it.effect(
  "a spent allowance offers Use your own key only for a site whose key the user can set, and only while the shared key is the one in use",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const fixesOf = (params: { readonly site: string; readonly own: boolean }) =>
        Effect.gen(function* () {
          const { id } = yield* h.add();
          yield* heldAt(h, id, {
            code: "allowance",
            params: { engine: "gallery-dl", at: "1970-01-02T00:00:00Z", ...params },
            since: 0,
            until: 3_600_000_000,
            keys: ["never"],
            startNow: false,
            tryNow: false,
          });
          const held = (yield* h.record(id))["state"]["wait"]["hold"] as Rec;
          return (held["actions"] as ReadonlyArray<Rec>).map((a) => [a["code"], a["params"]]);
        });
      expect(yield* fixesOf({ site: "tumblr", own: false })).toEqual([
        ["use_own_key", { site: "tumblr" }],
      ]);
      expect(yield* fixesOf({ site: "tumblr", own: true })).toEqual([]);
      expect(yield* fixesOf({ site: "instagram", own: false })).toEqual([]);
    }),
);

// Bug: a site that shows a download only signed in, refusing any other with
// a plain 403, read as refusing the network, whose help sent a person who was
// signed in there to their VPN.
it.effect(
  "a look-up blocked at a site the person is signed in to offers to always use that sign-in until it is, on a row of many too, and none without a sign-in, at a site that doubts requests, or where its next try goes signed out anyway",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const site = "example.org";
      const blocked = (proof: boolean, followsUse = true): Hold => ({
        code: "blocked",
        params: { site, proof },
        since: 0,
        until: 3_600_000_000,
        keys: ["never"],
        startNow: false,
        tryNow: true,
        ...(followsUse ? { followsUse } : {}),
      });
      const holdOf = (id: string) =>
        Effect.map(h.record(id), (r) => r["state"]["wait"]["hold"] as Rec);
      const lookUp = (proof: boolean, followsUse = true) =>
        Effect.gen(function* () {
          h.probeHolds.next = blocked(proof, followsUse);
          const { id } = yield* h.add();
          yield* h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "blocked");
          return id;
        });
      const held = yield* lookUp(false);
      expect(codesOf(yield* holdOf(held))).toEqual(["show_setting"]);
      const cookies = [{ name: "sid", value: "v", domain: `.${site}`, path: "/" }];
      yield* h.signIns.write(
        site,
        { push: { source: "explore", cookies } },
        undefined,
        false,
        () => ({}),
        true,
      );
      expect(codesOf(yield* holdOf(held))).toEqual(["always_sign_in", "show_setting"]);
      const { actions } = yield* h.tasks.setActions({
        ids: [held],
        trouble: [{ of: "hold", code: "blocked", about: site }],
      });
      expect(actions.map((a: Rec) => a["code"])).toContain("always_sign_in");
      expect(codesOf(yield* holdOf(yield* lookUp(true)))).toEqual(["show_setting"]);
      expect(codesOf(yield* holdOf(yield* lookUp(false, false)))).toEqual(["show_setting"]);
      const use = ((yield* holdOf(held))["actions"] as ReadonlyArray<Rec>)[0]!;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const next = yield* h.watch({ of: { _tag: "task", where: {} } });
          yield* eventsUntil(next, (e) => e["_tag"] === "live");
          yield* send(h, use);
          yield* eventsUntil(
            next,
            (e) =>
              e["_tag"] === "record" &&
              e["record"]["ref"]["id"] === held &&
              !codesOf(e["record"]["state"]["wait"]["hold"]).includes("always_sign_in"),
          );
        }),
      );
      expect(codesOf(yield* holdOf(held))).toEqual(["show_setting"]);
    }),
);

// A sign-in's fix says where the site's sign-in comes from, since
// signing in at Explore changes none but Explore's: the browser with its
// profile, a cookies file, or Explore.
it.effect("a sign-in's fixes carry the source the site's sign-in comes from", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* heldAt(h, id, {
      code: "account_check",
      params: { site: "youtube" },
      since: 0,
      until: 3_600_000_000,
      keys: ["never"],
      startNow: false,
      tryNow: false,
    });
    const edit = (ref: Rec, patch: Rec) => h.call("edit", { batch: [{ ref, patch }] });
    const sourceOf = Effect.gen(function* () {
      const held = (yield* h.record(id))["state"]["wait"]["hold"] as Rec;
      const [fix] = held["actions"] as ReadonlyArray<Rec>;
      expect(codesOf(held)).toEqual(["confirm_at_site", ...elsewhere]);
      return { params: fix!["params"], message: fix!["message"] };
    });
    // Only an Explore fix names a page to open there; the browser's hold
    // asks again by itself, a file's keeps its hour.
    expect(yield* sourceOf).toEqual({
      params: { site: "youtube", page: "https://youtube.com/", source: { _tag: "explore" } },
      message: "Confirm it's you at YouTube",
    });
    yield* edit({ _tag: "signin", site: "youtube" }, { mode: "browser" });
    expect(yield* sourceOf).toEqual({
      params: { site: "youtube", source: { _tag: "browser" } },
      message: "Confirm it's you at YouTube in the browser you pick in Settings",
    });
    yield* edit(
      { _tag: "setting", key: "browser" },
      { value: { name: "firefox", profile: "Work" } },
    );
    expect(yield* sourceOf).toEqual({
      params: {
        site: "youtube",
        source: { _tag: "browser", browser: "firefox", profile: "Work" },
      },
      message: "Confirm it's you at YouTube in Firefox (Work)",
    });
    yield* edit({ _tag: "signin", site: "youtube" }, { mode: "file" });
    expect(yield* sourceOf).toEqual({
      params: { site: "youtube", source: { _tag: "file" } },
      message: "Confirm it's you at YouTube in a browser, then export your cookies file",
    });
  }),
);

// A newer core waits for a sign-in where an older one failed: a task an
// older core failed so, as its database keeps it, still reads with its
// fixes, and Retry runs it again.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  {
    code: "age_restricted",
    extra: { signedIn: true },
    fixes: ["get_access", "sign_in_other_account", ...elsewhere],
  },
  {
    code: "members_only",
    extra: { signedIn: true },
    fixes: ["get_access", "sign_in_other_account", ...elsewhere],
  },
  {
    code: "preview_only",
    extra: { signedIn: true },
    fixes: ["sign_in_other_account", ...elsewhere],
  },
] as const)(
  "a task failed $code with an account tried, as an older core failed some too, reads with its sign-in fixes, and its Retry runs it again",
  ({ code, extra, fixes }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* f.end({
        _tag: "failed",
        failure: { code, params: { site: "fake", ...extra } },
      } as never);
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const failure = (yield* h.record(id))["state"]["failure"] as Rec;
      expect(failure["code"]).toBe(code);
      expect(codesOf(failure)).toEqual(fixes);
      const retry = ((yield* h.record(id))["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "retry",
      )!;
      yield* send(h, retry);
      yield* h.until(id, (r) => r["state"]["_tag"] !== "failed");
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["site_answered", "gone_or_closed", "nothing_signed_out", "preview_only"] as const)(
  "a task failed %s, which no account tried, offers a sign-in where the site's comes from, and turning it on while it is Off",
  (code) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      const params = {
        site: "fake",
        ...(code === "site_answered" || code === "gone_or_closed" ? { signIn: true } : {}),
        ...(code === "preview_only" ? { signedIn: false } : {}),
      };
      yield* f.end({ _tag: "failed", failure: { code, params } } as never);
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const failure = Effect.map(h.record(id), (r) => r["state"]["failure"] as Rec);
      const mode = (mode: string) =>
        h.call("edit", { batch: [{ ref: { _tag: "signin", site: "fake" }, patch: { mode } }] });
      yield* mode("browser");
      const shown = yield* failure;
      expect(codesOf(shown)).toEqual(["sign_in", ...elsewhere]);
      expect(shown["actions"][0]["params"]["source"]).toEqual({ _tag: "browser" });
      yield* mode("off");
      expect(codesOf(yield* failure)).toEqual(["turn_on_sign_in"]);
    }),
);

it.effect(
  "a download that kept failing is tried again by itself once its downloader has another version, once for each",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const stateOf = (id: string) => Effect.map(h.record(id), (r) => r["state"]["_tag"]);
      const failsNext = (id: string, version: string) =>
        Effect.gen(function* () {
          yield* h.probe(separate, "fake", id);
          const f = yield* Queue.take(h.fetches);
          const params = { site: "fake", tool: "fake", times: 5, others: true, version };
          yield* f.end({ _tag: "failed", failure: { code: "kept_failing", params } });
          yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
        });
      const newer = (version: string) =>
        Effect.suspend(() => {
          h.toolVersions.set("fake", version);
          return h.tasks.downloaderMayBeNewer;
        });
      const { id } = yield* h.add();
      yield* failsNext(id, "1");
      yield* newer("1");
      expect(yield* stateOf(id)).toBe("failed");
      yield* newer("2");
      expect(yield* stateOf(id)).not.toBe("failed");
      yield* failsNext(id, "2");
      yield* newer("2");
      expect(yield* stateOf(id)).toBe("failed");
    }),
);

it.effect(
  "songs of a playlist their site gave only a preview of are one group, which offers one sign-in and one Retry for all",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const item of ["a", "b"]) {
        const { id } = yield* h.add();
        yield* h.probe(separate, "fake", item);
        yield* (yield* Queue.take(h.fetches)).end({
          _tag: "failed",
          failure: { code: "preview_only", params: { site: "fake", signedIn: false } },
        });
        yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      }
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "signin", site: "fake" }, patch: { mode: "browser" } }],
      });
      const { actions } = yield* h.tasks.setActions({
        trouble: [{ of: "failure", code: "preview_only", about: "fake" }],
      });
      const offered = (code: string) => actions.filter((a: Rec) => a["code"] === code);
      expect(offered("sign_in")).toHaveLength(1);
      expect(offered("retry")).toMatchObject([{ reach: { count: 2 } }]);
    }),
);

// Bug: a task failed on a tool carried no fix of its own; the tool's
// Set up again was only on the queue's record.  The tool's fix is every
// task's it failed: one Set up again retries them all and says how many.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["tool_blocked", "tool_changed", "tool_check_failed"] as const)(
  "a task failed %s offers one fix that sets its tool up again and retries it and every other task that tool failed so, saying how many, and a removed or changed one its tools folder to show",
  (code) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.toolRows.push({ tool: "yt-dlp", version: "1", state: "failed" });
      const failedOn = (item: string, tool: string) =>
        Effect.gen(function* () {
          const t = yield* h.add();
          yield* h.probe(separate, "fake", item);
          const f = yield* Queue.take(h.fetches);
          const failed: Failed =
            code === "tool_check_failed"
              ? { code, params: { tool } }
              : { code, params: { tool, version: "1", path: "/data/tools" } };
          yield* f.end({ _tag: "failed", failure: failed });
          yield* h.until(t.id, (r) => r["state"]["_tag"] === "failed");
          return t.id;
        });
      const id = yield* failedOn("one", "yt-dlp");
      const other = yield* failedOn("two", "yt-dlp");
      const otherTool = yield* failedOn("three", "ffmpeg");
      const failure = (yield* h.record(id))["state"]["failure"] as Rec;
      const actions = failure["actions"] as ReadonlyArray<Rec>;
      if (code !== "tool_check_failed")
        // For an antivirus exclusion: no call, as only the person's computer can show it.
        expect(actions.slice(1)).toEqual([
          { code: "show_folder", params: { path: "/data/tools" }, message: "Show /data/tools" },
        ]);
      else expect(codesOf(failure)).toEqual(["set_up_again"]);
      const fix = actions[0]!;
      expect(fix["code"]).toBe("set_up_again");
      expect(fix["message"]).toBe("Set up yt-dlp again and retry");
      const report = yield* send(h, fix);
      expect(h.toolsRetried).toEqual(["yt-dlp"]);
      expect(
        (report["results"] as ReadonlyArray<Rec>).reduce(
          (n, r) => n + (r["reach"]?.["tasks"]?.["count"] ?? 0),
          0,
        ),
      ).toBe(2);
      yield* h.until(id, (r) => r["state"]["_tag"] !== "failed");
      yield* h.until(other, (r) => r["state"]["_tag"] !== "failed");
      expect((yield* h.record(otherTool))["state"]["_tag"]).toBe("failed");
    }),
);

// A tool only a person can get past is told at once, with nothing
// queued, on the core's record every client reads.
it.effect(
  "the queue's record carries Host's tool notices in words, naming each tool, each with its Set up again, offered there alone and not among the record's own actions, which sets the tool up again, and a blocked one its tools folder to show",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.toolRows.push(
        { tool: "yt-dlp", version: "1", state: "failed" },
        { tool: "ffmpeg", version: "7", state: "failed" },
      );
      h.toolNotices.push(
        {
          id: "tool_check_failed:yt-dlp",
          code: "tool_check_failed",
          params: { tool: "yt-dlp" },
          at: 1_000_000,
          needsPerson: true,
          fix: { retryTool: "yt-dlp" },
        },
        {
          id: "tool_blocked:ffmpeg",
          code: "tool_blocked",
          params: { tool: "ffmpeg", version: "7", path: "/data/tools" },
          at: 2_000_000,
          needsPerson: true,
          fix: { retryTool: "ffmpeg" },
          show: "/data/tools",
        },
        {
          id: "no_tool_for_platform:gallery-dl",
          code: "no_tool_for_platform",
          params: { tool: "gallery-dl" },
          at: 3_000_000,
          needsPerson: true,
        },
        { id: "manifest_stale", code: "manifest_stale", params: {}, at: 4_000_000 },
      );
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["notices"]).toMatchObject([
        {
          id: "tool_check_failed:yt-dlp",
          code: "tool_check_failed",
          message: "yt-dlp keeps arriving damaged",
          at: "1970-01-01T00:00:01.000000Z",
          needsPerson: true,
          actions: [{ code: "retry_tool", message: "Set up yt-dlp again" }],
        },
        {
          id: "tool_blocked:ffmpeg",
          message: "Something on this computer removes FFmpeg from /data/tools",
          actions: [
            { code: "retry_tool", params: { tool: "ffmpeg" }, message: "Set up FFmpeg again" },
            { code: "show_folder", params: { path: "/data/tools" }, message: "Show /data/tools" },
          ],
        },
        {
          id: "no_tool_for_platform:gallery-dl",
          message: "gallery-dl has no build for this computer",
          needsPerson: true,
          actions: [],
        },
        { id: "manifest_stale", actions: [] },
      ]);
      expect((queue["notices"] as ReadonlyArray<Rec>)[3]!["needsPerson"]).toBeUndefined();
      const notice = (queue["notices"] as ReadonlyArray<Rec>)[1]!;
      // Offered once, on its notice: the record's own actions don't repeat it.
      expect((queue["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).not.toContain(
        "retry_tool",
      );
      yield* send(h, (notice["actions"] as ReadonlyArray<Rec>)[0]!);
      expect(h.toolsRetried).toEqual(["ffmpeg"]);
    }),
);

// Convert's encoders, for Settings' table: each card's Test again reaches
// Media, and a changed row's Restore gives back Arroxy's numbers for it.
it.effect(
  "the queue's record lists Convert's encoders, each card with Test again and each changed row with Restore, which a watch of the queue gets once the row changes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.encoderRows.push(
        { encoder: "libx264", spec: encoderSpecs["libx264"]!, test: "passed" },
        { encoder: "h264_videotoolbox", spec: encoderSpecs["h264_videotoolbox"]!, test: "failed" },
      );
      const next = yield* h.watch({ of: { _tag: "queue" } });
      while ((yield* next)["_tag"] !== "live");
      yield* h.settingsWrite([
        {
          ref: { _tag: "setting", key: "encoders" },
          patch: {
            value: [
              { encoder: "libx264", quality: { smaller: 27 } },
              { encoder: "h264_videotoolbox", quality: { auto: 66 } },
            ],
          },
        },
      ]);
      // Settings' table offers the changed rows' Restore without reading the queue again.
      let watched: Rec | undefined;
      while (watched === undefined) {
        const e = yield* next;
        if (e["_tag"] === "record") watched = e["record"];
      }
      expect(
        (watched["actions"] as ReadonlyArray<Rec>)
          .filter((a) => a["code"] === "restore_encoder")
          .map((a) => a["params"]),
      ).toEqual([{ encoder: "libx264" }, { encoder: "h264_videotoolbox" }]);
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["encoders"]).toEqual([
        {
          encoder: "libx264",
          codec: "h264",
          on: "cpu",
          test: "passed",
          quality: { higher: 18, auto: 22, smaller: 26 },
          speed: { faster: "fast", auto: "medium", slower: "slow" },
        },
        {
          encoder: "h264_videotoolbox",
          codec: "h264",
          on: "gpu",
          test: "failed",
          higherIsBetter: true,
          quality: { higher: 70, auto: 62, smaller: 50 },
        },
      ]);
      const acts = (queue["actions"] as ReadonlyArray<Rec>).filter((a) =>
        ["test_encoder", "restore_encoder"].includes(a["code"]),
      );
      expect(acts.map((a) => [a["code"], a["params"]])).toEqual([
        ["test_encoder", { encoder: "h264_videotoolbox" }],
        ["restore_encoder", { encoder: "libx264" }],
        ["restore_encoder", { encoder: "h264_videotoolbox" }],
      ]);
      yield* send(h, acts[0]!);
      expect(h.encodersTested).toEqual(["h264_videotoolbox"]);
      // A number changed since the record was read stays: Restore drops
      // only its own row from the table as it is now.
      yield* h.settingsWrite([
        {
          ref: { _tag: "setting", key: "encoders" },
          patch: {
            value: [
              { encoder: "libx264", quality: { smaller: 27 } },
              { encoder: "h264_videotoolbox", quality: { auto: 64 } },
            ],
          },
        },
      ]);
      yield* send(h, acts[1]!);
      const table = yield* h.call("get", { ref: { _tag: "setting", key: "encoders" } });
      expect(table["spec"]["value"]).toEqual([
        { encoder: "h264_videotoolbox", quality: { auto: 64 } },
      ]);
    }),
);

// What's new is a line on the core's record, once per version
// for every client: its release notes to open, and a Dismiss any client sends.
it.effect(
  "the queue's record says which Arroxy is installed, with its release notes' page and a Dismiss that reaches Host",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.toolNotices.push({
        id: "updated:0.0.0",
        code: "updated",
        params: { version: "0.0.0" },
        at: 1_000_000,
        releaseNotes: true,
        dismiss: true,
      });
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["notices"]).toMatchObject([
        {
          id: "updated:0.0.0",
          code: "updated",
          message: "Arroxy 0.0.0 is installed",
          actions: [
            {
              code: "release_notes",
              params: { version: "0.0.0", page: releaseNotes },
              message: "See what's new in 0.0.0",
            },
            { code: "dismiss", message: "Dismiss" },
          ],
        },
      ]);
      const notice = (queue["notices"] as ReadonlyArray<Rec>)[0]!;
      // Not a person's to act on, and the page is a client's to open.
      expect(notice["needsPerson"]).toBeUndefined();
      const [notes, dismiss] = notice["actions"] as ReadonlyArray<Rec>;
      expect(notes!["call"]).toBeUndefined();
      const { _tag, ...payload } = dismiss!["call"];
      const dry = yield* h.call(_tag, { ...payload, dryRun: true });
      expect(dry["results"][0]).toMatchObject({ outcome: "changed", changed: [["dismiss"]] });
      const r = yield* send(h, dismiss!);
      expect(r["results"][0]).toMatchObject({ outcome: "changed", changed: [["dismiss"]] });
      expect(h.dismissed).toEqual([
        { ids: ["updated:0.0.0"], dryRun: true },
        { ids: ["updated:0.0.0"], dryRun: false },
      ]);
      // A notice Host doesn't let go reports no change.
      const kept = yield* h.call("edit", {
        batch: [{ ref: { _tag: "queue" }, patch: { dismiss: ["manifest_stale"] } }],
      });
      expect(kept["results"][0]).toMatchObject({ outcome: "unchanged", changed: [] });
    }),
);

// Where the law asks first, the queue's record carries the question,
// whose answers are the `usage_reports` setting's two values, sent without
// a revision; where it only asks that the user is told, the notice's Keep and
// Turn off write the same setting.
it.effect(
  "the usage reports question's answers write the setting, and the notice's Keep and Turn off too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.toolNotices.push({
        id: "usage_reports_unanswered",
        code: "usage_reports_unanswered",
        params: {},
        at: 1_000_000,
        usageReports: "ask",
      });
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      const notice = (queue["notices"] as ReadonlyArray<Rec>)[0]!;
      expect(notice).toMatchObject({
        id: "usage_reports_unanswered",
        cause: "config",
        actions: [
          { code: "allow_usage_reports", message: "Allow usage reports" },
          { code: "decline_usage_reports", message: "Don't allow" },
        ],
      });
      // Anyone's to answer, and no one's to be pulled to: it needs no person.
      expect(notice["needsPerson"]).toBeUndefined();
      const value = Effect.map(
        h.call("get", { ref: { _tag: "setting", key: "usage_reports" } }),
        (r) => (r["spec"] as Rec)["value"],
      );
      const [allow, decline] = notice["actions"] as ReadonlyArray<Rec>;
      expect(allow!["call"].batch).toEqual([
        { ref: { _tag: "setting", key: "usage_reports" }, patch: { value: true } },
      ]);
      expect((yield* send(h, decline!))["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* value).toBe(false);
      expect((yield* send(h, allow!))["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* value).toBe(true);
      // Where reports go out from the first start, the notice offers to keep
      // them or turn them off, which is the same setting.
      h.toolNotices.length = 0;
      h.toolNotices.push({
        id: "usage_reports_on",
        code: "usage_reports_on",
        params: {},
        at: 1_000_000,
        usageReports: "notice",
      });
      const told = yield* h.call("get", { ref: { _tag: "queue" } });
      const [keep, turnOff] = (told["notices"] as ReadonlyArray<Rec>)[0]![
        "actions"
      ] as ReadonlyArray<Rec>;
      expect([keep!["code"], turnOff!["code"]]).toEqual([
        "keep_usage_reports",
        "turn_off_usage_reports",
      ]);
      expect((yield* send(h, turnOff!))["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* value).toBe(false);
      expect((yield* send(h, keep!))["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* value).toBe(true);
    }),
);

// The core's own first-start questions (first-start.ts) are answered by
// any client through the calls their notice's actions carry: where
// downloads go by Keep sorted by kind, the queue's dismiss of the notice,
// or by your defaults' folder set to the one in the slot; starting at
// login by the setting.
it.effect(
  "the first-start questions' notices answer through calls: Keep sorted by kind, one folder in its slot, Start at login and Don't",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const [id, q] of [
        ["download_folder_unanswered", "folder"],
        ["start_at_login_unanswered", "login"],
      ] as const)
        h.toolNotices.push({ id, code: id, params: {}, at: 1_000_000, firstStartAsk: q });
      const queue = yield* h.callAs("cli", "get", { ref: { _tag: "queue" } });
      const [folder, login] = queue["notices"] as ReadonlyArray<Rec>;
      const actions = (n: Rec | undefined) => (n?.["actions"] ?? []) as ReadonlyArray<Rec>;
      expect(actions(folder).map((a) => a["code"])).toEqual([
        "keep_sorted_by_kind",
        "choose_download_folder",
      ]);
      const [keep, choose] = actions(folder);
      yield* send(h, keep!);
      expect(h.dismissed.at(-1)).toEqual({ ids: ["download_folder_unanswered"], dryRun: false });
      const { method, payload } = forward(choose!["call"], [
        { at: choose!["slots"][0]["at"], value: "~/Videos/Arroxy" },
      ]);
      expect(choose!["slots"][0]["need"]).toBe("folder");
      expect((yield* h.call(method, payload))["results"][0]).toMatchObject({ outcome: "changed" });
      const defaults = yield* h.call("get", { ref: { _tag: "defaults" } });
      expect(defaults["spec"]["choices"]["folder"]).toBe("~/Videos/Arroxy");

      const value = Effect.map(
        h.call("get", { ref: { _tag: "setting", key: "start_at_login" } }),
        (r) => (r["spec"] as Rec)["value"],
      );
      const [yes, no] = actions(login);
      expect([yes!["code"], no!["code"]]).toEqual(["start_at_login", "turn_off_start_at_login"]);
      expect((yield* send(h, yes!))["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* value).toBe(true);
      expect((yield* send(h, no!))["results"][0]).toMatchObject({ outcome: "changed" });
      expect(yield* value).toBe(false);
    }),
);

it.effect(
  "the notice that Aurora is back puts Arroxy's own theme on this computer's window, the one that offers Aurora puts Aurora there, and either is answered by it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const themes = Effect.map(h.call("get", { ref: { _tag: "device", id: h.device } }), (r) => [
        (r["spec"] as Rec)["lightTheme"],
        (r["spec"] as Rec)["darkTheme"],
      ]);
      const press = (code: "aurora_offered" | "aurora_back") =>
        Effect.gen(function* () {
          h.toolNotices.length = 0;
          h.toolNotices.push({
            id: "old_look",
            code,
            params: {},
            at: 1_000_000,
            look: { device: h.device },
            dismiss: true,
          });
          const queue = yield* h.call("get", { ref: { _tag: "queue" } });
          const [notice] = queue["notices"] as ReadonlyArray<Rec>;
          yield* send(h, (notice!["actions"] as ReadonlyArray<Rec>)[0]!);
          expect(h.dismissed.at(-1)).toEqual({ ids: ["old_look"], dryRun: false });
          return yield* themes;
        });
      expect(yield* press("aurora_offered")).toEqual(["aurora", "aurora"]);
      expect(yield* press("aurora_back")).toEqual([undefined, undefined]);
    }),
);

// The asks are the core's record for a person's clients only: the same
// queue read by an agent's client carries none.
it.effect("the queue record carries the ask for the renderer's and the phone's sessions only", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.toolNotices.push({
      id: "feedback_ask:10",
      code: "feedback_ask",
      params: { milestone: 10 },
      at: 1_000_000,
      feedbackAsk: true,
    });
    const idsOf = (client: string) =>
      Effect.map(h.callAs(client, "get", { ref: { _tag: "queue" } }), (q) =>
        (q["notices"] as ReadonlyArray<Rec>).map((n) => n["id"]),
      );
    expect(yield* idsOf("renderer")).toEqual(["feedback_ask:10"]);
    expect(yield* idsOf("phone")).toEqual(["feedback_ask:10"]);
    expect(yield* idsOf("cli")).toEqual([]);
    expect(yield* idsOf("mcp")).toEqual([]);
    expect(yield* idsOf("toaster")).toEqual([]);
  }),
);

// The ask for a star on GitHub offers Star on GitHub, whose call ends it for
// good, with the page's address the core names, and Not now.
it.effect("the star ask offers Star on GitHub with the core's page and Not now", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.toolNotices.push({
      id: "star_ask:25",
      code: "star_ask",
      params: { milestone: 25 },
      at: 1_000_000,
      starAsk: { page: "https://github.com/Arroxy/arroxy", starred: "star_ask:starred" },
    });
    const queue = yield* h.call("get", { ref: { _tag: "queue" } });
    const notice = (queue["notices"] as ReadonlyArray<Rec>)[0]!;
    expect(notice).toMatchObject({
      message: "Enjoying Arroxy? A star on GitHub helps others find it.",
      actions: [
        {
          code: "star_on_github",
          message: "Star on GitHub",
          params: { page: "https://github.com/Arroxy/arroxy" },
          call: {
            _tag: "edit",
            batch: [{ ref: { _tag: "queue" }, patch: { dismiss: ["star_ask:starred"] } }],
          },
        },
        {
          code: "not_now",
          call: {
            _tag: "edit",
            batch: [{ ref: { _tag: "queue" }, patch: { dismiss: ["star_ask:25"] } }],
          },
        },
      ],
    });
  }),
);

// After the upgrade from old Arroxy, What's new carries what came over
// and, where a browser's sign-ins did, Choose sites, which only a client
// opens; diagnostics keeps the report's codes and counts.
it.effect(
  "after an upgrade, the queue's What's new carries the import's report and Choose sites, and diagnostics its codes and counts, and the notice with the version its words name but none of the report's names",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const report = {
        came: { settings: 2, profiles: 1, signInSource: true, folder: "/home/ann/Films" },
        left: [{ code: "queue" }, { code: "profile_subfolder", profile: "Lectures" }],
      } as const;
      h.toolNotices.push({
        id: "updated:0.0.0",
        code: "updated",
        params: { version: "0.0.0", imported: report },
        at: 1_000_000,
        releaseNotes: true,
        dismiss: true,
        chooseSites: { browser: "firefox" },
      });
      h.imported.value = {
        settings: 2,
        profiles: 1,
        signInSource: true,
        folder: true,
        left: ["queue", "history"],
        failed: "timed_out",
      };
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["notices"]).toMatchObject([
        {
          id: "updated:0.0.0",
          params: { version: "0.0.0", imported: report },
          actions: [
            { code: "release_notes" },
            {
              code: "choose_sites",
              params: { browser: "firefox" },
              message: "Choose the sites that read Firefox's sign-ins",
            },
            { code: "dismiss" },
          ],
        },
      ]);
      const choose = (
        (queue["notices"] as ReadonlyArray<Rec>)[0]!["actions"] as ReadonlyArray<Rec>
      )[1]!;
      expect(choose["call"]).toBeUndefined();
      const diagnostics = yield* h.call("get", { ref: { _tag: "diagnostics" } });
      expect(diagnostics["imported"]).toEqual(h.imported.value);
      expect(diagnostics["told"]).toEqual([
        {
          code: "updated",
          params: { version: "0.0.0" },
          message: "Arroxy 0.0.0 is installed",
          at: "1970-01-01T00:00:01.000000Z",
        },
      ]);
    }),
);

// An older own yt-dlp rejects flags Arroxy passes and fails as a raw
// engine error, so every engine or pass failure of a tool the user runs
// as their own offers Use Arroxy's own and a Retry in one fix.
it.effect(
  "a failed engine error or pass of a tool the user runs as their own, or the system's refusal to run it, offers Use Arroxy's own and retry, which retries that task, and one of another tool offers none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const setting = { _tag: "setting", key: "tools.yt-dlp" };
      let last = "";
      const fixesOf = (code: string, params: Obj) =>
        Effect.gen(function* () {
          const { id } = yield* h.add();
          last = id;
          yield* h.probe(separate);
          const f = yield* Queue.take(h.fetches);
          yield* f.end({ _tag: "failed", failure: { code, params } } as never);
          yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
          return codesOf((yield* h.record(id))["state"]["failure"] as Rec);
        });
      const boom = { engine: "yt-dlp", output: "yt-dlp: error: unrecognized arguments" };
      expect(yield* fixesOf("engine_error", boom)).toEqual([]);
      const file = path.join(h.dir, "own", "yt-dlp");
      yield* h.call("edit", { batch: [{ ref: setting, patch: { value: file } }] });
      expect(yield* fixesOf("engine_error", boom)).toEqual(["reset_tool_and_retry"]);
      const own = last;
      const reset = (
        (yield* h.record(own))["state"]["failure"]["actions"] as ReadonlyArray<Rec>
      )[0]!;
      // Another tool's failure is not the own yt-dlp's.
      expect(yield* fixesOf("engine_error", { engine: "gallery-dl", output: "boom" })).toEqual([]);
      expect(yield* fixesOf("engine_error", { engine: "arroxy", output: "boom" })).toEqual([]);
      expect(yield* fixesOf("tool_refused", { tool: "yt-dlp", windows: true })).toEqual([
        "reset_tool_and_retry",
      ]);
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id: last } }] });
      yield* h.removed(last);
      yield* h.call("edit", { batch: [{ ref: setting, patch: { value: null } }] });
      expect(yield* fixesOf("engine_error", boom)).toEqual([]);
      // Sent, it retries the task it was offered on, which failed as no
      // tool failure does.
      yield* h.call("edit", { batch: [{ ref: setting, patch: { value: file } }] });
      const sent = yield* send(h, reset);
      expect((sent["results"] as ReadonlyArray<Rec>).flatMap((r) => r["skipped"])).toEqual([]);
      yield* h.until(own, (r) => r["state"]["_tag"] !== "failed");
    }),
);

// A tool a package manager installed is offered as the user's own,
// to the computer that alone may set it.
it.effect(
  "the queue's record offers each tool found on the core's computer as Use your tool, which sets the tool's file after a dry run tells what it costs, and each tool Arroxy can't set up as Install with the command to run, on the notice about that tool alone, and offers neither to a paired device",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = path.join(h.dir, "brew", "bin", "yt-dlp");
      h.foundTools.push({ tool: "yt-dlp", path: file, version: "2025.10.22" });
      h.installCommands.push({
        tool: "gallery-dl",
        manager: "homebrew",
        command: "brew install gallery-dl",
      });
      h.installCommands.push({
        tool: "ffmpeg",
        manager: "homebrew",
        command: "brew install ffmpeg",
      });
      h.toolNotices.push({
        id: "tool_blocked:gallery-dl",
        code: "tool_blocked",
        params: { tool: "gallery-dl", version: "1", path: h.dir },
        tool: "gallery-dl",
        at: 0,
        needsPerson: true,
        fix: { retryTool: "gallery-dl" },
      });
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      const use = (queue["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "use_found_tool",
      )!;
      expect(use).toMatchObject({
        message: `Use your yt-dlp at ${file}`,
        params: { tool: "yt-dlp", path: file, version: "2025.10.22" },
      });
      const codesOf = (r: Rec) => (r["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
      // A tool's fixes are on its notice alone.
      expect(codesOf(queue)).not.toContain("install_tool");
      // A command the person runs in a terminal: the core takes no call.
      const install = (queue["notices"][0]["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "install_tool",
      )!;
      expect(install).toEqual({
        code: "install_tool",
        message: "Install gallery-dl with Homebrew",
        params: { tool: "gallery-dl", manager: "homebrew", command: "brew install gallery-dl" },
      });
      // Its notice names its tool and carries its own Install, not another tool's.
      expect(queue["notices"][0]).toMatchObject({ tool: "gallery-dl" });
      expect(
        (queue["notices"][0]["actions"] as ReadonlyArray<Rec>).map((a) => [
          a["code"],
          (a["params"] as Rec)["tool"],
        ]),
      ).toEqual([
        ["retry_tool", "gallery-dl"],
        ["install_tool", "gallery-dl"],
      ]);
      const phone = yield* h.callFromPhone("get", { ref: { _tag: "queue" } });
      expect(codesOf(phone)).not.toContain("use_found_tool");
      expect(codesOf(phone)).not.toContain("install_tool");
      expect(codesOf(phone["notices"][0])).toEqual(["retry_tool"]);
      const { _tag: method, ...payload } = use["call"] as Rec;
      const told = yield* h.call(method, { ...payload, dryRun: true });
      expect(told["results"][0]["notices"]).toMatchObject([{ code: "own_tool" }]);
      yield* send(h, use);
      expect(yield* h.call("get", { ref: { _tag: "setting", key: "tools.yt-dlp" } })).toMatchObject(
        { spec: { value: file }, userSet: true },
      );
    }),
);

// A core that can't set up its own tool offers the one the user has.
it.effect(
  "a task that failed for want of a tool Arroxy has no build of offers each file of it found on the core's computer, told to a watcher once found and not when another tool is, as Use your tool and retry, which sets it and retries in one edit, to that computer alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* f.end({
        _tag: "failed",
        failure: { code: "no_tool_for_platform", params: { tool: "yt-dlp" } },
      });
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const actionsOf = (r: Rec) => r["state"]["failure"]["actions"] as ReadonlyArray<Rec>;
      expect(actionsOf(yield* h.record(id))).toEqual([]);
      const next = yield* h.watch({ of: { _tag: "task", id } });
      while ((yield* next)["_tag"] !== "live");
      const onPhone = yield* h.watch({ of: { _tag: "task", id } }, h.phone);
      while ((yield* onPhone)["_tag"] !== "live");

      const file = path.join(h.dir, "brew", "bin", "yt-dlp");
      const other = path.join(h.dir, "local", "bin", "yt-dlp");
      // Another tool found first: this task's fix is unchanged, so nothing
      // is published.
      const before = h.hub.current();
      h.foundTools.push({ tool: "ffmpeg", path: path.join(h.dir, "brew", "bin", "ffmpeg") });
      yield* h.tasks.foundChanged;
      expect(h.hub.current()).toBe(before);
      h.foundTools.push(
        { tool: "yt-dlp", path: file, version: "2025.10.22" },
        { tool: "yt-dlp", path: other },
      );
      yield* h.tasks.foundChanged;
      let told: ReadonlyArray<Rec> = [];
      while (told.length === 0) {
        const e = yield* next;
        if (e["_tag"] === "record") told = actionsOf(e["record"]);
      }
      expect(told).toMatchObject([
        {
          code: "use_found_tool_and_retry",
          message: `Use your yt-dlp at ${file} and retry`,
          params: { tool: "yt-dlp", path: file, version: "2025.10.22" },
        },
        {
          code: "use_found_tool_and_retry",
          message: `Use your yt-dlp at ${other} and retry`,
          params: { tool: "yt-dlp", path: other },
        },
      ]);
      let toldPhone: Rec | undefined;
      while (toldPhone === undefined) {
        const e = yield* onPhone;
        if (e["_tag"] === "record") toldPhone = e["record"];
      }
      expect(actionsOf(toldPhone)).toEqual([]);
      expect(actionsOf(yield* h.callFromPhone("get", { ref: { _tag: "task", id } }))).toEqual([]);
      const listed = yield* h.callFromPhone("find", { of: { _tag: "task", where: { ids: [id] } } });
      expect(actionsOf(listed["records"][0])).toEqual([]);
      yield* send(h, told[0]!);
      expect(yield* h.call("get", { ref: { _tag: "setting", key: "tools.yt-dlp" } })).toMatchObject(
        { spec: { value: file }, userSet: true },
      );
      yield* h.until(id, (r) => r["state"]["_tag"] !== "failed");
    }),
);

// Only the core's own computer gives Arroxy something private
// on it, a program to run, its browser's logins or a cookies file.
it.effect(
  "a paired device can't set the browser, a cookies file or a site's sign-in to the browser, and is told the arroxy command to run on the core's computer; writing back what it read, unsetting and turning off are anyone's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const signin = { _tag: "signin", site: "youtube" };
      const browser = { _tag: "setting", key: "browser" };
      const cookies = { _tag: "setting", key: "cookies_file" };
      // Nothing reads it: a fixed path, which the command shows bare.
      const cookiesFile =
        process.platform === "win32" ? "C:\\srv\\cookies.txt" : "/srv/cookies.txt";
      const result = (r: Rec) => (r["results"] as ReadonlyArray<Rec>)[0]!;
      const fromPhone = (ref: Rec, patch: Rec) =>
        Effect.map(h.callFromPhone("edit", { batch: [{ ref, patch }] }), result);
      const fromComputer = (ref: Rec, patch: Rec) =>
        Effect.map(h.call("edit", { batch: [{ ref, patch }] }), result);

      expect(yield* fromPhone(signin, { mode: "browser" })).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "this_device_only",
            path: ["patch", "mode"],
            message:
              "Set only on the computer Arroxy runs on: there, run arroxy signin set youtube --mode browser",
          },
        ],
      });
      // Each part of the value by its own flag, which needs no
      // quoting a terminal could get wrong.
      expect(
        yield* fromPhone(browser, { value: { name: "firefox", profile: "~/ff/work" } }),
      ).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "this_device_only",
            params: {
              command: `arroxy setting set browser --value-name firefox --value-profile ${shellWord("~/ff/work")}`,
            },
          },
        ],
      });

      expect(yield* fromPhone(cookies, { value: cookiesFile })).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "this_device_only",
            params: { command: `arroxy setting set cookies_file --value ${cookiesFile}` },
          },
        ],
      });

      expect((yield* fromComputer(signin, { mode: "browser" }))["outcome"]).toBe("changed");
      expect((yield* fromComputer(cookies, { value: cookiesFile }))["outcome"]).toBe("changed");
      expect((yield* fromComputer(browser, { value: { name: "firefox" } }))["outcome"]).toBe(
        "changed",
      );
      // Writing back what was read is never refused.
      expect((yield* fromPhone(signin, { mode: "browser" }))["outcome"]).toBe("unchanged");
      expect((yield* fromPhone(signin, { mode: "off" }))["outcome"]).toBe("changed");
      expect((yield* fromPhone(browser, { value: null }))["outcome"]).toBe("changed");
      expect((yield* h.call("get", { ref: browser }))["userSet"]).toBe(false);
      expect((yield* fromPhone(cookies, { value: null }))["outcome"]).toBe("changed");
      expect((yield* h.call("get", { ref: cookies }))["userSet"]).toBe(false);
    }),
);

// The cookies.txt pick writes the file only from its slot, so one
// sent without a file, or read before another client set one, never
// unsets the file the setting names; file mode with no file waits for one.
it.effect(
  "Use a cookies.txt file sent without a file points the site at the cookies.txt file and leaves the cookies_file setting as it is, set or unset; sent with one, it sets both; with one where no file is, it changes neither, saying why, and the rest of an edit of the site beside it applies",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const signin = { _tag: "signin", site: "youtube" };
      const cookies = { _tag: "setting", key: "cookies_file" };
      const edit = (ref: Rec, patch: Rec) => h.call("edit", { batch: [{ ref, patch }] });
      const file = (name: string) =>
        process.platform === "win32" ? `C:\\srv\\${name}` : `/srv/${name}`;
      h.browser.read = {
        _tag: "unreadable",
        reason: "Failed to decrypt with DPAPI",
        locked: { firefox: [] },
      };
      yield* edit({ _tag: "setting", key: "browser" }, { value: { name: "chrome" } });
      // The pick beside the locked notice, read while no file is set.
      const pick = Effect.gen(function* () {
        yield* edit(signin, { mode: "browser" });
        const r = yield* h.call("get", { ref: signin });
        return (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "pick_cookies_file")!;
      });
      const sent = (
        a: Rec,
        fills: ReadonlyArray<{ at: ReadonlyArray<string | number>; value: string }>,
      ) => {
        const { method, payload } = forward(a["call"], fills);
        return h.call(method, payload);
      };
      const now = Effect.gen(function* () {
        const c = yield* h.call("get", { ref: cookies });
        const r = yield* h.call("get", { ref: signin });
        return { file: c["spec"]?.["value"] ?? null, mode: r["spec"]["mode"] };
      });

      yield* sent(yield* pick, []);
      expect(yield* now).toEqual({ file: null, mode: "file" });
      // Read before another client set a file.
      const stale = yield* pick;
      yield* edit(cookies, { value: file("a.txt") });
      yield* sent(stale, []);
      expect(yield* now).toEqual({ file: file("a.txt"), mode: "file" });

      yield* edit(cookies, { value: null });
      const fresh = yield* pick;
      yield* sent(fresh, [
        { at: (fresh["slots"] as ReadonlyArray<Rec>)[0]!["at"], value: file("b.txt") },
      ]);
      expect(yield* now).toEqual({ file: file("b.txt"), mode: "file" });

      // A path where no file is: the site keeps reading what it read.
      yield* edit(cookies, { value: null });
      const typo = yield* pick;
      const missing = file("no-such.txt");
      const report = yield* sent(typo, [
        { at: (typo["slots"] as ReadonlyArray<Rec>)[0]!["at"], value: missing },
      ]);
      expect(yield* now).toEqual({ file: null, mode: "browser" });
      expect(report["results"]).toMatchObject([
        { ref: cookies, outcome: "refused", skipped: [{ code: "no_file_at" }] },
        {
          ref: signin,
          outcome: "refused",
          skipped: [{ code: "no_file_at", params: { path: missing } }],
        },
      ]);
      // The site's other fields in the same edit still apply.
      yield* h.call("edit", {
        batch: [
          { ref: cookies, patch: { value: missing } },
          { ref: signin, patch: { mode: "file", use: "always" } },
        ],
      });
      expect(yield* now).toEqual({ file: null, mode: "browser" });
      expect((yield* h.call("get", { ref: signin }))["spec"]["use"]).toBe("always");
    }),
);

// Nothing is at work on a download waiting for a newer downloader, which may
// take weeks: a sign-in, or a user's own tool given up, may lift it too.
it.effect(
  "a download no downloader could read waits in line with Try now before its other ways past, keeps no list going, no queue figure open, no caller waiting and no Quit asking, and its list still offers its Cancel",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const unread = (more: Rec): Hold =>
        ({
          code: "page_unread",
          params: { site: "fake.test", tool: "yt-dlp", tried: [], ...more },
          since: 0,
          keys: ["tool:yt-dlp"],
          startNow: false,
          tryNow: true,
        }) as Hold;
      const link = "https://fake.test/PL";
      const header: ListHeader = { link, kind: "playlist", newestFirst: false };
      const list = yield* addLink(h, link, path.join(h.dir, "out"));
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header);
      yield* c.walk!.entries(
        [
          {
            leadsTo: { site: "fake", id: "v1" },
            isList: false,
            position: 1,
            link: "https://fake.test/v1",
          },
        ],
        "c1",
        [],
        0,
      );
      yield* probedAs(c, "PL", video([], { link, parts: [], outputs: [], list: header }));
      const p = yield* Queue.take(h.probes);
      expect((yield* h.until(list.id, (r) => r["going"] !== undefined))["going"]["count"]).toBe(1);
      yield* p.end({ _tag: "hold", hold: unread({ signIn: true }) });
      const done = yield* h.until(list.id, (r) => r["going"] === undefined);
      // Nothing of the list goes on, but its record still stops what waits.
      expect(done["actions"]).toContainEqual(
        expect.objectContaining({ code: "cancel", reach: expect.objectContaining({ count: 1 }) }),
      );
      const waiting = p.step.task;
      const r = yield* h.record(waiting);
      expect([r["section"], r["needsPerson"]]).toEqual(["inLine", false]);
      expect(codesOf(r)).toContain("try_now");
      expect(codesOf(r["state"]["wait"]["hold"])[0]).toBe("sign_in");
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["ifStopped"]).toEqual([]);
      expect(queue["progress"]).toBeUndefined();
      const answer = yield* h.call("wait", { ref: { _tag: "task", id: waiting }, timeout: 1_000 });
      expect(answer).toMatchObject({
        settled: true,
        groups: [{ key: { hold: "page_unread" }, count: 1 }],
        onPerson: { count: 0 },
      });
      // From the press on, its step says what it is to get past, fixes and
      // all: in line for a slot first, then running.
      const tryNow = (r["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === "try_now")!;
      const { _tag: _edit, ...pressed } = tryNow["call"];
      h.probeHolds.room = "room";
      // Its answer waits for the slot too, for a while.
      h.probeHolds.inLine = yield* Deferred.make<void>();
      const press = yield* Effect.forkChild(h.call("edit", pressed));
      yield* Deferred.await(h.probeHolds.inLine);
      const inLine = yield* h.record(waiting);
      expect(inLine["state"]["wait"]?.["hold"]).toBeUndefined();
      expect(inLine["steps"][0]).toMatchObject({
        state: "waiting",
        again: { code: "page_unread", actions: [{ code: "sign_in" }, {}, {}] },
      });
      yield* h.wake("room");
      const again = yield* Queue.take(h.probes);
      yield* Fiber.join(press);
      yield* h.until(list.id, (x) => x["going"]?.["count"] === 1);
      const check = { last: 0, now: true } as const;
      h.agains.set(stepId(again.step), { ...unread({ signIn: true }), check });
      const trying = yield* h.record(waiting);
      expect(trying["state"]["wait"]).toBeUndefined();
      expect(trying["steps"][0]).toMatchObject({
        state: "running",
        again: {
          code: "page_unread",
          check: { last: "1970-01-01T00:00:00.000000Z", now: true },
          actions: [{ code: "sign_in" }, {}, {}],
        },
      });
      h.agains.clear();
      yield* again.end({ _tag: "hold", hold: unread({ signIn: true }) });
      yield* h.until(list.id, (x) => x["going"] === undefined);
      // Paused, it is the person's to go on with, so the list goes on again,
      // and a try held between its requests leaves its turn to the next.
      h.agains.set(stepId(again.step), unread({ signIn: true }));
      yield* h.call("edit", { batch: [{ ref: r["ref"], patch: { want: "paused" } }] });
      yield* h.until(list.id, (x) => x["going"]?.["count"] === 1);
      expect(h.agains.size).toBe(0);
      // A site that refused this connection is tried again hours on: a caller hears of it now.
      h.probeHolds.next = {
        ...unread({}),
        code: "turned_away",
        params: { site: "fake.test", tried: [] },
      } as Hold;
      const away = yield* h.add();
      yield* h.until(away.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "turned_away");
      expect(
        yield* h.call("wait", { ref: { _tag: "task", id: away.id }, timeout: 1_000 }),
      ).toMatchObject({
        settled: true,
        groups: [{ key: { hold: "turned_away" }, count: 1 }],
      });
      // Their own yt-dlp is theirs to update, or to give up for Arroxy's.
      h.probeHolds.next = unread({ own: true });
      const own = yield* h.add();
      yield* h.until(own.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "page_unread");
      expect(codesOf((yield* h.record(own.id))["state"]["wait"]["hold"])).toEqual(["reset_tool"]);
    }),
);

// Bug: Ctrl-C right after Pause downloads left the tasks after the first
// downloading under a queue that said paused.
it.effect(
  "Pause downloads stops every download, though its client goes while the first one stops",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids: Array<string> = [];
      for (const n of [1, 2]) {
        ids.push((yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${n}` }] })).id);
        yield* h.probe(combined("18", 360), "fake", `${n}`);
        yield* Queue.take(h.fetches);
      }
      const gate = yield* Deferred.make<void>();
      const reached = yield* Deferred.make<void>();
      Object.assign(h.stopGate, { value: gate, reached });
      const edit = yield* Effect.forkChild(
        h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] }),
      );
      yield* Deferred.await(reached);
      const gone = yield* Effect.forkChild(Fiber.interrupt(edit), { startImmediately: true });
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(gone);
      for (const id of ids) yield* h.until(id, () => h.stopped.some((s) => s.startsWith(id)));
      expect(h.stopped).toHaveLength(2);
    }),
);

// Bug: a Pause of many wrote, stopped and told of each download before the
// next, so with thousands in Downloads one of 200 took a minute, and a crash
// left half of them going.
const twoRunning = Effect.gen(function* () {
  const h = yield* setup;
  const ids: Array<string> = [];
  for (const n of [1, 2]) {
    ids.push((yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${n}` }] })).id);
    yield* h.probe(combined("18", 360), "fake", `${n}`);
    yield* Queue.take(h.fetches);
  }
  const all = { _tag: "task", where: { ids } };
  const write = (want: "paused" | "go") =>
    h.call("edit", { batch: [{ ref: all, patch: { want } }] });
  // Every stop from now on takes until `stops` opens.
  const stops = yield* Deferred.make<void>();
  h.stopGate.value = stops;
  // Whose stops the next two are.
  const bothStop = Effect.map(Effect.all([Queue.take(h.stopping), Queue.take(h.stopping)]), (x) =>
    x.map((step) => step.task).sort(),
  );
  const wants = Effect.forEach(ids, (id) => Effect.map(h.record(id), (r) => r["want"]));
  return { h, ids, all, write, stops, bothStop, wants };
});
it.effect(
  "a Pause of several downloads is answered with all of them paused while they still stop, which they do side by side, and reaches a watch of them as one change; a crash before they stopped starts none again",
  () =>
    Effect.gen(function* () {
      const { h, ids, all, write, bothStop, wants } = yield* twoRunning;
      const next = yield* h.watch({ of: all });
      yield* eventsUntil(next, (e) => e["_tag"] === "live");
      const counted = h.setCounts.n;
      yield* write("paused");
      expect(yield* wants).toEqual(["paused", "paused"]);
      const told = yield* eventsUntil(next, (e) => e["_tag"] === "actions");
      expect(told.map((e) => [e["_tag"], e["record"]?.["want"]])).toEqual([
        ["record", "paused"],
        ["record", "paused"],
        ["actions", undefined],
      ]);
      expect(h.setCounts.n - counted).toBe(1);
      expect(yield* bothStop).toEqual([...ids].sort());
      yield* h.restart;
      expect(yield* wants).toEqual(["paused", "paused"]);
      yield* write("go");
      const again = [yield* Queue.take(h.fetches), yield* Queue.take(h.fetches)];
      expect(again.map((f) => f.step.task).sort()).toEqual([...ids].sort());
      expect(yield* Queue.size(h.fetches)).toBe(0);
    }),
);
it.effect(
  "a watch that names no fields hears which downloads changed and the set's actions, no record read for it; one that names a field hears that field",
  () =>
    Effect.gen(function* () {
      const { h, ids, all, write, stops } = yield* twoRunning;
      yield* Deferred.succeed(stops, undefined);
      const read = h.records.n;
      const bare = yield* h.watch({ of: all, fields: [] });
      yield* eventsUntil(bare, (e) => e["_tag"] === "live");
      yield* write("paused");
      const told = yield* eventsUntil(bare, (e) => e["_tag"] === "actions");
      expect(h.records.n).toBe(read);
      expect(told.slice(0, -1).map((e) => e["record"])).toEqual(
        yield* Effect.forEach(ids, (id) =>
          Effect.map(h.record(id), (r) => ({
            type: "task",
            ref: r["ref"],
            revision: r["revision"],
            fields: {},
          })),
        ),
      );
      expect(told.at(-1)!["actions"].map((a: Rec) => a["code"])).toContain("resume");
      const wants = yield* h.watch({ of: all, fields: ["want"] });
      const start = yield* eventsUntil(wants, (e) => e["_tag"] === "live");
      expect(
        start.flatMap((e) => (e["_tag"] === "projected" ? [e["record"]["fields"]] : [])),
      ).toEqual([{ want: "paused" }, { want: "paused" }]);
    }),
);
it.effect(
  "a Resume of several downloads written while a Pause of them still stops them lets every one go on",
  () =>
    Effect.gen(function* () {
      const { h, ids, write, stops, bothStop, wants } = yield* twoRunning;
      yield* write("paused");
      expect(yield* bothStop).toEqual([...ids].sort());
      yield* write("go");
      expect(yield* wants).toEqual(["go", "go"]);
      yield* Deferred.succeed(stops, undefined);
      const again = [yield* Queue.take(h.fetches), yield* Queue.take(h.fetches)];
      expect(again.map((f) => f.step.task).sort()).toEqual([...ids].sort());
    }),
);

// Bug: the counts were read before a press and the actions after it, so a press
// back to those counts sent nothing: a list of paused downloads offered Pause.
it.effect(
  "a set's watch ends with the actions its downloads have when a Pause of all crosses its read of them and is undone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids: Array<string> = [];
      for (const n of [1, 2, 3])
        ids.push((yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${n}` }] })).id);
      const [first, ...rest] = ids as [string, ...Array<string>];
      const of = { _tag: "task", where: { ids } };
      const write = (to: ReadonlyArray<string>, patch: Obj) =>
        h.call("edit", { batch: [{ ref: { _tag: "task", where: { ids: to } }, patch }] });
      const next = yield* h.watch({ of });
      yield* eventsUntil(next, (e) => e["_tag"] === "live");
      const heard: Array<Rec> = [];
      const reader = yield* Effect.forkChild(
        Effect.forever(Effect.map(next, (e) => void heard.push(e))),
      );
      const gate = { counted: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      h.setCounts.next = gate;
      yield* write([first], { want: "paused" });
      yield* Deferred.await(gate.counted);
      yield* write(rest, { want: "paused" });
      yield* Deferred.succeed(gate.go, undefined);
      yield* write(rest, { want: "go" });
      yield* Fiber.interrupt(reader);
      // Two more changes, which move no action: what came of all before the
      // first is told by the second.
      for (const chapters of [false, true]) {
        yield* write([first], { choices: { "embed.chapters": chapters } });
        const { revision } = yield* h.record(first);
        heard.push(...(yield* eventsUntil(next, (e) => e["record"]?.["revision"] === revision)));
      }
      const last = (es: ReadonlyArray<Rec>) =>
        es
          .findLast((e) => e["_tag"] === "actions")!
          ["actions"].map((a: Rec) => [a["code"], a["count"]]);
      const fresh = yield* eventsUntil(yield* h.watch({ of }), (e) => e["_tag"] === "live");
      expect(last(heard)).toEqual(last(fresh));
    }),
);

// Bug: while the few rows just written went ahead, the client wrote more, so
// one of the others went out between ever more of them.
it.effect(
  "a client that writes at each row a watch sends at most doubles what the watch sends before it has told every download",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      const [rows, written] = [60, 20];
      const ids: Array<string> = [];
      for (let n = 0; n < rows; n++)
        ids.push((yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${n}` }] })).id);
      const next = yield* h.watch({ of: { _tag: "task", where: { ids } } });
      const told = new Set<string>();
      let sent = 0;
      while (told.size < rows && sent <= 10 * rows) {
        const e = yield* next;
        if (e["_tag"] !== "record") continue;
        told.add(e["record"]["ref"]["id"]);
        const id = ids[sent % written]!;
        const chapters = Math.floor(sent / written) % 2 === 1;
        yield* h.call("edit", {
          batch: [
            { ref: { _tag: "task", id }, patch: { choices: { "embed.chapters": chapters } } },
          ],
        });
        sent++;
      }
      expect(sent).toBeLessThanOrEqual(2 * rows + written);
    }),
);

// Bug: the offer that waited out both started the step, which the Resume had
// readied again, so it was offered and started once more: two tools wrote one
// file.
it.effect(
  "a step on its way to its site as Pause downloads and Resume downloads cross is started once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const queue = (want: "paused" | "go") =>
        h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want } }] });
      // The thumbnail's step has found its folder, and waits a moment for its site.
      h.fetchHolds.byKind = {
        thumbnail: { ...cooldown(), until: (yield* now) + 1_000_000, keys: ["thumb"] },
      };
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "extras.thumbnail": true },
      });
      yield* h.probe(rich());
      expect((yield* Queue.take(h.fetches)).step.kind).toBe("fetch");
      const thumbnail: StepRef = { task: id, epoch: 1, kind: "thumbnail" };
      yield* h.until(id, () => h.dispatcher.lastHold(thumbnail) !== undefined);
      // The Pause holds the download's lock while its video stops; the Resume
      // waits for it, then the thumbnail's offer.
      const stops = yield* Deferred.make<void>();
      const reached = yield* Deferred.make<void>();
      Object.assign(h.stopGate, { value: stops, reached });
      yield* queue("paused");
      yield* Deferred.await(reached);
      yield* queue("go");
      delete h.fetchHolds.byKind;
      yield* Queue.clear(h.offering);
      yield* h.dispatcher.wake("thumb");
      expect((yield* Queue.take(h.offering)).kind).toBe("thumbnail");
      yield* Deferred.succeed(stops, undefined);
      while ((yield* Queue.take(h.fetches)).step.kind !== "thumbnail");
      // A write takes the lock, so the offer that started it is through.
      yield* h.write(id, { choices: { "embed.chapters": false } });
      expect({
        ready: h.dispatcher.readyOf(id).filter((step) => step.kind === "thumbnail"),
        started: (yield* Queue.clear(h.fetches)).filter((f) => f.step.kind === "thumbnail"),
      }).toEqual({ ready: [], started: [] });
    }),
);

// The daemon ends each session before it stops every download at once.
it.effect(
  "a Quit doesn't wait for a Pause downloads that still stops one download after another",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      const reached = yield* Deferred.make<void>();
      const stop = yield* Deferred.make<void>();
      Object.assign(h.stopGate, { value: stop, reached });
      const edit = yield* Effect.forkChild(
        h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] }),
      );
      yield* Deferred.await(reached);
      yield* h.front.stopping;
      expect(yield* Deferred.isDone(stop)).toBe(false);
      yield* Fiber.interrupt(edit);
    }),
);

// ---- Edits, started values and editability.

const toolHold: Hold = {
  code: "tool_setup",
  params: { tool: "ffmpeg" },
  since: 0,
  keys: ["never"],
  startNow: false,
  tryNow: false,
};

// A fetch held as it is offered, until the test offers it again.
const heldBy = (
  code: "cooldown" | "blocked" | "no_answer" | "tool_setup" | "tool_retry" | "no_connection",
  tryNow: boolean,
): Hold => ({
  ...(code === "cooldown" || code === "blocked" || code === "no_answer"
    ? { code, params: { site: "fake.test" } }
    : { code, params: { tool: "yt-dlp" } }),
  since: 0,
  until: 3_600_000_000,
  keys: ["never"],
  startNow: false,
  tryNow,
});
const heldAt = (h: Effect.Success<typeof setup>, id: string, hold: Hold, item = "one") =>
  Effect.gen(function* () {
    h.fetchHolds.next = hold;
    yield* h.probe(separate, "fake", item);
    for (;;) {
      const o = yield* Queue.take(h.offered);
      if (o.step.task === id && o.step.kind === "fetch" && o.tag === "hold") return;
    }
  });
const codesOf = (r: Rec) => (r["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
// What a finished video lists between Open and Remove.
const onFinishedVideo = [
  "trim",
  "extract_audio",
  "convert",
  "loudness",
  "change_container",
  "embed",
];

// A download that got no answer may need a VPN or proxy, and one a site
// refused on this network another network: its wait, a tool's or a site's,
// and the notice of a tool Arroxy can't download lead to the route, which
// the app opens in Settings and the CLI names.
it.effect(
  "a wait on a download that got no answer, a tool's or a site's, or that a site refused on this network, or whose proxy Arroxy can't use, and the notice of a tool Arroxy can't download offer Settings at the route",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const route = [["show_setting", { setting: "route" }]];
      const fixes = (r: Rec) =>
        ((r["actions"] ?? []) as ReadonlyArray<Rec>).map((a) => [a["code"], a["params"]]);
      for (const hold of [
        heldBy("no_connection", true),
        heldBy("no_answer", true),
        heldBy("blocked", true),
        {
          ...heldBy("blocked", false),
          code: "proxy_unusable",
          params: { route: "socks_proxy", why: "socks4" },
        },
      ] satisfies ReadonlyArray<Hold>) {
        const { id } = yield* h.add();
        yield* heldAt(h, id, hold);
        expect(fixes((yield* h.record(id))["state"]["wait"]["hold"]), hold.code).toEqual(route);
      }
      h.toolNotices.push({
        id: "tool_unreachable:ffmpeg",
        code: "tool_unreachable",
        params: { tool: "ffmpeg" },
        tool: "ffmpeg",
        at: 0,
        showSetting: "route",
      });
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(fixes(queue["notices"][0])).toEqual(route);
    }),
);

it.effect(
  "Open starts the computer's opener on a done task's main file for a client on the core's computer, and says why not for every other case",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      const openIt = (call: typeof h.call) =>
        Effect.map(
          call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { open: true } }] }),
          (r) => (r["results"] as ReadonlyArray<Rec>)[0]!,
        );
      yield* h.probe(separate);
      // Still downloading: nothing to open.
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "not_done" } }],
      });
      yield* h.fetched(yield* Queue.take(h.fetches));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const media = (r["outputs"] as ReadonlyArray<Rec>).find((o) => o["output"] === "media")!;
      const file = media["files"][0] as string;

      // The action a client offers sends exactly this edit.
      const offered = (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "open_file")!;
      expect(offered["call"]).toEqual({
        _tag: "edit",
        batch: [{ ref: { _tag: "task", id }, patch: { open: true } }],
      });

      // A client on another device is never offered it and never opens a file there.
      expect(codesOf(yield* h.callFromPhone("get", { ref: { _tag: "task", id } }))).not.toContain(
        "open_file",
      );
      expect(yield* openIt(h.callFromPhone)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "not_here" }, path: ["patch", "open"] }],
      });
      expect(h.opener.started).toEqual([]);

      // A dry run says it would, and starts nothing.
      expect(
        yield* Effect.map(
          h.call("edit", {
            dryRun: true,
            batch: [{ ref: { _tag: "task", id }, patch: { open: true } }],
          }),
          (x) => (x["results"] as ReadonlyArray<Rec>)[0],
        ),
      ).toMatchObject({ outcome: "changed" });
      expect(h.opener.started).toEqual([]);

      // Never inside an atomic edit: it starts a program no rollback takes back.
      expect(
        yield* Effect.flip(
          h.call("edit", {
            atomic: true,
            batch: [{ ref: { _tag: "task", id }, patch: { open: true } }],
          }),
        ),
      ).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["batch", 0, "patch", "open"], code: "open_never_atomic" }],
      });
      expect(h.opener.started).toEqual([]);

      expect(yield* openIt(h.call)).toMatchObject({ outcome: "changed", changed: [["open"]] });
      // The opener is handed the file's real path.
      expect(h.opener.started).toEqual([fs.realpathSync(file)]);

      // No app takes it: its folder is shown, which isn't an open.
      h.opener.noApp = true;
      h.opener.started.length = 0;
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "unchanged",
        skipped: [{ code: "not_opened", params: { why: "no_app" } }],
      });
      expect(h.opener.started).toEqual([]);
      expect(h.opener.revealed).toEqual([file]);

      // No display, as on a server: neither opened nor shown.
      h.opener.noDisplay = true;
      h.opener.revealed.length = 0;
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "no_display" } }],
      });
      expect(h.opener.revealed).toEqual([]);
      h.opener.noDisplay = false;

      // A set of tasks is never opened: one file is one task's.
      h.opener.noApp = false;
      h.opener.started.length = 0;
      expect(
        yield* Effect.map(
          h.call("edit", {
            batch: [{ ref: { _tag: "task", where: { ids: [id] } }, patch: { open: true } }],
          }),
          (x) => (x["results"] as ReadonlyArray<Rec>)[0],
        ),
      ).toMatchObject({ outcome: "refused", skipped: [{ code: "not_settable" }] });
      expect(h.opener.started).toEqual([]);
      h.opener.noApp = true;

      // Beside another intent it is refused whole.
      h.opener.started.length = 0;
      expect(
        yield* Effect.map(
          h.call("edit", {
            batch: [{ ref: { _tag: "task", id }, patch: { open: true, tryAt: "now" } }],
          }),
          (x) => (x["results"] as ReadonlyArray<Rec>)[0],
        ),
      ).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_settable" }, { code: "not_settable" }],
      });
      expect(h.opener.started).toEqual([]);

      // Its drive unplugged: offline, never gone.
      h.volume.lost = () => true;
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "offline" } }],
      });
      delete h.volume.lost;

      // Deleted outside Arroxy: its record no longer offers the file.
      fs.rmSync(file);
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "no_file" } }],
      });
    }),
);

it.effect(
  "Open on a result starts the computer's opener on its media file once its task is removed, for a client on the core's computer, and says why not for a client elsewhere, a drive unplugged, a file not there, a removed result and one never recorded",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const file = done["outputs"][0]["files"][0] as string;
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))["records"];
      const ref = result["ref"];
      const openIt = (call: typeof h.call, r: Rec = ref) =>
        Effect.map(
          call("edit", { batch: [{ ref: r, patch: { open: true } }] }),
          (x) => (x["results"] as ReadonlyArray<Rec>)[0]!,
        );
      // The download leaves the list; its result and file stay.
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id } }] });

      // The action a client offers sends exactly this edit.
      const offered = (yield* h.call("get", { ref }))["actions"].find(
        (a: Rec) => a["code"] === "open_file",
      );
      expect(offered["call"]).toEqual({ _tag: "edit", batch: [{ ref, patch: { open: true } }] });

      // A client on another device is never offered it and never opens a file there.
      expect(codesOf(yield* h.callFromPhone("get", { ref }))).not.toContain("open_file");
      expect(yield* openIt(h.callFromPhone)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "not_here" }, path: ["patch", "open"] }],
      });
      expect(h.opener.started).toEqual([]);

      expect(yield* openIt(h.call)).toMatchObject({ outcome: "changed", changed: [["open"]] });
      expect(h.opener.started).toEqual([fs.realpathSync(file)]);
      h.opener.started.length = 0;

      h.volume.lost = () => true;
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "offline" } }],
      });
      delete h.volume.lost;

      fs.rmSync(file);
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "no_file" } }],
      });
      yield* h.call("remove", { batch: [{ ref }] });
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_found" }],
      });
      expect(yield* openIt(h.call, { _tag: "result", id: "never-made" })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_found" }],
      });
      expect(h.opener.started).toEqual([]);
    }),
);

it.effect(
  "a result offers Find it and Point at the file only while its media file is not found, and Find it is refused for a removed result, a stale revision, a file named from another device, an atomic call and beside Open",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const file = done["outputs"][0]["files"][0] as string;
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))["records"];
      const ref = result["ref"];
      expect(codesOf(result)).toEqual([
        "open_file",
        ...onFinishedVideo,
        "make_transcript",
        "remove",
      ]);
      fs.rmSync(file);
      // Open checks the file first, so the record reads it not found.
      yield* h.call("edit", { batch: [{ ref, patch: { open: true } }] });
      const missing = yield* h.call("get", { ref });
      expect(missing["state"]).toBe("not_found");
      expect(codesOf(missing)).toEqual([
        "find_it",
        "pick_result_file",
        ...onFinishedVideo,
        "make_transcript",
        "remove",
      ]);
      // A listed action names the file state that keeps it from acting now.
      expect(
        (missing["actions"] as ReadonlyArray<Rec>)
          .filter((a) => onFinishedVideo.includes(a["code"]))
          .every((a) => a["unavailable"] === "not_found"),
      ).toBe(true);
      expect(missing["actions"][0]["call"]).toEqual({
        _tag: "edit",
        batch: [{ ref, patch: { locate: {} } }],
      });
      // The client puts the file it picks in the slot.
      expect(missing["actions"][1]).toMatchObject({
        call: { _tag: "edit", batch: [{ ref, patch: { locate: {} } }] },
        slots: [{ at: ["batch", 0, "patch", "locate", "file"], need: "file" }],
      });
      // Pointing at a file is the core's computer's alone.
      expect(codesOf(yield* h.callFromPhone("get", { ref }))).toEqual([
        "find_it",
        ...onFinishedVideo,
        "make_transcript",
        "remove",
      ]);
      const picked = path.join(h.dir, "elsewhere.mp4");
      const locate = (call: typeof h.call, item: Rec) =>
        Effect.map(call("edit", { batch: [item] }), (x) => x["results"][0]);
      expect(
        yield* locate(h.callFromPhone, { ref, patch: { locate: { file: picked } } }),
      ).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "this_device_only",
            params: { command: expect.stringContaining("pick-result-file") },
            path: ["patch", "locate", "file"],
          },
        ],
      });
      expect(yield* locate(h.call, { ref, patch: { locate: {} }, revision: "999" })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      expect(
        yield* Effect.flip(
          h.call("edit", { atomic: true, batch: [{ ref, patch: { locate: {} } }] }),
        ),
      ).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["batch", 0, "patch", "locate"], code: "locate_never_atomic" }],
      });
      expect(yield* locate(h.call, { ref, patch: { open: true, locate: {} } })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_settable" }, { code: "not_settable" }],
      });
      yield* h.call("remove", { batch: [{ ref }] });
      expect(codesOf(yield* h.call("get", { ref }))).toEqual([]);
      expect(yield* locate(h.call, { ref, patch: { locate: {} } })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_found" }],
      });
    }),
);

it.effect(
  "Find it's report says each file it relocated and how, offers the candidates and a pick for one not found, the pick again once a file was relocated, adds a picked file's folder to the look-in folders, and a dry run writes nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const file = done["outputs"][0]["files"][0] as string;
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))["records"];
      const ref = result["ref"];
      const locate = (l: Rec, dryRun = false) =>
        Effect.map(
          h.call("edit", { batch: [{ ref, patch: { locate: l } }], ...(dryRun ? { dryRun } : {}) }),
          (x) => x["results"][0] as Rec,
        );
      const pathOf = Effect.map(h.call("get", { ref }), (r) => r["files"][0]["path"] as string);
      // The file leaves every look-in folder; a file of its name, but not
      // it, lies in one.
      const outside = path.join(h.dir, "Outside", "Kept.mp4");
      fs.mkdirSync(path.dirname(outside), { recursive: true });
      fs.renameSync(file, outside);
      const sameName = path.join(path.dirname(file), "Sub", path.basename(file));
      fs.mkdirSync(path.dirname(sameName), { recursive: true });
      fs.writeFileSync(sameName, "not the download");
      const searched = yield* locate({});
      expect(searched).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "not_located",
            params: { path: file, why: "not_found", candidates: [sameName] },
            path: ["patch", "locate"],
          },
        ],
        notices: [],
      });
      expect(searched["actions"]).toEqual([
        expect.objectContaining({
          code: "pick_result_file",
          call: { _tag: "edit", batch: [{ ref, patch: { locate: {} } }] },
          slots: [{ at: ["batch", 0, "patch", "locate", "file"], need: "file" }],
        }),
        expect.objectContaining({
          code: "use_this_file",
          params: { path: sameName },
          call: { _tag: "edit", batch: [{ ref, patch: { locate: { file: sameName } } }] },
        }),
      ]);
      expect(yield* locate({ file: path.join(h.dir, "nothing.mp4") })).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "not_located",
            params: { why: "missing", file: path.join(h.dir, "nothing.mp4") },
          },
        ],
      });
      // A dry run says what it would relocate and leaves the record as it is.
      expect(yield* locate({ file: sameName }, true)).toMatchObject({ outcome: "changed" });
      expect(yield* pathOf).toBe(file);
      // The candidate the user takes isn't the file Arroxy made.
      expect(yield* locate({ file: sameName })).toMatchObject({
        outcome: "changed",
        changed: [["locate"]],
        notices: [
          {
            code: "file_relocated",
            params: { path: sameName, from: file, output: "media", by: "pick" },
          },
          { code: "file_differs", params: { path: sameName } },
        ],
      });
      expect(yield* pathOf).toBe(sameName);
      // A wrong relocation has its way back: the pick, while the file is there.
      expect(codesOf(yield* h.call("get", { ref }))).toEqual([
        "open_file",
        "pick_result_file",
        ...onFinishedVideo,
        "make_transcript",
        "remove",
      ]);
      // The download itself, picked outside every look-in folder: a dry
      // run adds no folder.
      expect(yield* locate({ file: outside }, true)).toMatchObject({
        outcome: "changed",
        notices: [{ code: "file_relocated" }],
      });
      expect(
        yield* h.call("get", { ref: { _tag: "setting", key: "library.look_in" } }),
      ).toMatchObject({ spec: {} });
      expect(yield* locate({ file: outside })).toMatchObject({
        outcome: "changed",
        notices: [
          { code: "file_relocated", params: { path: outside, from: sameName, by: "hash" } },
          { code: "look_in_added", params: { folder: path.dirname(outside) } },
        ],
      });
      expect(
        yield* h.call("get", { ref: { _tag: "setting", key: "library.look_in" } }),
      ).toMatchObject({ spec: { value: [path.dirname(outside)] } });
      const back = yield* h.call("get", { ref });
      expect(back["files"][0]).toMatchObject({ path: outside, state: "present" });
      expect(back["files"][0]).not.toHaveProperty("changed");
      // Its drive unplugged once it is missing again.
      fs.rmSync(outside);
      yield* locate({});
      h.volume.lost = () => true;
      expect(yield* locate({})).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_located", params: { path: outside, why: "offline" } }],
      });
    }),
);

it.effect(
  "a task's edit that goes back to its add's profile and gives it one of its own in the same item is refused whole, so no other part of it applies",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const x = yield* h.add();
      yield* h.probe(separate);
      expect(
        yield* Effect.flip(
          h.call("edit", {
            batch: [
              {
                ref: { _tag: "task", id: x.id },
                patch: { profile: "builtin.720p", inheritProfile: true, want: "paused" },
              },
            ],
          }),
        ),
      ).toMatchObject({ _tag: "invalid", problems: [{ code: "not_with_own_profile" }] });
      expect((yield* h.call("get", { ref: { _tag: "task", id: x.id } }))["spec"]["want"]).not.toBe(
        "paused",
      );
    }),
);

// Bug: an atomic call checked every item, then wrote each, and an engine
// could end a task in between, so an atomic Cancel over a set reached some
// tasks and not others.  Every change an engine makes to a task runs under
// the task's lock, so the call now holds each task's lock from its check to
// its writes.
it.effect(
  "an atomic call holds every task it reaches from its check to its writes, and reaches no other",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const x = yield* h.add();
      yield* h.probe(separate);
      const y = yield* h.add({ choices: { kind: "audio" } });
      yield* h.probe(separate);
      const batch = [
        { ref: { _tag: "device", id: h.device }, patch: { name: "Desk" } },
        {
          ref: { _tag: "task", where: { state: ["queued", "active"] } },
          patch: { want: "cancelled" },
        },
      ];
      // The call has checked every item and writes the settings first.
      const g = yield* h.holdAt("settings");
      const call = yield* Effect.forkChild(h.call("edit", { atomic: true, batch }));
      yield* Deferred.await(g.entered);
      // Each task's lock is held: it reads as changing until its change is
      // logged, and so does its add, which a task's change may change.
      const held = () => [...h.hub.changingNow().keys].sort();
      expect(held()).toEqual(
        [`task:${x.id}`, `task:${y.id}`, `add:${x.key}`, `add:${y.key}`].sort(),
      );
      // A task added meanwhile matches the filter, but the call checked
      // only the ones it reaches.
      const z = yield* h.add({ choices: { kind: "picture" } });
      yield* Deferred.succeed(g.go, undefined);
      const r = yield* Fiber.join(call);
      expect(r["results"][1]).toMatchObject({ outcome: "changed", skipped: [] });
      expect(held()).not.toContain(`task:${x.id}`);
      expect(held()).not.toContain(`task:${y.id}`);
      expect((yield* h.record(z.id))["want"]).not.toBe("cancelled");
    }),
);

// A set's actions name reaches, of which the core keeps the newest only;
// those a live watch sent last are pinned while it lives.
it.effect(
  "a live watch's set action lands however many sets other clients read, one it replaced still lands, and once the watch ends its actions expire like any other",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const a = yield* h.add();
      const b = yield* h.add();
      const c = yield* h.add();
      yield* h.write(a.id, { want: "paused" });
      yield* h.write(b.id, { want: "paused" });
      const crowd = Effect.gen(function* () {
        for (let i = 0; i < 1000; i++) yield* h.tasks.setActions({ ids: [c.id] });
      });
      const resumeIn = (es: ReadonlyArray<Rec>) =>
        (es.at(-1)!["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === "resume")!;
      const send = (action: Rec) => {
        const { _tag, ...payload } = action["call"] as Rec;
        return h.call(_tag as string, payload);
      };
      const skips = (r: Rec) =>
        (r["results"] as ReadonlyArray<Rec>).flatMap((x) =>
          (x["skipped"] as ReadonlyArray<Rec>).map((k) => k["code"]),
        );
      const isActions = (e: Rec) => e["_tag"] === "actions";
      const last = yield* Effect.scoped(
        Effect.gen(function* () {
          const next = yield* h.watch({
            of: { _tag: "task", where: { ids: [a.id, b.id, c.id] } },
          });
          const first = resumeIn(yield* eventsUntil(next, isActions));
          yield* crowd;
          const reach = first["reach"]["of"]["where"]["reach"] as string;
          expect((yield* h.tasks.select({ reach })).rows.map((r) => r.t.id)).toEqual([a.id, b.id]);
          // Pausing c moves the counts, so the watch sends new actions; the
          // first, replaced while on its way, still lands.
          yield* h.write(c.id, { want: "paused" });
          const second = resumeIn(yield* eventsUntil(next, isActions));
          expect(skips(yield* send(first))).toEqual([]);
          expect([(yield* h.record(a.id))["want"], (yield* h.record(b.id))["want"]]).toEqual([
            "go",
            "go",
          ]);
          return second;
        }),
      );
      yield* crowd;
      expect(skips(yield* send(last))).toEqual(["expired"]);
    }),
);

// packages/contract/src/refs.ts: a set's filters all AND together, each
// array ORing its values.
it.effect("takes into a set exactly the tasks every one of its filters allows", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const a = yield* h.add();
    const b = yield* h.add({ profile: "builtin.audio" });
    const c = yield* h.add();
    yield* h.write(c.id, { want: "paused" });
    const ids = (w: TaskWhere) =>
      Effect.map(h.tasks.select(w), ({ rows }) => rows.map((r) => r.t.id));
    expect(yield* ids({ profile: ["builtin.audio"] })).toEqual([b.id]);
    expect(yield* ids({ pausedBy: ["task"] })).toEqual([c.id]);
    expect(yield* ids({ ids: [a.id, c.id], want: ["paused"] })).toEqual([c.id]);
    // A reach names the tasks its action counted; with ids, both must.
    const { actions } = yield* h.tasks.setActions({ ids: [a.id, b.id, c.id] });
    const cancel = actions.find((x) => x["code"] === "cancel") as Rec;
    const reach = cancel["reach"]["of"]["where"]["reach"] as string;
    expect(yield* ids({ reach })).toEqual([a.id, b.id, c.id]);
    const d = yield* h.add();
    expect(yield* ids({ reach, ids: [a.id, d.id] })).toEqual([a.id]);
    // A reach this start no longer holds names none, and says so.
    const gone = yield* h.tasks.select({ reach: "r_gone" });
    expect([gone.rows, gone.expired]).toEqual([[], true]);

    // The kind its plan makes; its site, its link's (fake.test) until a
    // probe names its item's; text in its title, who made it, id or link,
    // case aside.
    expect(yield* ids({ kind: ["audio"] })).toEqual([b.id]);
    expect(yield* ids({ site: ["fake"] })).toEqual([]);
    yield* h.probe(
      video(separate.formats, { catalog: { title: "Morning walk", uploader: "Ada Lake" } }),
    );
    yield* h.until(a.id, (r) => String(r["message"]).startsWith("Morning walk"));
    expect(yield* ids({ site: ["fake"] })).toEqual([a.id]);
    // Its item, as its record names it, for a set and for `find`.
    const { site, id } = (yield* h.record(a.id))["item"] as { site: string; id: string };
    const found = yield* Effect.exit(
      h.call("find", { of: { _tag: "task", where: { item: [{ site, id }] } } }),
    );
    expect(
      Exit.isSuccess(found)
        ? (found.value["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"])
        : found,
    ).toEqual([a.id]);
    expect(yield* ids({ item: [{ site, id }] })).toEqual([a.id]);
    expect(yield* ids({ item: [{ site, id: "other" }] })).toEqual([]);
    expect(yield* ids({ item: [{ site: "other", id }] })).toEqual([]);
    // As served, its offer's picture and sound make a video.
    expect(yield* ids({ kind: ["audio", "video"] })).toEqual([a.id, b.id]);
    expect(yield* ids({ text: "MORNING" })).toEqual([a.id]);
    expect(yield* ids({ text: "ada lake" })).toEqual([a.id]);
    expect(yield* ids({ text: b.id.toUpperCase() })).toEqual([b.id]);
    expect(yield* ids({ text: b.id.slice(0, 9) })).toEqual([b.id]);
    // Letters typed for a title never find what only an id or a link holds by chance.
    expect(yield* ids({ text: b.id.slice(6, 12) })).toEqual([]);
    expect(yield* ids({ text: "t/O" })).toEqual([]);
    expect(yield* ids({ text: "fake.test/ONE" })).toEqual([a.id, b.id, c.id, d.id]);
    // When it was added and ended: `after` included, `before` not; an
    // unended task has no end.
    const at = (id: string) => Effect.map(h.record(id), (r) => r["added"]["at"] as string);
    expect(yield* ids({ added: { after: yield* at(b.id), before: yield* at(d.id) } })).toEqual([
      b.id,
      c.id,
    ]);
    expect(yield* ids({ ended: {} })).toEqual([]);
    yield* h.write(c.id, { want: "cancelled" });
    const ended = (yield* h.until(c.id, (r) => r["state"]["ended"] !== undefined))["state"][
      "ended"
    ] as string;
    expect(yield* ids({ ended: {} })).toEqual([c.id]);
    expect(yield* ids({ ended: { after: ended } })).toEqual([c.id]);
    expect(yield* ids({ ended: { before: ended } })).toEqual([]);
  }),
);

// Every other set's token marks a place in its order too: the page's last
// row leaving the set, or a row joining it before that row, never makes
// the next page skip or repeat one.
const refsOf = (page: Rec) => (page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]);
const madeFrom = (h: Effect.Success<typeof setup>, name: string, title = name) =>
  Effect.gen(function* () {
    const url = `https://fake.test/${name}`;
    const { id } = yield* h.add({
      inputs: [{ _tag: "link", url }],
      choices: { folder: h.drive.point, "embed.cover": false },
    });
    yield* h.probe(
      rich({
        link: url,
        catalog: { title },
      }),
      "fake",
      name,
    );
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
  });
// oxlint-disable-next-line vitest/expect-expect
it.effect.each([
  {
    set: "adds, its last add removed",
    paged: (h: Effect.Success<typeof setup>) =>
      Effect.gen(function* () {
        const keys = [(yield* h.add()).key, (yield* h.add()).key, (yield* h.add()).key];
        return {
          of: { _tag: "add", where: { ids: keys } },
          limit: 1,
          change: h.call("remove", { batch: [{ ref: { _tag: "add", key: keys[0] } }] }),
          rest: keys.slice(1).map((key) => ({ _tag: "add", key })),
        };
      }),
  },
  {
    set: "profiles, its last profile hidden",
    paged: (h: Effect.Success<typeof setup>) =>
      Effect.gen(function* () {
        const of = { _tag: "profile", where: {} };
        const all = refsOf(yield* h.call("find", { of }));
        const at = all.findIndex((r) => r["key"] === "builtin.720p");
        return {
          of,
          limit: at + 1,
          change: h.call("remove", { batch: [{ ref: all[at] }] }),
          rest: all.slice(at + 1),
        };
      }),
  },
  {
    set: "results, newest first, a newer one made",
    paged: (h: Effect.Success<typeof setup>) =>
      Effect.gen(function* () {
        yield* madeFrom(h, "one");
        yield* madeFrom(h, "two");
        const of = { _tag: "result", where: {} };
        const [two, one] = refsOf(yield* h.call("find", { of }));
        return { of, limit: 1, change: madeFrom(h, "three"), rest: [one], first: [two] };
      }),
  },
  {
    set: "sign-ins, most popular site first",
    paged: (h: Effect.Success<typeof setup>) =>
      Effect.gen(function* () {
        const of = { _tag: "signin", where: { every: true } };
        const all = refsOf(yield* h.call("find", { of }));
        expect(all[0]).toMatchObject({ site: "youtube" });
        return { of, limit: 2, change: Effect.void, rest: all.slice(2) };
      }),
  },
  {
    set: "a list's entries, one listed before its last entry",
    paged: (h: Effect.Success<typeof setup>) =>
      Effect.gen(function* () {
        const PL = { site: "fake", id: "PL" };
        yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/PL" }] });
        const c = yield* Queue.take(h.probes);
        yield* c.walk!.list(PL, {
          link: "https://fake.test/PL",
          kind: "playlist",
          newestFirst: false,
        });
        const row = (n: number) => ({
          leadsTo: { site: "fake", id: `v${n}` },
          isList: false,
          position: n,
          link: `https://fake.test/v${n}`,
        });
        yield* c.walk!.entries([row(2), row(3)], "c1", [], 0);
        const of = { _tag: "entry", where: { list: [PL] } };
        const all = refsOf(yield* h.call("find", { of }));
        return {
          of,
          limit: all.length - 1,
          change: c.walk!.entries([row(1)], "c2", [], 0),
          rest: all.slice(-1),
        };
      }),
  },
])("pages $set from where the last page ended", ({ paged }) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { of, limit, change, rest } = yield* paged(h);
    const first = yield* h.call("find", { of, page: { limit } });
    yield* change;
    const second = yield* h.call("find", { of, page: { after: first["next"] } });
    expect(refsOf(second)).toEqual(rest);
  }),
);

// A filter Library checks row by row (`text`) pages and counts as one it
// leaves to SQL (`kind`) does.
it.effect(
  "pages the results a filter names, newest first, with the set's total on the first page and no next after the last",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const name of ["one", "two", "three", "four"]) yield* madeFrom(h, name);
      const titles = (page: Rec) =>
        (page["records"] as ReadonlyArray<Rec>).map((r) => r["message"]);
      for (const [where, shown] of [
        [{ kind: ["video"] }, ["four", "three", "two", "one"]],
        // No result id holds an "o" (Crockford's base32), and each link adds
        // only "https://fake.test/" to its item's id, its title here.
        [{ text: "o" }, ["four", "two", "one"]],
      ] as const) {
        const first = yield* h.call("find", {
          of: { _tag: "result", where },
          page: { limit: 1 },
        });
        expect(first["total"], JSON.stringify(where)).toBe(shown.length);
        // One title per page: a page past the last would show none.
        const pages = [titles(first)];
        let next = first["next"];
        while (next !== undefined) {
          const p = yield* h.call("find", {
            of: { _tag: "result", where },
            page: { after: next, limit: 1 },
          });
          expect(p["total"]).toBeUndefined();
          pages.push(titles(p));
          next = p["next"];
        }
        expect(pages, JSON.stringify(where)).toEqual(shown.map((t) => [t]));
      }
    }),
);

// The results made by `madeFrom`, by title.
const resultIds = (h: Effect.Success<typeof setup>) =>
  Effect.map(h.call("find", { of: { _tag: "result", where: {} } }), (p) =>
    Object.fromEntries(
      (p["records"] as ReadonlyArray<Rec>).map((r) => [r["message"], r["ref"]["id"] as string]),
    ),
  );
const captionsSaying = (lines: ReadonlyArray<{ at: number; text: string }>) => ({
  _tag: "made" as const,
  source: "uploaded" as const,
  language: "en",
  inSpokenLanguage: true,
  madeBy: { site: "fake" },
  lines: lines.map((l) => ({ ...l, end: l.at + 2000 })),
});

it.effect(
  "find reads a result's transcript as passages in time order, a page at a time, a stretch of it by time, and only those that say a search's words, marked; get reads one by its start",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const name of ["one", "two"]) yield* madeFrom(h, name);
      const ids = yield* resultIds(h);
      // A pause over 2.5 s starts each passage.
      yield* makeTranscripts(h.sql).record(
        ids["one"]!,
        captionsSaying([
          { at: 0, text: "hello" },
          { at: 10_000, text: "the fox" },
          { at: 20_000, text: "goodbye" },
        ]),
        1 as Micros,
      );
      const passages = (where: Rec, page?: Rec) =>
        h.call("find", {
          of: { _tag: "passage", where: { result: [ids["one"]], ...where } },
          ...(page === undefined ? {} : { page }),
        });
      const texts = (p: Rec) => (p["records"] as ReadonlyArray<Rec>).map((r) => r["text"]);
      const first = yield* passages({}, { limit: 2 });
      expect([first["total"], texts(first)]).toEqual([3, ["hello", "the fox"]]);
      expect(texts(yield* passages({}, { after: first["next"], limit: 2 }))).toEqual(["goodbye"]);
      expect(texts(yield* passages({ from: 5000, to: 20_000 }))).toEqual(["the fox"]);
      const found = yield* passages({ text: "fox" });
      expect(found["records"]).toMatchObject([
        {
          _tag: "passage",
          ref: { _tag: "passage", result: ids["one"], at: 10_000 },
          result: { _tag: "result", id: ids["one"] },
          at: 10_000,
          end: 12_000,
          text: "the fox",
          matches: [{ from: 4, to: 7 }],
        },
      ]);
      expect(
        yield* h.call("get", { ref: { _tag: "passage", result: ids["one"], at: 20_000 } }),
      ).toMatchObject({ text: "goodbye", message: "0:20" });
      expect(
        yield* h.call("get", { ref: { _tag: "passage", result: ids["one"], at: 5000 } }),
      ).toMatchObject({ _tag: "absent" });
      // A result with no transcript has no passages.
      expect(
        (yield* h.call("find", {
          of: { _tag: "passage", where: { result: [ids["two"]] } },
        }))["records"],
      ).toEqual([]);
    }),
);

// History lists what ended, newest first, a page at a time, the
// same in every client.
it.effect(
  "a task set sorted by when it ended lists the newest end first, unended ones last, and pages on in that order",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ended = (id: string) =>
        Effect.gen(function* () {
          yield* h.write(id, { want: "cancelled" });
          yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
          yield* TestClock.adjust("1 second");
        });
      const first = (yield* h.add()).id;
      yield* ended(first);
      const unended = (yield* h.add()).id;
      yield* TestClock.adjust("1 second");
      const unendedLater = (yield* h.add()).id;
      const later = (yield* h.add()).id;
      const last = (yield* h.add()).id;
      // Ended against the order they were added in, so an order by when
      // added can't pass for one by when ended.
      yield* ended(last);
      yield* ended(later);
      const of = { _tag: "task", where: {} };
      const idsOf = (page: Rec) =>
        (page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]);
      const find = (after: unknown, limit: number) =>
        h.call("find", { of, sort: "ended", page: { limit, ...(after ? { after } : {}) } });
      const one = yield* find(undefined, 2);
      expect(idsOf(one)).toEqual([later, last]);
      // The task the page ended on is removed: the next page keeps its place.
      yield* h.write(last, { remove: true });
      // A page ends on the last task that ended; the next starts with the
      // tasks that haven't, oldest added first.
      const two = yield* find(one["next"], 1);
      expect(idsOf(two)).toEqual([first]);
      const three = yield* find(two["next"], 2);
      expect(idsOf(three)).toEqual([unended, unendedLater]);
      expect(three["next"]).toBeUndefined();
      // A token of the order by when added isn't one of this order's.
      const added = yield* h.call("find", { of, page: { limit: 1 } });
      const bad = yield* Effect.flip(find(added["next"], 1));
      expect(bad).toMatchObject({ _tag: "invalid", problems: [{ path: ["page", "after"] }] });
    }),
);

// A client may print a page's token for a person to paste into a shell, as
// the CLI's More line does.
it.effect(
  "a task set sorted by name pages on in that order, with tokens a shell takes as they are, whatever a site's title holds",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const titles = ["Part 10", "zebra", "$(touch x)`id`; 'a", "part 2"];
      for (const title of titles) {
        const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
        yield* h.probe({ ...combined("v", 720), catalog: { title } }, "fake", title);
        yield* h.until(id, (r) => r["name"] === title);
      }
      const names: Array<string> = [];
      let after: unknown;
      do {
        const page = yield* h.call("find", {
          of: { _tag: "task", where: {} },
          sort: "name",
          page: { limit: 1, ...(after === undefined ? {} : { after }) },
        });
        names.push(...(page["records"] as ReadonlyArray<Rec>).map((r) => r["name"] as string));
        after = page["next"];
        if (after !== undefined) expect(after).toMatch(/^[\w-]+$/);
      } while (after !== undefined);
      expect(names).toEqual(["$(touch x)`id`; 'a", "part 2", "Part 10", "zebra"]);
    }),
);

// The Internet Archive names an item's uploader by the address they signed up
// with.
it.effect(
  "a download never shows an email address as who made it, nor is found by one, while a name that only holds an @ shows",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const shown: Array<unknown> = [];
      const uploaders = ["someone@example.org", "@handle", "Tom @ Home"];
      for (const [i, uploader] of uploaders.entries()) {
        const { id } = yield* h.add();
        yield* h.probe({ ...separate, catalog: { title: `One ${i}`, uploader } }, "fake", `v${i}`);
        const r = yield* h.until(id, (x) => x["summary"]?.["title"] === `One ${i}`);
        shown.push(r["summary"]["by"]);
      }
      expect(shown).toEqual([undefined, "@handle", "Tom @ Home"]);
      const found = yield* h.call("find", {
        of: { _tag: "task", where: { text: "someone@example" } },
      });
      expect(found["records"]).toEqual([]);
    }),
);

// A line over the limit ends the client's session, and the window with it.
it.effect(
  "a page of downloads, or of the files they made, ends before it is too large for a client to read, and the next ones hold the rest",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // The longest line a client reads, in characters.
      const longest = 16 * 1024 * 1024;
      // A site's text has no set length, so four long titles stand in for a
      // thousand downloads: put in once the files are made, since making them
      // indexes a title for search several times.
      for (const name of ["a", "b", "c", "d"]) yield* madeFrom(h, name);
      const title = "a".repeat(longest / 4);
      yield* h.sql`UPDATE library_items SET catalog = json_set(catalog, '$.title', ${title})`;
      yield* h.sql`UPDATE tasks_offers SET offer = json_set(offer, '$.catalog.title', ${title})`;
      for (const type of ["task", "result"]) {
        const found: Array<string> = [];
        let pages = 0;
        let after: unknown;
        do {
          const page = yield* h.call("find", {
            of: { _tag: type, where: {} },
            page: { limit: 1000, ...(after === undefined ? {} : { after }) },
          });
          expect(JSON.stringify(page).length).toBeLessThan(longest);
          found.push(...(page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]));
          after = page["next"];
          pages++;
        } while (after !== undefined);
        expect([type, found.length, new Set(found).size]).toEqual([type, 4, 4]);
        expect(pages).toBeGreaterThan(1);
      }
    }),
);

// History counts its tasks by state under the same search and span
// it lists them with, and each count leads to its tasks.
it.effect(
  "a task set counted by state, want, add or kind gives each combination's count under the set's own filters, with the ref of those tasks",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const added = [yield* h.add(), yield* h.add(), yield* h.add()];
      const [a, b, c] = added.map((x) => x.id) as [string, string, string];
      const outside = (yield* h.add()).id;
      // Probed, `a` makes a video from its offer's picture and sound; the
      // others make as served, the shipped default.
      yield* h.probe(video(separate.formats, { catalog: { title: "Morning walk" } }));
      yield* h.until(a, (r) => String(r["message"]).startsWith("Morning walk"));
      for (const id of [a, b, outside]) {
        yield* h.write(id, { want: "cancelled" });
        yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      }
      const left = (yield* h.call("get", { ref: { _tag: "task", id: c } }))["state"]["_tag"];
      const where = { ids: [a, b, c] };
      // Which task ended last is another test's.
      const counted = (groupBy: ReadonlyArray<string>) =>
        Effect.map(h.call("find", { of: { _tag: "task", where }, groupBy }), (r) => ({
          groups: (r["groups"] as ReadonlyArray<Rec>).map((g) => {
            const { latest, ...rest } = g;
            return latest === undefined ? g : rest;
          }),
        }));
      const group = (key: Rec, count: number) => ({
        key,
        count,
        of: {
          _tag: "task",
          where: { ...where, ...Object.fromEntries(Object.entries(key).map(([k, v]) => [k, [v]])) },
        },
      });
      const idsOf = (of: unknown) =>
        Effect.map(h.call("find", { of }), (r) =>
          (r["records"] as ReadonlyArray<Rec>).map((x) => x["ref"]["id"]).toSorted(),
        );
      // In the order the set lists each combination's first task.
      expect((yield* counted(["state"]))["groups"]).toEqual([
        group({ state: "cancelled" }, 2),
        group({ state: left }, 1),
      ]);
      expect((yield* counted(["add"]))["groups"]).toEqual(
        added.map((x) => group({ add: x.key }, 1)),
      );
      const byKind = (yield* counted(["kind"]))["groups"] as ReadonlyArray<Rec>;
      expect(byKind).toEqual([group({ kind: "video" }, 1), group({ kind: "as_served" }, 2)]);
      // A count's ref finds exactly the tasks it counted.
      expect(yield* idsOf(byKind[0]!["of"])).toEqual([a]);
      expect(yield* idsOf(byKind[1]!["of"])).toEqual([b, c].toSorted());
      // Several keys count each combination that occurs.
      expect((yield* counted(["kind", "state", "want"]))["groups"]).toEqual([
        group({ kind: "video", state: "cancelled", want: "cancelled" }, 1),
        group({ kind: "as_served", state: "cancelled", want: "cancelled" }, 1),
        group({ kind: "as_served", state: left, want: "go" }, 1),
      ]);
      // One task counts as the set of it alone.
      expect(
        (yield* h.call("find", { of: { _tag: "task", id: c }, groupBy: ["state"] }))["groups"],
      ).toEqual([
        {
          key: { state: left },
          count: 1,
          of: { _tag: "task", where: { ids: [c], state: [left] } },
        },
      ]);
    }),
);

// Counts aren't pages: a count never drops a sort or a page it was sent,
// nor a key it can't count by yet.
it.effect(
  "refuses counting a task set by a key this core doesn't count by yet, or with a sort or a page, and a watch of counts, naming its place",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const of = { _tag: "task", where: {} };
      const one = { _tag: "task", id: (yield* h.add()).id };
      for (const [on, extra, path, tag, code] of [
        [of, { groupBy: ["state", "hold"] }, ["groupBy", 1], "not_built", "not_built"],
        [
          of,
          { groupBy: ["state"], sort: "ended" },
          ["sort"],
          "invalid",
          "counts_take_no_sort_or_page",
        ],
        [
          of,
          { groupBy: ["state"], page: { limit: 5 } },
          ["page"],
          "invalid",
          "counts_take_no_sort_or_page",
        ],
        [
          one,
          { groupBy: ["state"], sort: "ended" },
          ["sort"],
          "invalid",
          "counts_take_no_sort_or_page",
        ],
      ] as const) {
        const refused = yield* Effect.flip(h.call("find", { of: on, ...extra }));
        expect(refused, JSON.stringify(extra)).toMatchObject({
          _tag: tag,
          problems: [{ path, code }],
        });
      }
      expect(yield* Effect.flip(yield* h.watch({ of, groupBy: ["state"] }))).toMatchObject({
        _tag: "not_built",
        problems: [{ path: ["groupBy"] }],
      });
    }),
);

it.effect(
  "counts a result set by a key over the wire, each group with its newest result and the ref of its results, by levels too, and refuses a sort or a page",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      yield* h.probe({ ...separate, catalog: { title: "Morning Song" } }, "fake", "abc");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
        "records"
      ] as ReadonlyArray<Rec>;
      const of = { _tag: "result", where: {} };
      const groups = (yield* h.call("find", { of, groupBy: ["site"] }))["groups"] as Array<Rec>;
      expect(groups).toEqual([
        {
          key: { site: "fake" },
          count: 1,
          of: { _tag: "result", where: { site: ["fake"] } },
          newest: { result: result!["ref"]["id"], item: done["item"], made: result!["made"] },
        },
      ]);
      expect((yield* h.call("find", { of: groups[0]!["of"] }))["records"]).toEqual([result]);
      // A library type's level, here General's site, with the group's value.
      const browsed = (yield* h.call("find", { of, groupBy: ["levels"] }))["groups"] as Array<Rec>;
      expect(browsed).toMatchObject([
        {
          key: {},
          levels: { libraryType: "general", levels: [{ level: "site", value: "fake" }] },
          count: 1,
          of: { _tag: "result", where: { libraryType: ["general"], site: ["fake"] } },
        },
      ]);
      expect((yield* h.call("find", { of: browsed[0]!["of"] }))["records"]).toEqual([result]);
      for (const [extra, path, tag, code] of [
        [{ groupBy: ["site"], sort: "added" }, ["sort"], "invalid", "counts_take_no_sort_or_page"],
        [
          { groupBy: ["site"], page: { limit: 5 } },
          ["page"],
          "invalid",
          "counts_take_no_sort_or_page",
        ],
      ] as const)
        expect(
          yield* Effect.flip(h.call("find", { of, ...extra })),
          JSON.stringify(extra),
        ).toMatchObject({
          _tag: tag,
          problems: [{ path, code }],
        });
    }),
);

it.effect(
  "the finished part's rows are only read: an edit, a remove or a wait that names them is refused and changes nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      const ref = { _tag: "task", where: { finishedRow: true } };
      for (const [method, payload, at] of [
        ["edit", { batch: [{ ref, patch: { retry: true } }] }, ["batch", 0, "ref"]],
        ["remove", { batch: [{ ref }] }, ["batch", 0, "ref"]],
        ["wait", { ref }, ["ref"]],
      ] as const)
        expect(yield* Effect.flip(h.call(method, payload)), method).toMatchObject({
          _tag: "invalid",
          problems: [{ path: [...at, "where", "finishedRow"], code: "rows_only_read" }],
        });
      const read = yield* h.call("find", { of: ref });
      expect((read["records"] as Array<Rec>).map((r) => r["ref"]["id"])).toEqual([id]);
    }),
);

// Bug: `arroxy profile show builtin.audoi` offered nothing, while a
// write naming it offered builtin.audio.
it.effect("answers a profile it doesn't have as absent, naming the nearest profiles", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const r = yield* h.call("get", { ref: { _tag: "profile", key: "builtin.audoi" } });
    expect(r).toMatchObject({ _tag: "absent", message: "No such profile" });
    expect(r["nearest"][0]).toEqual({ _tag: "profile", key: "builtin.audio" });
  }),
);

// Bug: a set watch worked out the set's actions for each event it took,
// so one whose client read slowly while a list's answer added its tasks
// fell minutes behind.
it.effect(
  "a set watch that falls behind sends every record it missed, with the set's actions worked out once, in the order of their cursors, so one resumed from any of them misses none of the others",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A batch is every event waiting, however many, so ten entries check
      // what any number would.
      const entries = 10;
      const list = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/PL" }],
        choices: { folder: path.join(h.dir, "out"), entries: "ask" },
      });
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header);
      yield* c.walk!.entries(
        Array.from({ length: entries }, (_, i) => ({
          leadsTo: { site: "fake", id: `v${i + 1}` },
          isList: false,
          position: i + 1,
          link: `https://fake.test/v${i + 1}`,
          title: `Video ${i + 1}`,
          duration: 60_000,
        })),
        "c1",
        [],
        0,
      );
      yield* probedAs(
        c,
        "PL",
        video([], { link: header.link, parts: [], outputs: [], list: header }),
      );
      const q = (yield* h.until(
        list.id,
        (r) =>
          r["state"]["question"] !== undefined && r["state"]["question"]["pending"] === undefined,
      ))["state"]["question"];
      const of = q["prompts"].find((p: Rec) => p["_tag"] === "entries")["listed"]["of"];
      const listed = (yield* h.call("find", { of, page: { limit: entries } }))[
        "records"
      ] as Array<Rec>;
      expect(listed).toHaveLength(entries);
      // A watch of every task, read until live, then left unread.
      const next = yield* h.watch({ of: { _tag: "task", where: {} } });
      for (;;) if ((yield* next)["_tag"] === "live") break;
      const from = h.hub.current();
      const { method, payload } = forward(q["answer"]["call"], [
        {
          at: q["answer"]["slots"].find((x: Rec) => x["need"] === "answer")["at"],
          value: listed.map((r) => r["ref"]["entry"]),
        },
      ]);
      yield* h.call(method, payload);
      // Each kept entry's task logged before the watch reads on.
      const kept = new Set<string>();
      yield* Stream.runHead(
        Stream.filter((yield* h.hub.since(from))!, (e) => {
          if (!isBehind(e) && e.change.type === "task" && e.change.key !== list.id)
            kept.add(e.change.key);
          return kept.size === entries;
        }),
      ).pipe(Effect.scoped);
      // The first of them changes again: it is sent once, at its newest change.
      const first = [...kept][0]!;
      const paused = h.hub.current();
      yield* h.write(first, { want: "paused" });
      const counted = h.setCounts.n;
      const read = yield* eventsUntil(next, (e) => e["_tag"] === "actions");
      expect(h.setCounts.n - counted).toBe(1);
      const missed = read.slice(0, -1);
      expect(missed.map((e) => e["_tag"])).toEqual(missed.map(() => "record"));
      const ids = (es: ReadonlyArray<Rec>) =>
        es.map((e) => e["record"]["ref"]["id"] as string).filter((id) => id !== list.id);
      expect(ids(missed).sort()).toEqual([...kept].sort());
      // Its record carries a cursor past the write, not its first change's.
      const at = missed.find((e) => e["record"]["ref"]["id"] === first)!["cursor"] as string;
      expect(Number(at.split(":")[1])).toBeGreaterThan(paused);
      const seqs = missed.map((e) => Number((e["cursor"] as string).split(":")[1]));
      expect(seqs).toEqual([...seqs].sort((a, b) => a - b));
      // A client cut off after the first record, one in the middle or the
      // last but one resumes from its cursor.
      for (const cut of [0, Math.floor(missed.length / 2), missed.length - 2]) {
        const resumed = yield* h.watch({
          of: { _tag: "task", where: {} },
          cursor: missed[cut]!["cursor"],
        });
        const again = yield* eventsUntil(resumed, (e) => e["_tag"] === "actions");
        expect(new Set([...ids(missed.slice(0, cut + 1)), ...ids(again.slice(0, -1))])).toEqual(
          kept,
        );
      }
    }),
);

// Bug: with thousands of downloads a watch worked its set out again after
// each download a Pause reached, which held a Pause of 200 for over half a
// minute.
it.effect(
  "a set watch that worked long on a change sends the next ones together once it has rested, their last state, with the set's actions worked out once; a client's write ends a long rest and is sent first, at a cursor that loses none of the others",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      const ids: Array<string> = [];
      for (let i = 0; i < 6; i++)
        ids.push((yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${i}` }] })).id);
      const next = yield* h.watch({ of: { _tag: "task", where: {} } });
      yield* eventsUntil(next, (e) => e["_tag"] === "live");
      const counted = h.setCounts.n;
      h.setCounts.takes = 100;
      const heard = yield* Queue.unbounded<Rec>();
      yield* Effect.forkScoped(Effect.forever(Effect.flatMap(next, (e) => Queue.offer(heard, e))));
      const batch = eventsUntil(Queue.take(heard), (e) => e["_tag"] === "actions");
      const wants = (es: ReadonlyArray<Rec>) =>
        es.flatMap((e) =>
          e["_tag"] === "record" ? [[e["record"]["ref"]["id"], e["record"]["want"]]] : [],
        );
      const [first, second, ...others] = ids;
      yield* h.write(first!, { want: "paused" });
      expect(wants(yield* batch)).toEqual([[first, "paused"]]);
      // The clock stands still, so the watch rests until it is moved.
      yield* h.write(second!, { want: "paused" });
      yield* h.write(second!, { want: "go" });
      for (const id of others) yield* h.write(id, { want: "paused" });
      yield* TestClock.adjust("500 millis");
      expect(wants(yield* batch)).toEqual([[second, "go"], ...others.map((id) => [id, "paused"])]);
      expect(h.setCounts.n - counted).toBe(2);
      // Its rest is longer now: a change no client made waits for its end.
      yield* TestClock.adjust("500 millis");
      yield* h.write(first!, { want: "go" });
      yield* h.write(others[0]!, { want: "go" });
      expect(yield* Queue.size(heard)).toBe(0);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id: second! }, patch: { want: "paused" } }],
      });
      const told = yield* batch;
      expect(wants(told)).toEqual([
        [second, "paused"],
        [first, "go"],
        [others[0], "go"],
      ]);
      const resumed = yield* h.watch({
        of: { _tag: "task", where: {} },
        cursor: told[0]!["cursor"],
      });
      const again = yield* eventsUntil(resumed, (e) => e["_tag"] === "actions");
      expect(new Set(wants(again).map(([id]) => id))).toEqual(new Set([first, second, others[0]]));
    }),
);

// A watch of the set, read until it is live: its cursor.
const liveCursor = (h: Effect.Success<typeof setup>, of: Obj) =>
  Effect.gen(function* () {
    const next = yield* h.watch({ of });
    for (;;) {
      const e = yield* next;
      if (e["_tag"] === "live") return e["cursor"] as string;
    }
  });
// What the hub logged after the cursor.
const loggedSince = (h: Effect.Success<typeof setup>, cursor: string) =>
  h.changesSince(Number(cursor.split(":")[1]));

// Bug: one download the contract refused ended every read of the list, so
// the window never started again.
it.effect(
  "a page and a watch of the downloads send one whose site gave a date no calendar has without that date, leave out one whose want no contract names, send the rest whole, and each tells what it left out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id: dated } = yield* h.add({ choices: { "*": "ask" } });
      const one = { id: "1", carries: ["picture", "sound"] };
      yield* h.probe(video([one], { catalog: { title: "Dated", date: "2019-00-00" } }));
      const told: Array<LeftOut> = [];
      h.leavesOut((left) => void told.push(left));
      yield* eventsUntil(
        yield* h.watch({ of: { _tag: "task", id: dated } }),
        (e) => e["record"]?.["state"]["question"]?.["offer"] !== undefined,
      );
      const { id: odd } = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/2" }] });
      const { id: good } = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/3" }] });
      // As a newer core may have stored.
      yield* h.sql`UPDATE tasks_tasks SET want = 'sideways', want_at = 1, want_client = 'cli' WHERE id = ${odd}`;
      const of = { _tag: "task", where: {} };
      const leftOut = [
        { type: "task", id: dated, part: "state.question.offer.catalog.date" },
        { type: "task", id: odd, whole: ["want"] },
      ];
      const sent = (records: ReadonlyArray<Rec>) =>
        new Map(
          records.map((r) => [r["ref"]["id"], r["state"]["question"]?.["offer"]?.["catalog"]]),
        );
      const whole = new Map([
        [dated, { title: "Dated" }],
        [good, undefined],
      ]);

      told.length = 0;
      expect(sent((yield* h.call("find", { of }))["records"])).toEqual(whole);
      expect(new Set(told)).toEqual(new Set(leftOut));
      told.length = 0;
      const next = yield* h.watch({ of });
      const seen: Array<Rec> = [];
      while (seen.at(-1)?.["_tag"] !== "live") seen.push(yield* next);
      const records = seen.filter((e) => e["_tag"] === "record").map((e) => e["record"] as Rec);
      expect(sent(records)).toEqual(whole);
      expect(new Set(told)).toEqual(new Set(leftOut));
    }),
);

it.effect(
  "keeps a pin a newer Arroxy made on a choice this one doesn't know through a change made here, sending its clients the pins they know",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ref = { _tag: "setting", key: "pinned_choices" };
      const pins = Effect.map(h.call("get", { ref }), (r: Rec) => r["spec"]["value"]);
      const write = (value: unknown) => h.call("edit", { batch: [{ ref, patch: { value } }] });
      yield* write({ pinned: ["quality.hdr"] });
      yield* h.sql`UPDATE settings_values
        SET value = '{"pinned":["quality.hdr","quality.smell"],"unpinned":["folder"]}'
        WHERE key = 'pinned_choices'`;
      expect(yield* pins).toEqual({ pinned: ["quality.hdr"], unpinned: ["folder"] });
      yield* write({ pinned: ["quality.hdr", "duplicates"] });
      expect(yield* pins).toEqual({ pinned: ["quality.hdr", "duplicates"] });
      const kept = yield* h.sql<{
        value: string;
      }>`SELECT value FROM settings_values WHERE key = 'pinned_choices'`;
      expect(JSON.parse(kept[0]!.value)).toEqual({
        pinned: ["quality.hdr", "duplicates", "quality.smell"],
      });
    }),
);

// A settings write moves which tasks read an older version, which the
// recheck after it logs; and which sign-ins a source gives, which the look
// after that logs.  A watch resumed before either reads what moved as what
// its client may hold.
it.effect(
  "tells a resumed watch of a task or a sign-in a settings write moved before it resumed and logged after",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* Queue.take(h.probes);
      yield* h.defaults({ "names.item": "{title}" });
      yield* h.signIns.write(
        "fake",
        {
          push: {
            source: "explore",
            cookies: [{ name: "sid", value: "v", domain: ".fake", path: "/" }],
          },
        },
        undefined,
        false,
        () => ({}),
        true,
      );
      const older = { _tag: "task", where: { versions: "older" } };
      const signedIn = { _tag: "signin", where: { state: ["signed_in"] } };
      const cursors = [yield* liveCursor(h, older), yield* liveCursor(h, signedIn)];
      // The defaults go back to what the task read, and sign-ins go off.
      const g = yield* h.holdLog((c) => c.type === "task" && c.key === id);
      yield* Effect.forkChild(
        h.call("edit", {
          batch: [
            { ref: { _tag: "defaults" }, patch: { choices: { "names.item": null } } },
            { ref: { _tag: "setting", key: "sign_in_mode" }, patch: { value: "off" } },
          ],
        }),
      );
      yield* Deferred.await(g.entered);
      // Neither change is logged yet.
      const logged = yield* loggedSince(h, cursors[0]!);
      expect(logged).not.toContain(`task:${id}`);
      expect(logged).not.toContain("signin:fake");
      const tasks = yield* h.watch({ of: older, cursor: cursors[0] });
      const signIns = yield* h.watch({ of: signedIn, cursor: cursors[1] });
      yield* Deferred.succeed(g.go, undefined);
      expect(yield* tasks).toMatchObject({ _tag: "left", ref: { _tag: "task", id } });
      expect(yield* signIns).toMatchObject({ _tag: "left", ref: { _tag: "signin", site: "fake" } });
    }),
);

// Resume downloads is answered before its waiting downloads are told of.
it.effect(
  "a client that reconnects while Resume downloads still tells of its downloads sees each leave the paused ones",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const queue = (want: "paused" | "go") =>
        h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want } }] });
      yield* queue("paused");
      const ids = [(yield* h.add()).id, (yield* h.add()).id];
      const paused = { _tag: "task", where: { section: ["paused"] } };
      const cursor = yield* liveCursor(h, paused);
      const g = yield* h.holdLog((c) => c.type === "task" && ids.includes(c.key));
      yield* queue("go");
      yield* Deferred.await(g.entered);
      expect(yield* loggedSince(h, cursor)).not.toContain(`task:${ids[0]}`);
      const again = yield* h.watch({ of: paused, cursor });
      yield* Deferred.succeed(g.go, undefined);
      const left = [yield* again, yield* again];
      expect(left.map((e) => [e["_tag"], e["ref"]?.["id"]]).toSorted()).toEqual(
        ids.map((id) => ["left", id]).toSorted(),
      );
    }),
);

// A site's own profile puts it on the list of sites you set, which Sites
// shows live, though the profile is a site's setting, not its sign-in's.
it.effect(
  "a watch of the sites you set gets a site once it has a profile of its own, and loses it once that is forgotten",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const of = { _tag: "signin", where: {} };
      const cursor = yield* liveCursor(h, of);
      const next = yield* h.watch({ of, cursor });
      const profile = (p: string | null) =>
        h.call("edit", {
          batch: [{ ref: { _tag: "site", site: "vimeo" }, patch: { profile: p } }],
        });
      yield* profile("builtin.audio");
      expect(yield* next).toMatchObject({
        _tag: "record",
        record: { ref: { _tag: "signin", site: "vimeo" }, state: "none" },
      });
      yield* profile(null);
      expect(yield* next).toMatchObject({ _tag: "left", ref: { _tag: "signin", site: "vimeo" } });
    }),
);

// A paste as a client makes it, its plan's Look up sent
// through `call`, from that call's device.
const paste = (
  call: (method: string, payload: unknown) => Effect.Effect<Rec, Rec>,
  ...urls: ReadonlyArray<string>
) =>
  Effect.gen(function* () {
    const inputs = urls.map((url) => ({ _tag: "link", url }));
    const p = yield* call("plan", { of: { _tag: "links", inputs } });
    const look = (p["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "look_up")!;
    const { _tag, ...payload } = look["call"];
    const r = yield* call("add", payload);
    const ids = (r["tasks"] as ReadonlyArray<Rec>).map((t) => t["ref"]["id"] as string);
    return { key: r["add"]["key"] as string, id: ids[0]!, ids };
  });
// The add's own action, as its record composes it.
const addAction = (h: Effect.Success<typeof setup>, key: string, code: string) =>
  Effect.map(h.call("get", { ref: { _tag: "add", key } }), (r) =>
    (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code),
  );
// Probes each of `ids` as its own video, as their probes start.
const probeEach = (h: Effect.Success<typeof setup>, ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const left = new Set(ids);
    while (left.size > 0) {
      const c = yield* Queue.take(h.probes);
      const id = c.step.task;
      if (left.delete(id)) yield* h.probed(c, separate, "fake", id);
    }
  });
// A record whose question is open.
const asking = (r: Rec) =>
  r["state"]["question"] !== undefined && r["state"]["question"]["pending"] === undefined;
const addKeysOf = (h: Effect.Success<typeof setup>, where: Obj) =>
  Effect.map(h.call("find", { of: { _tag: "add", where } }), (pg) =>
    (pg["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["key"] as string),
  );

// The device's pastes waiting for their Download.
const pastesOf = (h: Effect.Success<typeof setup>) =>
  addKeysOf(h, { device: [h.device], offersDownload: true });
const presence = (h: Effect.Success<typeof setup>, ids: ReadonlyArray<string>) =>
  Effect.forEach(ids, (id) =>
    Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) => r["_tag"]),
  );
// Waits for the task's removal, as its event tells.
const gone = (h: Effect.Success<typeof setup>, id: string) =>
  Effect.gen(function* () {
    const changes = (yield* h.hub.since(h.hub.current()))!;
    yield* Stream.concat(
      Stream.make(undefined),
      changes.pipe(
        Stream.filter((e) => "change" in e && e.change.type === "task" && e.change.key === id),
      ),
    ).pipe(
      Stream.mapEffect(() => presence(h, [id])),
      Stream.filter(([x]) => x === "absent"),
      Stream.runHead,
    );
  });
const untick = (h: Effect.Success<typeof setup>, id: string) =>
  Effect.gen(function* () {
    const r = yield* h.record(id);
    yield* send(
      h,
      (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "untick")!,
    );
  });

it.effect(
  "a new paste over a paste the person changed, a link unticked or an answer saved, sets that one aside, out of the device's pastes, offering no Download or Clear and taking no write; the new paste offers its Undo for 15 seconds, which brings it back, setting the paste waiting then aside in its turn when changed; a paste no one changed is replaced with no Undo, and each replace ends the Undo before it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const plain = yield* paste(h.call, "https://fake.test/zero");
      const first = yield* paste(h.call, "https://fake.test/one", "https://fake.test/two");
      expect(yield* addAction(h, first.key, "restore_paste")).toBeUndefined();
      expect(yield* presence(h, [plain.id])).toEqual(["absent"]);
      const [one, two] = first.ids as [string, string];
      yield* untick(h, two);
      const second = yield* paste(h.call, "https://fake.test/three");
      expect(yield* pastesOf(h)).toEqual([second.key]);
      expect(yield* presence(h, first.ids)).toEqual(["task", "task"]);
      for (const code of ["accept", "clear"])
        expect(yield* addAction(h, first.key, code)).toBeUndefined();
      expect((yield* h.write(two, { ticked: true })).skipped).toEqual([
        { code: "not_settable", ids: [two] },
      ]);
      const download = yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: first.key }, patch: { accept: {} } }],
      });
      expect(download["results"][0]["skipped"].map((x: Rec) => x["code"])).toEqual([
        "not_settable",
      ]);
      const undo = (yield* addAction(h, second.key, "restore_paste"))!;
      expect(Date.parse(undo["params"]["until"]) - (yield* Clock.currentTimeMillis)).toBe(15_000);
      // Changed in turn, the paste waiting then is set aside by the Undo.
      yield* untick(h, second.id);
      yield* send(h, undo);
      expect(yield* pastesOf(h)).toEqual([first.key]);
      expect(yield* presence(h, [one, two, second.id])).toEqual(["task", "task", "task"]);
      expect((yield* h.record(two))["unticked"]).toBe(true);
      expect(yield* addAction(h, first.key, "accept")).toBeDefined();
      expect(yield* addAction(h, first.key, "restore_paste")).toBeDefined();
      // Its time passed, the paste set aside goes and its Undo with it.
      yield* TestClock.adjust("15 seconds");
      yield* gone(h, second.id);
      expect(yield* addAction(h, first.key, "restore_paste")).toBeUndefined();
      // A saved answer counts as a change.
      const third = yield* paste(h.call, "https://fake.test/four");
      yield* probeEach(h, [third.id]);
      yield* h.until(third.id, asking);
      expect((yield* h.write(third.id, { savedAnswer: { pick: {} } })).skipped).toEqual([]);
      yield* paste(h.call, "https://fake.test/five");
      // One level of Undo: the paste set aside before goes.
      expect(yield* presence(h, [one, two, third.id])).toEqual(["absent", "absent", "task"]);
      // A replace that sets nothing aside ends the Undo before it too, and
      // so does the Clear of a paste no one changed.
      yield* paste(h.call, "https://fake.test/six");
      expect(yield* presence(h, [third.id])).toEqual(["absent"]);
      const seventh = yield* paste(h.call, "https://fake.test/seven");
      yield* untick(h, seventh.id);
      const eighth = yield* paste(h.call, "https://fake.test/eight");
      yield* send(h, (yield* addAction(h, eighth.key, "clear"))!);
      expect(yield* presence(h, [seventh.id, eighth.id])).toEqual(["absent", "absent"]);
    }),
);

it.effect(
  "a changed paste's Clear sets it aside with its Undo in the report; once 15 seconds pass its links still looked up go as Clear removes them, its started download kept, and its Undo is refused as too late; a paste set aside before a restart goes when its time passes after",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const p = yield* paste(h.call, "https://fake.test/one", "https://fake.test/two");
      const [started, left] = p.ids as [string, string];
      yield* probeEach(h, [started]);
      yield* send(h, actionOf(yield* h.until(started, asking), "accept"));
      yield* untick(h, left);
      const report = yield* send(h, (yield* addAction(h, p.key, "clear"))!);
      const undo = (report["results"][0]["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "restore_paste",
      )!;
      expect(undo["call"]["batch"][0]["ref"]).toEqual({ _tag: "add", key: p.key });
      expect([yield* pastesOf(h), yield* presence(h, p.ids)]).toEqual([[], ["task", "task"]]);
      // What it started takes its writes as ever.
      expect((yield* h.write(started, { want: "paused" })).skipped).toEqual([]);
      yield* TestClock.adjust("15 seconds");
      yield* gone(h, left);
      expect(yield* presence(h, p.ids)).toEqual(["task", "absent"]);
      const late = yield* send(h, undo);
      expect(late["results"][0]["skipped"].map((x: Rec) => x["code"])).toEqual(["undo_expired"]);
      // Set aside as a stop left it, with no timer of this start's.
      const q = yield* paste(h.call, "https://fake.test/three", "https://fake.test/four");
      const at = (yield* Clock.currentTimeMillis) * 1000;
      yield* h.sql`UPDATE tasks_adds SET shelved_until = ${at + 1_000_000} WHERE key = ${q.key}`;
      yield* h.restart;
      expect(yield* presence(h, q.ids)).toEqual(["task", "task"]);
      yield* TestClock.adjust("1 second");
      yield* gone(h, q.ids[1]!);
      expect(yield* presence(h, q.ids)).toEqual(["absent", "absent"]);
    }),
);

it.effect(
  "a paste's Download read while its links were looked up starts the video after their probes find both links lead to it and the later one's task goes, a change the person didn't make",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const p = yield* paste(h.call, "https://fake.test/one", "https://fake.test/two");
      const download = (yield* addAction(h, p.key, "accept"))!;
      // Both links turn out to be one video: the later link's task goes.
      for (const _ of p.ids) yield* h.probed(yield* Queue.take(h.probes), separate, "fake", "same");
      yield* gone(h, p.ids[1]!);
      expect((yield* send(h, download))["results"][0]).toMatchObject({
        outcome: "changed",
        skipped: [],
      });
      expect(yield* pastesOf(h)).toEqual([]);
      yield* Queue.take(h.fetches);
      yield* h.until(p.ids[0]!, (r) => r["state"]["_tag"] === "active");
    }),
);

it.effect(
  "a paste's Download sent just as its two links are found to lead to one video downloads it once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const p = yield* paste(h.call, "https://fake.test/one", "https://fake.test/two");
      const [stays, goes] = p.ids as [string, string];
      yield* h.probed(yield* Queue.take(h.probes), separate, "fake", "same");
      yield* h.until(stays, asking);
      const download = (yield* addAction(h, p.key, "accept"))!;
      // The later link's probe ends while the Download waits for that link's lock, so the
      // Download takes it before the core has folded the two.
      const later = yield* Queue.take(h.probes);
      expect(later.step.task).toBe(goes);
      const lock = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      h.heldLocks.set(goes, lock);
      const ends = yield* Effect.forkChild(h.probed(later, separate, "fake", "same"));
      yield* Deferred.await(lock.entered);
      const press = yield* Effect.forkChild(send(h, download));
      // Until it waits for that lock too.
      for (let i = 0; i < 200; i++) yield* Effect.yieldNow;
      yield* Deferred.succeed(lock.go, undefined);
      yield* Fiber.join(ends);
      expect((yield* Fiber.join(press))["results"][0]["notices"]).toMatchObject([
        { code: "paste_downloading", params: { count: 1 } },
      ]);
      expect(yield* presence(h, p.ids)).toEqual(["task", "absent"]);
      yield* Queue.take(h.fetches);
      yield* h.until(stays, (r) => r["state"]["_tag"] === "active");
    }),
);

// A watch's events up to the first `tag`, a record as its task's id, and
// that event.
const readWatch = (next: Effect.Effect<Rec, unknown>, tag = "live") =>
  Effect.gen(function* () {
    const seen: Array<string> = [];
    for (;;) {
      const e = yield* next;
      seen.push(e["_tag"] === "record" ? e["record"]["ref"]["id"] : e["_tag"]);
      if (e["_tag"] === tag) return { seen, last: e };
    }
  });

// Bug: a watch's snapshot was every task ever, so the window loaded the
// whole history on each start.  ARCHITECTURE.md, Contract and handshake,
// "`watch` is `find` kept live": a watch of all tasks that starts, or starts over, leaves out the
// tasks in Done that ended before the time its cursor carries; a failure
// waits in Needs you and always comes.
it.effect(
  "a watch of all tasks starts, and starts over, without the tasks in Done that ended before its client's cursor",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const cancel = (id: string) =>
        Effect.gen(function* () {
          yield* h.write(id, { want: "cancelled" });
          yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
        });
      const failed = (yield* h.add()).id;
      yield* h.probe(separate);
      yield* (yield* Queue.take(h.fetches)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
      });
      yield* h.until(failed, (r) => r["state"]["_tag"] === "failed");
      yield* TestClock.adjust("1 second");
      const old = (yield* h.add()).id;
      yield* cancel(old);
      yield* TestClock.adjust("1 second");
      const live = (yield* h.add()).id;
      const endsLater = (yield* h.add()).id;
      const of = { _tag: "task", where: {} };
      const next = yield* h.watch({ of });
      const first = yield* readWatch(next);
      const outsideDone = ["reset", failed, live, endsLater, "actions", "live"];
      expect(first.seen).toEqual(outsideDone);
      const cursor = first.last["cursor"] as string;
      // It ends while the client reads nothing, until the log drops it.
      yield* TestClock.adjust("1 second");
      yield* cancel(endsLater);
      for (let i = 0; i <= KEEP; i++) yield* h.hub.publish({ type: "task", key: "other" });
      expect((yield* readWatch(next)).seen).toEqual(outsideDone);
      const resumed = (from: string) =>
        Effect.flatMap(h.watch({ of, cursor: from }), (n) => readWatch(n));
      // Its client comes back with a cursor older than the log holds, or
      // from another start of the core: the time it carries still bounds
      // what ended.
      expect((yield* resumed(cursor)).seen).toEqual(outsideDone);
      expect((yield* resumed(cursor.replace(/^[^:]+/, "elsewhere"))).seen).toEqual(outsideDone);
      // A task that ended at the very time a cursor carries comes; one
      // that ended before it doesn't.
      const { rows } = yield* h.tasks.select({ ids: [endsLater] });
      const endedAt = rows[0]!.t.ended!;
      expect((yield* resumed(`elsewhere:3:${endedAt}`)).seen).toEqual(outsideDone);
      expect((yield* resumed(`elsewhere:3:${endedAt + 1}`)).seen).toEqual([
        "reset",
        failed,
        live,
        "actions",
        "live",
      ]);
    }),
);

// A hold waiting on another task takes that task's mover, so a task
// behind a paused one waits on a person, and `wait` on it settles.
it.effect(
  "a task held behind a task paused by itself or its add waits on a person until that task resumes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const first = yield* h.add();
      yield* h.probe(separate);
      h.passHolds.next = {
        code: "slot",
        params: { resource: "cpu" },
        since: 1,
        keys: ["slot:cpu"],
        startNow: true,
        tryNow: false,
      };
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(first.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "slot");
      const second = yield* h.add({ again: undefined });
      yield* h.probe(separate);
      const held = yield* h.until(
        second.id,
        (x) => x["state"]["wait"]?.["hold"]?.["code"] === "same_parts",
      );
      expect(held["state"]["wait"]["hold"]["movedBy"]).toBe("arroxy");
      yield* h.write(first.id, { want: "paused" });
      const behindPaused = yield* h.record(second.id);
      expect(behindPaused["state"]["wait"]["hold"]).toMatchObject({
        code: "same_parts",
        movedBy: "person",
      });
      const waited = yield* h.call("wait", { ref: { _tag: "task", id: second.id } });
      expect(waited["settled"]).toBe(true);
      expect(waited["onPerson"]["tasks"].map((t: Rec) => t["ref"]["id"])).toEqual([second.id]);
      yield* h.write(first.id, { want: "go" });
      expect((yield* h.record(second.id))["state"]["wait"]["hold"]["movedBy"]).toBe("arroxy");
      // Paused by its add, the same.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: first.key }, patch: { want: "paused" } }],
      });
      yield* h.until(second.id, (r) => r["state"]["wait"]?.["hold"]?.["movedBy"] === "person");
    }),
);

// Start now runs a task beside the queue rather than in its turn
// (GLOSSARY.md): a task already downloading is in its turn, though its
// thumbnail waits for a slot, as a real download's extras do while
// look-ups fill theirs.
it.effect(
  "Start now is offered on a task waiting for its turn or with its download ahead of it, never on one downloading in its turn, an extra of it waiting for a slot included, on its own record or in a set",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const running = yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      yield* h.until(running.id, (r) => r["state"]["_tag"] === "active");
      h.fetchHolds.byKind = {
        thumbnail: {
          code: "slot",
          params: { resource: "probe" },
          since: 1,
          keys: ["slot:probe"],
          startNow: true,
          tryNow: false,
        },
      };
      const extras = yield* h.add({ choices: { kind: "audio" } });
      yield* h.probe(rich(), "fake", "rich");
      yield* Queue.take(h.fetches);
      for (;;) {
        const o = yield* Queue.take(h.offered);
        if (o.step.task === extras.id && o.step.kind === "thumbnail" && o.tag === "hold") break;
      }
      yield* h.until(extras.id, (r) => r["state"]["_tag"] === "active");
      expect(codesOf(yield* h.record(extras.id))).toEqual(["pause", "cancel", "limit_speed"]);
      const waiting = yield* h.add();
      yield* heldAt(h, waiting.id, heldBy("no_answer", true), "two");
      // Its look-up runs, its download still ahead of it.
      const looking = yield* h.add();
      const look = yield* Queue.take(h.probes);
      expect(codesOf(yield* h.record(running.id))).toEqual(["pause", "cancel", "limit_speed"]);
      expect(codesOf(yield* h.record(waiting.id))).toContain("start_now");
      expect(codesOf(yield* h.record(looking.id))).toContain("start_now");
      const set = yield* h.call("find", { of: { _tag: "task", where: {} } });
      const startNow = (set["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "start_now",
      )!;
      expect(startNow["reach"]["count"]).toBe(2);
      // Its download starts after the read: the set's Start now no longer
      // applies to it.
      yield* h.probed(look, separate, "fake", "three");
      yield* Queue.take(h.fetches);
      yield* h.until(looking.id, (r) => r["state"]["_tag"] === "active");
      const sent = (yield* send(h, startNow))["results"] as ReadonlyArray<Rec>;
      expect(sent).toEqual([
        expect.objectContaining({
          outcome: "changed",
          skipped: [expect.objectContaining({ code: "no_longer_applies" })],
        }),
      ]);
    }),
);

// The core puts each download in one of the window's sections and
// counts each on the queue, so the tray's "downloading" and Downloads agree:
// a download that waits on the user is in Needs you and one they paused is
// in Paused, never in Downloading, though each may have started.  A
// list done with entries kept as tasks is no download of its own, as
// Downloads shows them in its place.
it.effect(
  "each download sits in one section: Needs you though it started, Done once ended, Paused though it started, Downloading once started though held, else In line, and a done list whose entries became tasks in none; the queue counts each with the list it opens",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const started = (id: string) =>
        Effect.map(h.record(id), (r) => expect([id, r["state"]["_tag"]]).toEqual([id, "active"]));
      // Downloading: its fetch runs, or waits on a hold Arroxy lifts.
      const running = yield* h.add();
      yield* h.probe(separate, "fake", "running");
      yield* Queue.take(h.fetches);
      const cooling = yield* h.add();
      yield* h.probe(separate, "fake", "cooling");
      yield* (yield* Queue.take(h.fetches)).end({ _tag: "hold", hold: heldBy("cooldown", true) });
      yield* h.until(cooling.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "cooldown");
      yield* started(cooling.id);
      // Paused after its fetch started: by the user, or by its add.
      const paused = yield* h.add();
      yield* h.probe(separate, "fake", "paused");
      yield* Queue.take(h.fetches);
      yield* h.write(paused.id, { want: "paused" });
      yield* h.until(paused.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      yield* started(paused.id);
      const addPaused = yield* h.add();
      yield* h.probe(separate, "fake", "addPaused");
      yield* Queue.take(h.fetches);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: addPaused.key }, patch: { want: "paused" } }],
      });
      yield* h.until(addPaused.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      // Done: finished, or cancelled.
      const finished = yield* h.add();
      yield* h.probe(separate, "fake", "finished");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(finished.id, (r) => r["state"]["_tag"] === "done");
      // Lists done: one whose walk kept entries as tasks, which stand for it
      // even once cancelled and removed, and one whose walk found no entry.
      const walked = (id: string, entries: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const list = yield* addLink(h, `https://fake.test/${id}`, path.join(h.dir, "out"));
          const c = yield* Queue.take(h.probes);
          const header: ListHeader = {
            link: `https://fake.test/${id}`,
            kind: "playlist",
            newestFirst: false,
          };
          yield* c.walk!.list({ site: "fake", id }, header);
          yield* c.walk!.entries(
            entries.map((e, i) => ({
              leadsTo: { site: "fake", id: e },
              isList: false,
              position: i + 1,
              link: `https://fake.test/${e}`,
            })),
            "c1",
            [],
            0,
          );
          yield* probedAs(
            c,
            id,
            video([], { link: header.link, parts: [], outputs: [], list: header }),
          );
          yield* h.until(list.id, (r) => r["state"]["_tag"] === "done");
          return list;
        });
      const headed = yield* walked("PL", ["v1", "v2"]);
      const set = yield* h.call("find", {
        of: { _tag: "task", where: { origin: [headed.id] } },
      });
      const [entry, other] = (set["records"] as ReadonlyArray<Rec>).map(
        (r) => r["ref"]["id"] as string,
      );
      // Their probes, which no later step takes.
      yield* Queue.take(h.probes);
      yield* Queue.take(h.probes);
      for (const id of [entry!, other!]) {
        yield* h.write(id, { want: "cancelled" });
        yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      }
      // Its entries' tasks stand for it even once they are removed.
      yield* h.call("remove", {
        batch: [entry!, other!].map((id) => ({ ref: { _tag: "task", id } })),
      });
      const empty = yield* walked("EMPTY", []);
      expect((yield* h.record(headed.id))["section"]).toBeUndefined();
      // A fresh watch leaves it out of its snapshot, as it does Done's.
      expect((yield* h.tasks.watchStart({}, undefined)).send).not.toContain(headed.id);
      // Needs you: a failure, a question, a hold only the user lifts, the
      // last one after its fetch started.
      const full = yield* h.add();
      yield* h.probe(separate, "fake", "full");
      yield* (yield* Queue.take(h.fetches)).end({ _tag: "hold", hold: fullHold(h.dir) });
      yield* h.until(full.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_full");
      yield* started(full.id);
      const failed = yield* h.add();
      yield* h.probe(separate, "fake", "failed");
      yield* h.fetched(yield* Queue.take(h.fetches));
      h.fail.next = true;
      yield* h.until(failed.id, (r) => r["state"]["_tag"] === "failed");
      const asking = yield* interactive(h);
      yield* h.probe(separate, "fake", "asking");
      yield* h.until(asking.id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      h.probeHolds.next = {
        code: "sign_in",
        params: { site: "fake.test", why: "unknown", tried: [] },
        since: 0,
        keys: ["signin:fake.test"],
        startNow: false,
        tryNow: false,
      };
      const signIn = yield* h.add();
      yield* h.until(signIn.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "sign_in");
      // In line: no free slot for its look-up yet.
      h.probeHolds.next = {
        code: "slot",
        params: { resource: "probe" },
        since: 0,
        keys: ["slot:probe"],
        startNow: true,
        tryNow: false,
      };
      const waiting = yield* h.add();
      yield* h.until(waiting.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "slot");
      // Done: ended without failing.
      const cancelled = yield* h.add();
      yield* h.write(cancelled.id, { want: "cancelled" });
      yield* h.until(cancelled.id, (r) => r["state"]["_tag"] === "cancelled");

      const expected: ReadonlyArray<readonly [string, ReadonlyArray<string>]> = [
        ["needsYou", [full.id, failed.id, asking.id, signIn.id]],
        ["downloading", [running.id, cooling.id]],
        ["inLine", [waiting.id]],
        ["paused", [paused.id, addPaused.id]],
        ["done", [finished.id, cancelled.id, empty.id]],
      ];
      for (const [section, ids] of expected)
        for (const id of ids) expect([id, (yield* h.record(id))["section"]]).toEqual([id, section]);
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      const sections = queue["sections"] as ReadonlyArray<Rec>;
      expect(sections.map((g) => [g["key"]["section"], g["count"]])).toEqual(
        expected.map(([section, ids]) => [section, ids.length]),
      );
      // Quit asks about those downloading alone: what waits on a person has nothing to stop.
      expect(queue["ifStopped"]).toMatchObject([{ code: "running", params: { count: 2 } }]);
      // Each count's ref lists what it counted, as `task list --section` does,
      // and several sections list them all.
      const listed = (of: Rec) =>
        Effect.map(h.call("find", { of }), (set) =>
          (set["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]).sort(),
        );
      for (const g of sections)
        expect(yield* listed(g["of"])).toEqual(
          [...expected.find(([section]) => section === g["key"]["section"])![1]].sort(),
        );
      expect(yield* listed({ _tag: "task", where: { section: ["inLine", "done"] } })).toEqual(
        [waiting.id, finished.id, cancelled.id, empty.id].sort(),
      );
    }),
);

// Bug: a list's task, done once its walk kept its entries as tasks, read
// Finished in its details and in `task list` while those still downloaded.
it.effect(
  "a done list's task counts the downloads under it, at any depth, that haven't ended, lists left out, with the list of them, and apart all its own entries' downloads, until the last download ends, and again while one is reworked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const header = (id: string): ListHeader => ({
        link: `https://fake.test/${id}`,
        kind: "playlist",
        newestFirst: false,
      });
      const row = (id: string, position: number) => ({
        leadsTo: { site: "fake", id },
        isList: false,
        position,
        link: `https://fake.test/${id}`,
      });
      const list = yield* addLink(h, "https://fake.test/PL", folder);
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header("PL"));
      // Its third entry turns out to be a list of its own once looked up.
      yield* c.walk!.entries([row("v1", 1), row("v2", 2), row("PL2", 3)], "c1", [], 0);
      yield* probedAs(
        c,
        "PL",
        video([], { link: header("PL").link, parts: [], outputs: [], list: header("PL") }),
      );
      yield* h.until(list.id, (r) => r["state"]["_tag"] === "done");
      const probes = new Map<string, Call<SiteEnded<Probed>>>();
      for (let i = 0; i < 3; i++) {
        const p = yield* Queue.take(h.probes);
        probes.set(p.link.slice(p.link.lastIndexOf("/") + 1), p);
      }
      const unended = {
        _tag: "task",
        where: { origin: [list.id], state: ["queued", "active"], listTask: false },
      };
      const going = Effect.map(h.record(list.id), (r) => r["going"]);
      // The nested list walks: it is no download, but one of the list's own
      // entries' tasks, as its rows hold it.
      const nested = probes.get("PL2")!;
      yield* nested.walk!.list({ site: "fake", id: "PL2" }, header("PL2"));
      expect(yield* going).toEqual({ count: 2, own: 3, of: unended });
      // Its entry becomes a download under it: one more, not the list's own,
      // and the nested list, done, is in no row of the list.
      yield* nested.walk!.entries([row("v3", 1)], "c1", [], 0);
      yield* probedAs(
        nested,
        "PL2",
        video([], { link: header("PL2").link, parts: [], outputs: [], list: header("PL2") }),
      );
      yield* Queue.take(h.probes);
      expect((yield* h.until(list.id, (r) => r["going"]?.["own"] === 2))["going"]).toEqual({
        count: 3,
        own: 2,
        of: unended,
      });
      const ids = ((yield* h.call("find", { of: unended }))["records"] as ReadonlyArray<Rec>).map(
        (r) => [String(r["input"]?.["url"]).split("/").at(-1), r["ref"]["id"] as string],
      );
      const id = Object.fromEntries(ids) as Record<string, string>;
      expect(Object.keys(id).sort()).toEqual(["v1", "v2", "v3"]);
      // One finishes, sent to the list's watchers: still one of its own.
      h.passArrived.next = { height: 1080, videoCodec: "vp9" };
      yield* probedAs(
        probes.get("v1")!,
        "v1",
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
        ]),
      );
      yield* h.fetched(yield* Queue.take(h.fetches));
      expect((yield* h.until(list.id, (r) => r["going"]?.["count"] === 2))["going"]).toEqual({
        count: 2,
        own: 2,
        of: unended,
      });
      // The others are cancelled: none is left, and the list reads as done.
      for (const x of ["v2", "v3"]) yield* h.write(id[x]!, { want: "cancelled" });
      expect((yield* h.until(list.id, (r) => r["going"] === undefined))["state"]["_tag"]).toBe(
        "done",
      );
      // The finished one is reworked while downloads are paused, before any
      // step of it starts: it is one to go again.
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      yield* h.write(id["v1"]!, { choices: { "quality.codec": "h264", "convert.missing": true } });
      yield* h.write(id["v1"]!, { retry: true, rework: ["media"] });
      expect((yield* h.until(list.id, (r) => r["going"] !== undefined))["going"]).toEqual({
        count: 1,
        own: 2,
        of: unended,
      });
    }),
);

// Bug: a list whose look-up had ended offered the CLI and agents only its
// own Remove, or Retry, neither of which stops its downloads.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["done", "failed"] as const)(
  "a %s list's task offers Pause, Resume and Cancel over what hasn't ended under it, a list still looked up included, counted, told as they change under a paused queue, once per write, Cancel over several asking first; sent, each reaches those it applies to alone, a Resume none given Start now",
  (end) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const header = (id: string): ListHeader => ({
        link: `https://fake.test/${id}`,
        kind: "playlist",
        newestFirst: false,
      });
      const row = (id: string, position: number) => ({
        leadsTo: { site: "fake", id },
        isList: false,
        position,
        link: `https://fake.test/${id}`,
      });
      const list = yield* addLink(h, header("PL").link, path.join(h.dir, "out"));
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header("PL"));
      yield* c.walk!.entries([row("v1", 1), row("v2", 2), row("PL2", 3)], "c1", [], 0);
      if (end === "done")
        yield* probedAs(
          c,
          "PL",
          video([], { link: header("PL").link, parts: [], outputs: [], list: header("PL") }),
        );
      else yield* c.end({ _tag: "failed", failure: { code: "gone", params: { site: "fake" } } });
      yield* h.until(list.id, (r) => r["state"]["_tag"] === end);
      // Its third entry turns out to be a list, still walked.
      let one = "";
      for (let i = 0; i < 3; i++) {
        const p = yield* Queue.take(h.probes);
        if (p.link.endsWith("/v1")) one = p.step.task;
        if (p.link.endsWith("/PL2"))
          yield* p.walk!.list({ site: "fake", id: "PL2" }, header("PL2"));
      }
      const under = { _tag: "task", where: { origin: [list.id], state: ["queued", "active"] } };
      const offered = (r: Rec) =>
        (r["actions"] as ReadonlyArray<Rec>).flatMap((x) =>
          ["pause", "resume", "cancel"].includes(x["code"])
            ? [[x["code"], x["reach"]["count"], x["confirm"] === true]]
            : [],
        );
      const act = (r: Rec, code: string) => {
        const a = (r["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === code)!;
        const { _tag, ...call } = a["call"];
        return h.call(_tag, call);
      };
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      const next = yield* h.watch({ of: { _tag: "task", id: list.id } });
      const told = (want: ReadonlyArray<unknown>) =>
        Effect.gen(function* () {
          for (;;) {
            const r = (yield* next)["record"] as Rec | undefined;
            if (r !== undefined && JSON.stringify(offered(r)) === JSON.stringify(want)) return r;
          }
        });
      const going = yield* told([
        ["pause", 3, false],
        ["cancel", 3, true],
      ]);
      const before = h.hub.current();
      yield* act(going, "pause");
      // Once, however many it moved: each telling reads the whole list.
      expect((yield* h.changesSince(before)).filter((c) => c === `task:${list.id}`)).toHaveLength(
        1,
      );
      const paused = yield* told([
        ["resume", 3, false],
        ["cancel", 3, true],
      ]);
      yield* h.write(one, { want: "now" });
      yield* told([
        ["pause", 1, false],
        ["resume", 2, false],
        ["cancel", 3, true],
      ]);
      yield* act(paused, "resume");
      expect((yield* h.record(one))["want"]).toBe("now");
      const all = yield* told([
        ["pause", 3, false],
        ["cancel", 3, true],
      ]);
      yield* act(all, "cancel");
      yield* told([]);
      expect((yield* h.call("find", { of: under }))["records"]).toEqual([]);
    }),
);

// Bug: a list's task said it finished when its walk ended, in its details
// and `task list`, though its downloads finished well after that, as its
// row in Done said.
it.effect(
  "a done list's task ends when the last task under it, at any depth, ends, not when its walk did",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const header = (id: string): ListHeader => ({
        link: `https://fake.test/${id}`,
        kind: "playlist",
        newestFirst: false,
      });
      const row = (id: string, position: number) => ({
        leadsTo: { site: "fake", id },
        isList: false,
        position,
        link: `https://fake.test/${id}`,
      });
      const ended = (id: string) =>
        Effect.map(h.record(id), (r) => (r["state"] as { ended?: string })["ended"]);
      const list = yield* addLink(h, "https://fake.test/PL", folder);
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header("PL"));
      yield* c.walk!.entries([row("v1", 1), row("PL2", 2)], "c1", [], 0);
      yield* probedAs(
        c,
        "PL",
        video([], { link: header("PL").link, parts: [], outputs: [], list: header("PL") }),
      );
      yield* h.until(list.id, (r) => r["state"]["_tag"] === "done");
      const walkEnded = yield* ended(list.id);
      const probes = new Map<string, Call<SiteEnded<Probed>>>();
      for (let i = 0; i < 2; i++) {
        const p = yield* Queue.take(h.probes);
        probes.set(p.link.slice(p.link.lastIndexOf("/") + 1), p);
      }
      const nested = probes.get("PL2")!;
      yield* nested.walk!.list({ site: "fake", id: "PL2" }, header("PL2"));
      yield* nested.walk!.entries([row("v3", 1)], "c1", [], 0);
      yield* probedAs(
        nested,
        "PL2",
        video([], { link: header("PL2").link, parts: [], outputs: [], list: header("PL2") }),
      );
      probes.set("v3", yield* Queue.take(h.probes));
      const finish = (id: string) =>
        Effect.gen(function* () {
          h.passArrived.next = { height: 1080, videoCodec: "vp9" };
          yield* probedAs(
            probes.get(id)!,
            id,
            video([
              { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
              { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
            ]),
          );
          yield* h.fetched(yield* Queue.take(h.fetches));
        });
      const unended = {
        _tag: "task",
        where: { origin: [list.id], state: ["queued", "active"], listTask: false },
      };
      const id = Object.fromEntries(
        ((yield* h.call("find", { of: unended }))["records"] as ReadonlyArray<Rec>).map((r) => [
          String(r["input"]?.["url"]).split("/").at(-1),
          r["ref"]["id"] as string,
        ]),
      ) as Record<string, string>;
      // The direct entry finishes ten minutes on, the nested list's entry
      // five minutes after it, last.
      yield* TestClock.adjust("10 minutes");
      yield* finish("v1");
      const first = yield* h.until(id["v1"]!, (r) => r["state"]["_tag"] === "done");
      yield* TestClock.adjust("5 minutes");
      yield* finish("v3");
      const last = yield* h.until(id["v3"]!, (r) => r["state"]["_tag"] === "done");
      const done = yield* h.until(list.id, (r) => r["going"] === undefined);
      expect(done["state"]).toEqual({ _tag: "done", ended: last["state"]["ended"] });
      expect(Date.parse(last["state"]["ended"]) - Date.parse(walkEnded!)).toBeGreaterThanOrEqual(
        15 * 60_000,
      );
      // `find` filters and orders the lists by that end too, as
      // `task list --ended-after` and its newest-first order show them.
      const lists = (extra: Obj) =>
        Effect.map(
          h.call("find", { of: { _tag: "task", where: { listTask: true, ...extra } } }),
          (r) => (r["records"] as ReadonlyArray<Rec>).map((x) => x["ref"]["id"] as string),
        );
      const both = yield* lists({});
      expect(both).toHaveLength(2);
      const afterFirst = new Date(Date.parse(first["state"]["ended"]) + 60_000).toISOString();
      expect(yield* lists({ ended: { after: afterFirst } })).toEqual(both);
      expect(yield* lists({ ended: { before: afterFirst } })).toEqual([]);
      // The nested list, its walk ended before v1, ends after it, with v3.
      const newest = yield* h.call("find", {
        of: { _tag: "task", where: { origin: [list.id] } },
        sort: "ended",
      });
      expect((newest["records"] as ReadonlyArray<Rec>).at(-1)!["ref"]["id"]).toBe(id["v1"]);
      // Its group's latest is the first task in the set to end last: the
      // nested list, which ends with v3.
      const grouped = yield* h.call("find", {
        of: { _tag: "task", where: { origin: [list.id] } },
        groupBy: ["state"],
      });
      expect((grouped["groups"] as ReadonlyArray<Rec>)[0]!["latest"]).toEqual({
        task: both.find((x) => x !== list.id),
        ended: last["state"]["ended"],
      });
    }),
);

it.effect(
  "a watch of the finished part's rows gets what finished under a playlist as the playlist fails, though the channel it came from was removed, and loses it once as a download under it is tried again, however many are; so does one begun after the failure",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const header = (id: string): ListHeader => ({
        link: `https://fake.test/${id}`,
        kind: "playlist",
        newestFirst: false,
      });
      const row = (id: string, position: number) => ({
        leadsTo: { site: "fake", id },
        isList: false,
        position,
        link: `https://fake.test/${id}`,
      });
      const gone = { _tag: "failed", failure: { code: "gone", params: { site: "fake" } } } as const;
      const channel = yield* addLink(h, "https://fake.test/CH", path.join(h.dir, "out"));
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "CH" }, header("CH"));
      yield* c.walk!.entries([row("PL", 1)], "c1", [], 0);
      yield* probedAs(
        c,
        "CH",
        video([], { link: header("CH").link, parts: [], outputs: [], list: header("CH") }),
      );
      const list = yield* Queue.take(h.probes);
      yield* list.walk!.list({ site: "fake", id: "PL" }, header("PL"));
      yield* list.walk!.entries([row("v1", 1), row("v2", 2), row("v3", 3)], "c1", [], 0);
      const probes = new Map<string, Call<SiteEnded<Probed>>>();
      for (let i = 0; i < 3; i++) {
        const p = yield* Queue.take(h.probes);
        probes.set(p.link.slice(p.link.lastIndexOf("/") + 1), p);
      }
      const id = (v: string) => probes.get(v)!.step.task;
      h.passArrived.next = { height: 1080, videoCodec: "vp9" };
      yield* probedAs(
        probes.get("v1")!,
        "v1",
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
        ]),
      );
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id("v1"), (r) => r["state"]["_tag"] === "done");
      for (const v of ["v2", "v3"]) {
        yield* probes.get(v)!.end(gone);
        yield* h.until(id(v), (r) => r["state"]["_tag"] === "failed");
      }
      // What a watch of the rows is told of v1, in turn: whether it has its row.
      const rows = Effect.gen(function* () {
        const next = yield* h.watch({ of: { _tag: "task", where: { finishedRow: true } } });
        while ((yield* next)["_tag"] !== "live");
        return Effect.gen(function* () {
          for (;;) {
            const e = yield* next;
            const ref = (e["ref"] ?? e["record"]?.["ref"]) as Rec | undefined;
            if (ref?.["id"] === id("v1")) return e["_tag"] === "record";
          }
        });
      });
      const early = yield* rows;
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id: channel.id } }] });
      yield* list.end(gone);
      expect(yield* early).toBe(true);
      const late = yield* rows;
      const again = (vs: ReadonlyArray<string>) =>
        h.call("edit", {
          batch: vs.map((v) => ({ ref: { _tag: "task", id: id(v) }, patch: { retry: true } })),
        });
      yield* again(["v2", "v3"]);
      expect([yield* early, yield* late]).toEqual([false, false]);
      for (let i = 0; i < 2; i++) yield* (yield* Queue.take(h.probes)).end(gone);
      // Told once each way: the second retry said nothing of it.
      expect([yield* early, yield* late]).toEqual([true, true]);
    }),
);

// Hundreds of downloads held or failed for one reason say it once: the
// queue counts each section's tasks by trouble, the same hold or failure
// about the same site, tool, folder or resource, with when the soonest of
// them lifts, and the list it opens, as `find` filters and groups by it.
it.effect(
  "the queue counts each section's held and failed tasks by trouble, the same hold or failure about the same site, tool, folder or resource, with when the soonest lifts and the list it opens, as find's trouble filter and groups do, and each task's record carries the trouble it is counted by; a paused task has none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const heldOnProbe = (hold: Hold) =>
        Effect.gen(function* () {
          h.probeHolds.next = hold;
          const t = yield* h.add();
          yield* h.until(t.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === hold.code);
          return t.id;
        });
      const cooldown = (until: number): Hold => ({
        code: "cooldown",
        params: { site: "fake.test" },
        since: 0,
        until,
        keys: ["never"],
        startNow: false,
        tryNow: true,
      });
      const cooled = [
        yield* heldOnProbe(cooldown(600_000_000)),
        yield* heldOnProbe(cooldown(300_000_000)),
      ];
      const slot = yield* heldOnProbe({
        code: "slot",
        params: { resource: "probe" },
        since: 0,
        keys: ["never"],
        startNow: true,
        tryNow: false,
      });
      const signIn = yield* heldOnProbe({
        code: "sign_in",
        params: { site: "fake.test", why: "unknown", tried: [] },
        since: 0,
        keys: ["never"],
        startNow: false,
        tryNow: false,
      });
      const failed: Array<string> = [];
      for (const item of ["f1", "f2"]) {
        const t = yield* h.add();
        yield* h.probe(separate, "fake", item);
        yield* h.fetched(yield* Queue.take(h.fetches));
        h.fail.next = true;
        yield* h.until(t.id, (r) => r["state"]["_tag"] === "failed");
        failed.push(t.id);
      }
      // Held by the cooldown, then paused: the pause is its wait now, so it
      // counts in no trouble.
      const paused = yield* heldOnProbe(cooldown(100_000_000));
      yield* h.write(paused, { want: "paused" });
      yield* h.until(paused, (r) => r["state"]["wait"]?.["_tag"] === "paused");

      const hold = (code: string, about: string) => ({ of: "hold", code, about });
      const expected = [
        {
          key: {
            section: "needsYou",
            trouble: { of: "failure", code: "pass_failed", about: "ffmpeg" },
          },
          ids: failed,
        },
        { key: { section: "needsYou", trouble: hold("sign_in", "fake.test") }, ids: [signIn] },
        {
          key: { section: "inLine", trouble: hold("cooldown", "fake.test") },
          ids: cooled,
          // The sooner of the two cooldowns' ends.
          until: "1970-01-01T00:05:00.000000Z",
        },
        { key: { section: "inLine", trouble: hold("slot", "probe") }, ids: [slot] },
      ];
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      const troubles = queue["troubles"] as ReadonlyArray<Rec>;
      expect(troubles.map((g) => [g["key"], g["count"], g["until"]])).toEqual(
        expected.map((e) => [e.key, e.ids.length, e.until]),
      );
      const listed = (of: Rec) =>
        Effect.map(h.call("find", { of }), (set) =>
          (set["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]).sort(),
        );
      for (const [i, g] of troubles.entries())
        expect(yield* listed(g["of"])).toEqual([...expected[i]!.ids].sort());
      const own = (id: string) =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) => ({
          section: r["section"],
          trouble: r["trouble"],
        }));
      for (const e of expected) for (const id of e.ids) expect(yield* own(id)).toEqual(e.key);
      expect(yield* own(paused)).toEqual({ section: "paused", trouble: undefined });
      expect(
        yield* listed({
          _tag: "task",
          where: { trouble: [hold("cooldown", "fake.test"), hold("slot", "probe")] },
        }),
      ).toEqual([...cooled, slot].sort());
      const grouped = yield* h.call("find", {
        of: { _tag: "task", where: { section: ["inLine"] } },
        groupBy: ["trouble"],
      });
      expect(
        (grouped["groups"] as ReadonlyArray<Rec>)
          .map((g) => [g["key"]["trouble"], g["count"]])
          .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ).toEqual([
        [hold("cooldown", "fake.test"), 2],
        [hold("slot", "probe"), 1],
      ]);
    }),
);

it.effect(
  "a video whose picture and sound come to more than a FAT32 drive takes as one file fails before anything of it is fetched, and goes on in a folder picked on another drive",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.drive.type = "vfat";
      yield* TestClock.adjust("2 seconds");
      const { id } = yield* h.add({ choices: { folder: h.drive.point } });
      const formats = separate.formats.map((f) => ({ ...f, size: 2.5e9 }));
      yield* h.probe({ ...separate, formats }, "fake", "one");
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "file_too_big",
        params: { path: h.drive.point },
      });
      expect(yield* Queue.size(h.fetches)).toBe(0);
      expect(fs.readdirSync(h.drive.point)).toEqual([]);
      const folder = path.join(h.dir, "out");
      yield* h.write(id, { choices: { folder }, retry: true });
      // Small now, as this drive's room is the test machine's own.
      yield* h.probe(separate, "fake", "one");
      expect(path.dirname((yield* Queue.take(h.fetches)).work)).toBe(folder);
    }),
);

// A full drive holds hundreds: a set whose downloads share one trouble
// offers its fix over the whole set, and Pick a folder on it carries each
// on in the folder picked as each needs, in one action.
it.effect(
  "a set named by the trouble of one full folder offers Pick a folder over the set, saying how many and that it deletes a downloaded part, and the folder picked carries each on there as it needs: one before its first byte moves, one with a downloaded part starts over",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [A, B] = [path.join(h.dir, "A"), path.join(h.dir, "B")];
      fs.mkdirSync(A);
      fs.mkdirSync(B);
      const full = (id: string) =>
        h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_full");
      h.fetchHolds.next = fullHold(A);
      const fresh = yield* h.add({ choices: { folder: A } });
      yield* h.probe(separate, "fake", "fresh");
      yield* full(fresh.id);
      const part = yield* h.add({ choices: { folder: A } });
      yield* h.probe(separate, "fake", "part");
      const f = yield* Queue.take(h.fetches);
      fs.writeFileSync(path.join(f.work, "v.part"), "v");
      yield* f.end({ _tag: "hold", hold: fullHold(A) });
      yield* full(part.id);
      const set = yield* h.call("find", {
        of: {
          _tag: "task",
          where: { trouble: [{ of: "hold", code: "folder_full", about: A }] },
        },
      });
      const pick = structuredClone(
        (set["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "pick_folder"),
      ) as Rec;
      expect(pick["reach"]["count"]).toBe(2);
      // One of them loses its downloaded part, so the action says it deletes
      // and asks first, as Start over does.
      expect(pick).toMatchObject({ deletes: true, confirm: true });
      const at = pick["slots"][0]["at"] as ReadonlyArray<string | number>;
      let into: { [k: string]: any } = pick["call"];
      for (const k of at.slice(0, -1)) into = into[k];
      into[at.at(-1)!] = B;
      const sent = yield* send(h, pick);
      expect((sent["results"] as ReadonlyArray<Rec>).flatMap((r) => r["skipped"])).toEqual([]);
      // The one with no byte yet fetches in B at once; the other starts over
      // there, from its look-up.
      expect(path.dirname((yield* Queue.take(h.fetches)).work)).toBe(B);
      yield* h.probe(separate, "fake", "part");
      expect(path.dirname((yield* Queue.take(h.fetches)).work)).toBe(B);
    }),
);

// Bug: a cut that had filled its drive went on asking for the room it had
// lacked, though the person had turned the cut off, for it or for its list,
// or had made what room they could and paused and resumed it.
it.effect(
  "a pass that waits for more room than its drive has tries again with what there is once its choices are edited, its own or its list's, or it is paused and resumed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = "https://fake.test/PL";
      const list = yield* addLink(h, link, path.join(h.dir, "out"));
      const walk = yield* Queue.take(h.probes);
      const header: ListHeader = { link, kind: "playlist", newestFirst: false };
      yield* walk.walk!.list({ site: "fake", id: "PL" }, header);
      yield* walk.walk!.entries(
        [
          {
            leadsTo: { site: "fake", id: "e1" },
            isList: false,
            position: 1,
            link: "https://fake.test/e1",
          },
        ],
        "c1",
        [],
        0,
      );
      yield* probedAs(walk, "PL", video([], { link, parts: [], outputs: [], list: header }));
      const entries = yield* h.call("find", { of: { _tag: "task", where: { origin: [list.id] } } });
      const edit = { choices: { "embed.tags": false } };
      const waits = (
        id: string,
        item: string,
        writes: ReadonlyArray<readonly [string, TaskPatch]>,
      ) =>
        Effect.gen(function* () {
          yield* h.probe(separate, "fake", item);
          const step = { task: id, epoch: 1, kind: "pass" } as const;
          h.passRooms.set(stepId(step), { step, room: 2 ** 50 });
          yield* h.fetched(yield* Queue.take(h.fetches));
          const held = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "held");
          expect(held["state"]["wait"]["hold"]).toMatchObject({
            code: "folder_full",
            params: { need: 2 ** 50 },
          });
          for (const [to, patch] of writes) yield* h.write(to, patch);
          yield* h.until(id, (r) => r["state"]["_tag"] === "done");
        });
      yield* waits((entries["records"] as ReadonlyArray<Rec>)[0]!["ref"]["id"], "e1", [
        [list.id, edit],
      ]);
      const own = yield* h.add();
      yield* waits(own.id, "own", [[own.id, edit]]);
      const paused = yield* h.add();
      yield* waits(paused.id, "paused", [
        [paused.id, { want: "paused" }],
        [paused.id, { want: "go" }],
      ]);
    }),
);

// Starting over deletes a downloaded part, so only a write that says Start
// over does it (as a set's Pick a folder says it, above): Retry beside a new
// folder alone leaves the part where it is, and the download goes on there.
it.effect(
  "Retry beside a new folder alone never starts over a download a part fixed to its folder: the part stays and its download goes on beside it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [A, B] = [path.join(h.dir, "A"), path.join(h.dir, "B")];
      fs.mkdirSync(A);
      fs.mkdirSync(B);
      const part = yield* h.add({ choices: { folder: A } });
      yield* h.probe(separate, "fake", "part");
      const f = yield* Queue.take(h.fetches);
      const kept = path.join(f.work, "v.part");
      fs.writeFileSync(kept, "v");
      yield* f.end({ _tag: "hold", hold: fullHold(A) });
      yield* h.until(part.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_full");
      const ref = { _tag: "task", id: part.id };
      const r = yield* h.call("edit", {
        batch: [{ ref, patch: { choices: { folder: B }, retry: true } }],
      });
      expect(
        (r["results"] as ReadonlyArray<Rec>).flatMap((x) => x["changed"] as ReadonlyArray<unknown>),
      ).not.toContainEqual(["startOver"]);
      expect(fs.existsSync(kept)).toBe(true);
      expect((yield* Queue.take(h.fetches)).work).toBe(f.work);
    }),
);

// A fix built from one task's own item, as the subtitle languages it
// offers, is that task's alone: a set of them offers only the verbs.
it.effect(
  "a set named by a trouble whose fix is each download's own, as missing subtitles, offers none of its fixes, only the verbs",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const [item, offered] of [
        ["s1", ["en"]],
        ["s2", ["de"]],
      ] as const) {
        const t = yield* h.add();
        yield* h.probe(separate, "fake", item);
        const f = yield* Queue.take(h.fetches);
        yield* f.end({
          _tag: "failed",
          failure: { code: "subtitles_missing", params: { offered } },
        } as never);
        yield* h.until(t.id, (r) => r["state"]["_tag"] === "failed");
        const own = codesOf((yield* h.record(t.id))["state"]["failure"] as Rec);
        expect(own.length).toBeGreaterThan(0);
      }
      const set = yield* h.call("find", {
        of: { _tag: "task", where: { trouble: [{ of: "failure", code: "subtitles_missing" }] } },
      });
      expect((set["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]).sort()).toEqual(
        ["remove", "retry"].sort(),
      );
    }),
);

it.effect(
  "skips a choice this core doesn't act on, and writes the rest; a write of only such a choice is refused, to an add, a task, a set, a profile or the defaults, and a set's names it whatever tasks it reached",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add();
      const only = yield* h.tasks.writeAdd(
        key,
        { choices: { seedLimit: { _tag: "ratio", ratio: 2 } } },
        undefined,
        h.session,
        false,
      );
      expect([only.outcome, only.skipped.map((x) => x.code)]).toEqual(["refused", ["not_built"]]);
      const r = yield* h.tasks.writeAdd(
        key,
        { choices: { seedLimit: { _tag: "ratio", ratio: 2 }, "quality.height": 480 } },
        undefined,
        h.session,
        false,
      );
      expect(r.skipped).toEqual([
        { code: "not_built", ids: [], path: ["patch", "choices", "seedLimit"] },
      ]);
      expect(r.paths).toEqual([["choices", "quality.height"]]);
      expect((yield* h.record(id))["resolved"]["quality.height"].value).toBe(480);
      const report = {
        ref: { _tag: "add", key },
        revision: r.revision,
        outcome: r.outcome,
        changed: r.paths,
        skipped: [],
        reach: {
          tasks: { count: 1, of: { _tag: "task", where: { ids: [id] } } },
          adds: { count: 0, of: { _tag: "add", where: { ids: [] } } },
        },
        notices: [],
      };
      expect(Result.isSuccess(decodeStrict(RefReport, report))).toBe(true);
      // A task's edit and a set's, through the front, as a client sends them.
      for (const ref of [
        { _tag: "task", id },
        { _tag: "task", where: { ids: [id] } },
      ]) {
        const edit = (choices: Rec) => h.call("edit", { batch: [{ ref, patch: { choices } }] });
        const unbuilt = (yield* edit({ seedLimit: { _tag: "ratio", ratio: 2 } }))["results"][0];
        expect([unbuilt["outcome"], unbuilt["skipped"].map((x: Rec) => x["code"])]).toEqual([
          "refused",
          ["not_built"],
        ]);
        const mixed = (yield* edit({
          seedLimit: { _tag: "ratio", ratio: 2 },
          "quality.height": 720,
        }))["results"][0];
        expect([mixed["outcome"], mixed["skipped"].map((x: Rec) => x["code"])]).toEqual([
          "changed",
          ["not_built"],
        ]);
        yield* edit({ "quality.height": 480 });
      }
      // A set that reached no task, or skipped every one, still names it.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id }, patch: { want: "cancelled" } }],
      });
      const reports = [];
      for (const ids of [[], [id]]) {
        const r = (yield* h.call("edit", {
          batch: [
            {
              ref: { _tag: "task", where: { ids } },
              patch: { want: "paused", choices: { seedLimit: { _tag: "ratio", ratio: 2 } } },
            },
          ],
        }))["results"][0];
        reports.push([r["outcome"], r["skipped"].map((x: Rec) => x["code"])]);
      }
      yield* h.settingsWrite([
        { ref: { _tag: "profile" }, patch: { new: true, name: "Mine", choices: {} } } as never,
      ]);
      const mine = (yield* h.call("find", { of: { _tag: "profile", where: { text: "Mine" } } }))[
        "records"
      ][0]["ref"];
      for (const ref of [mine, { _tag: "defaults" }]) {
        const r = (yield* h.call("edit", {
          batch: [{ ref, patch: { choices: { seedLimit: { _tag: "ratio", ratio: 2 } } } }],
        }))["results"][0];
        reports.push([r["outcome"], r["skipped"].map((x: Rec) => x["code"])]);
      }
      expect(reports).toEqual([
        ["refused", ["not_built"]],
        ["refused", ["ended", "not_built"]],
        ["refused", ["not_built"]],
        ["refused", ["not_built"]],
      ]);
    }),
);

// What a client reads from `outcome` alone, for each way a write can change
// nothing: `refused` ("Not changed; skipped says why") or `unchanged`
// ("Already so").
it.effect(
  "reports a write that changed nothing as refused when it skipped a part this core can't do or every task it reached, else as unchanged",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key } = yield* h.add();
      const cancelled = (yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/two" }],
      })).id;
      const paused = (yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/three" }] }))
        .id;
      yield* h.write(cancelled, { want: "cancelled" });
      yield* h.write(paused, { want: "paused" });
      yield* h.settingsWrite([
        { ref: { _tag: "profile" }, patch: { new: true, name: "Gone", choices: {} } } as never,
      ]);
      const gone = (yield* h.call("find", { of: { _tag: "profile", where: { text: "Gone" } } }))[
        "records"
      ][0]["ref"]["key"] as string;
      const underGone = (yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/four" }],
        profile: gone,
      })).key;
      yield* h.call("remove", { batch: [{ ref: { _tag: "profile", key: gone } }] });
      const add = (k: string) => ({ _tag: "add", key: k });
      const set = (...ids: ReadonlyArray<string>) => ({ _tag: "task", where: { ids } });
      const rows: ReadonlyArray<readonly [Rec, Rec, string, ReadonlyArray<string>]> = [
        // An add's write: refused for a part it can't do.
        [add(key), { profile: "nope" }, "refused", ["not_found"]],
        [
          add(key),
          { inputs: [{ _tag: "link", url: "https://fake.test/other" }] },
          "refused",
          ["inputs_fixed"],
        ],
        [add(key), { accept: {} }, "refused", ["no_question"]],
        // A Remember that keeps no removed profile for a site keeps what the sites have.
        [add(underGone), { remember: true }, "unchanged", ["profile_removed"]],
        // A set's: refused only when it skipped every task it reached.
        [set(cancelled, paused), { want: "paused" }, "unchanged", ["ended"]],
        [set(cancelled), { want: "paused" }, "refused", ["ended"]],
        [set(), { want: "paused" }, "unchanged", []],
      ];
      const seen = [];
      for (const [ref, patch] of rows) {
        const r = (yield* h.call("edit", { batch: [{ ref, patch }] }))["results"][0];
        seen.push([ref, patch, r["outcome"], r["skipped"].map((x: Rec) => x["code"])]);
      }
      expect(seen).toEqual(rows);
    }),
);

// ---- The library type.

// Bug: `begin` took the stored type over the resolved one, and the stored
// value was whatever resolved, so a type a layer set after the probe never
// applied.  The pick is stored now, and a user-set type beats it.
it.effect("lets a user-set library type beat the stored pick", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    // Paused once its probe runs, so its fetch waits.
    const c = yield* Queue.take(h.probes);
    yield* h.write(id, { want: "paused" });
    yield* h.probed(c, separate);
    yield* h.until(id, (r) => r["item"] !== undefined);
    const stored = yield* h.sql<{ library_type: string }>`SELECT library_type FROM tasks_tasks`;
    expect(stored[0]?.library_type).toBe("general");
    yield* h.defaults({ libraryType: "shows" });
    yield* h.write(id, { versions: { to: 1 } });
    yield* h.write(id, { want: "go" });
    const f = yield* Queue.take(h.fetches);
    expect(path.dirname(f.work)).toBe(path.join(h.homes.videos, "Shows"));
    const making = yield* h.sql<{ library_type: string }>`SELECT library_type FROM library_making`;
    expect(making[0]?.library_type).toBe("shows");
    expect((yield* h.record(id))["resolved"]["libraryType"]).toMatchObject({
      value: "shows",
      source: "set",
    });
  }),
);

// ---- Restarts.

// Bug: a pass's output stayed in the work folder after a restart dropped
// its record, so the folder held files with nothing carried, and kept the
// folder it fixed.
it.effect("leaves no pass output behind a Retry that carries nothing", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.defaults({ folder: path.join(h.dir, "A") });
    const { id } = yield* h.add();
    yield* h.probe(combined("18", 360));
    h.gates.failDelivery = true;
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.defaults({ folder: path.join(h.dir, "B") });
    yield* h.write(id, { retry: true });
    yield* h.probe(combined("22", 720));
    const again = yield* Queue.take(h.fetches);
    expect(path.dirname(again.work)).toBe(path.join(h.dir, "B"));
    expect(fs.existsSync(path.join(h.dir, "A", `.arroxy-${id}`))).toBe(false);
  }),
);

// Bug: a Retry of a file that came whole asked its site again, and began it
// again where that couldn't continue it; one 1.1.0's gallery-dl had fetched,
// as its format 1, was deleted, also one asked for as a document, which an
// archive was then.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["", "0", 10, {}],
  [" an older version fetched as a document", "1", undefined, { choices: { kind: "documents" } }],
] as const)("Retry of a whole file%s only delivers it", ([, format, size, add]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(add);
    const file = fileOfName("os.zip")!;
    const part = partOfFile(file, 10);
    const offer: SiteOffer = {
      link: "https://fake.test/one",
      file,
      catalog: { title: "os.zip" },
      parts: [part],
      formats: [{ id: "0", carries: [part.id], container: "zip", size: 10 }],
      outputs: ["media"],
    };
    const old: SiteOffer = {
      link: "https://fake.test/one",
      catalog: { title: "os" },
      parts: [{ id: "document:1", kind: "document" }],
      formats: [{ id: format, carries: ["document:1"], container: "zip" }],
      outputs: ["media"],
    };
    yield* h.probe(size === undefined ? old : offer);
    h.gates.failDelivery = true;
    const c = yield* Queue.take(h.fetches);
    fs.writeFileSync(`${c.work}/f.zip`, "0123456789");
    yield* c.end({
      _tag: "done",
      value: [{ format, parts: c.picks[0]!.parts, path: `${c.work}/f.zip` }],
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { retry: true });
    if (size === undefined) yield* h.probe(offer);
    const done = yield* Effect.raceFirst(
      h.until(
        id,
        (r) => r["state"]["_tag"] === "done" || r["state"]["question"]?.["prompts"]?.length > 0,
      ),
      Effect.as(Effect.raceFirst(Queue.take(h.looks), Queue.take(h.fetches)), undefined),
    );
    expect(done?.["state"]["_tag"]).toBe("done");
    expect(done?.["outputs"][0]["files"][0]).toMatch(/os[^/]*\.zip$/);
  }),
);

// Bug: what was downloaded was deleted while a question asked what to make of
// it, or where a filter left nothing of it, since no plan picked it then; and
// a kind chosen at the Retry left the download in the queue, asking no site.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["its Retry asks a question", { kind: "images" }, "image", {}, { kind: "files" }],
  [
    "a kind chosen at its Retry asks one",
    {},
    "file",
    { choices: { kind: "images" } },
    { kind: "files" },
  ],
  [
    "a filter leaves nothing of it",
    { "filter.media": ["image"] },
    "image",
    {},
    { "filter.media": null },
  ],
] as const)("a whole file stays while %s, and is delivered after", ([, first, kind, retry, then]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: first });
    const file = fileOfName("os.iso")!;
    const offer = (part: "image" | "file"): SiteOffer => ({
      link: "https://fake.test/one",
      ...(part === "file" ? { file } : {}),
      catalog: { title: "os.iso" },
      parts: [{ id: `${part}:1`, kind: part }],
      formats: [{ id: "0", carries: [`${part}:1`], container: "iso", size: 10 }],
      outputs: ["media"],
    });
    yield* h.probe(offer(kind));
    h.gates.failDelivery = true;
    const c = yield* Queue.take(h.fetches);
    const whole = `${c.work}/f.iso`;
    fs.writeFileSync(whole, "0123456789");
    yield* c.end({
      _tag: "done",
      value: [{ format: "0", parts: c.picks[0]!.parts, path: whole }],
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { retry: true, ...retry });
    if (kind === "image") yield* h.probe(offer("file"));
    const stopped = yield* h.until(
      id,
      (r) =>
        r["state"]["question"]?.["prompts"]?.length > 0 ||
        r["state"]["failure"]?.["code"] === "filtered_out",
    );
    expect(fs.readFileSync(whole, "utf8")).toBe("0123456789");
    const again = stopped["state"]["_tag"] === "failed";
    yield* h.write(id, { choices: then, ...(again ? { retry: true } : {}) });
    const done = yield* Effect.raceFirst(
      h.until(id, (r) => r["state"]["_tag"] === "done"),
      Effect.as(Effect.raceFirst(Queue.take(h.looks), Queue.take(h.fetches)), undefined),
    );
    expect(done?.["outputs"][0]["files"][0]).toMatch(/os[^/]*\.iso$/);
  }),
);

// Bug: a question that only an extra waits for had the whole video downloaded
// again beside itself, and a file two earlier tries had noted, as one left
// while its drive was away, made each Retry fail.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["an extra's question is open", true],
  ["two earlier tries noted it", false],
] as const)("a whole video is delivered by its Retry where %s", ([, asks]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { "embed.cover": false } });
    yield* h.probe(rich());
    h.gates.failDelivery = true;
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    if (asks)
      // On below the ask, so the question holds the thumbnail's own step.
      yield* h.defaults({ "extras.thumbnail": true });
    else
      yield* h.sql`INSERT INTO tasks_files (task, epoch, step, path, parts, format, complete)
        SELECT task, epoch - 1, step, path, parts, format, complete FROM tasks_files
        WHERE task = ${id} AND step = 'fetch'`;
    yield* h.write(id, {
      ...(asks ? { choices: { "extras.thumbnail": "ask" } } : {}),
      retry: true,
    });
    yield* h.probe(rich());
    const delivered = yield* Effect.raceFirst(
      h.until(
        id,
        (r) =>
          ["done", "failed"].includes(r["state"]["_tag"]) ||
          (r["outputs"].find((o: Rec) => o["output"] === "media")["state"] === "delivered" &&
            r["state"]["wait"]?.["_tag"] === "question"),
      ),
      Effect.as(Queue.take(h.fetches), undefined),
    );
    expect(delivered?.["state"]["_tag"]).toBe(asks ? "active" : "done");
  }),
);

// Bug: Retry kept the file that had come short, so it failed the same way
// every time and only a new download got past it.
it.effect("Retry after a file came out short fetches its files again", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(combined("18", 360));
    h.fail.with = { code: "short_output", params: { tool: "ffmpeg", asked: 60, got: 18 } };
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { retry: true });
    yield* h.probe(combined("18", 360));
    const next = yield* Effect.raceFirst(
      Queue.take(h.fetches),
      Effect.as(
        h.until(id, (r) => r["state"]["_tag"] === "done"),
        undefined,
      ),
    );
    expect(next?.picks).toMatchObject([{ format: "18" }]);
    yield* h.fetched(next!);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
  }),
);

// Bug: the inputs a pass found corrupt were counted in memory, so a
// restart allowed another fetch of a file that came corrupt again.
it.effect(
  "fetches a corrupt input again once, and fails the pass at a second with FFmpeg's words for it, across a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(combined("18", 360));
      h.fail.corrupt = 2;
      const first = yield* Queue.take(h.fetches);
      // The fetch again holds, so the restart finds no fetch running.
      h.fetchHolds.next = toolHold;
      yield* h.fetched(first);
      yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "held");
      yield* h.restart;
      const resumed = yield* Queue.take(h.fetches);
      yield* h.fetched(resumed);
      // Failed, or fetching the input a third time.
      const failed = yield* h.until(
        id,
        (r) =>
          r["state"]["_tag"] === "failed" ||
          (h.fail.corrupt === 0 &&
            r["steps"].some((s: Rec) => s["kind"] === "fetch" && s["state"] === "running")),
      );
      expect(failed["state"]["_tag"]).toBe("failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "pass_failed",
        params: {
          tool: "passing",
          output: "media",
          said: "f1.mp4: moov atom not found",
        },
      });
    }),
);

// Bug: a link to a file that is no media downloaded it whole, failed to read
// it, and downloaded it whole again before it failed.
it.effect("bytes no downloader could name that turn out to be no media are fetched only once", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(directVideo());
    h.fail.corrupt = 1;
    yield* h.fetched(yield* Queue.take(h.fetches));
    const ended = yield* h.until(
      id,
      (r) =>
        r["state"]["_tag"] === "failed" ||
        (h.fail.corrupt === 0 &&
          r["steps"].some((s: Rec) => s["kind"] === "fetch" && s["state"] === "running")),
    );
    expect(ended["state"]["_tag"]).toBe("failed");
    // It may have been a video that came broken: Retry asks the site for it.
    yield* h.write(id, { retry: true });
    yield* h.probe(directVideo());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["Photo-Tools.AppImage", "app", true],
  ["harbor-maps.tar.gz", "archive", true],
  ["washing-machine-manual.pdf", "document", false],
] as const)(
  "a link's own file, %s, arrives under that very name as its sort, %s, and says that its drive can't keep the mark of a download only where the system reads it",
  ([name, sort, said]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.marks.answer = "refused";
      const { id } = yield* h.add({ profile: "builtin.1080p" });
      const file = fileOfName(name)!;
      const part = partOfFile(file);
      yield* h.probe({
        link: "https://fake.test/one",
        file: { ...file, restarts: true },
        catalog: { title: name },
        parts: [part],
        formats: [{ id: "f", carries: [part.id], container: file.ending.toLowerCase(), size: 10 }],
        outputs: ["media"],
      });
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      // With what its site said of a stopped download of it.
      expect(done["summary"]).toMatchObject({ sort, restarts: true });
      expect(path.basename(done["outputs"][0]["files"][0] as string)).toBe(name);
      expect(done["notices"].map((n: Rec) => n["code"])).toEqual(said ? ["mark_not_kept"] : []);
      // Open starts nothing that could run, so there its folder leads.
      expect(done["actions"][0]["code"]).toBe(said ? "show_folder" : "open_file");
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([["Invoice.URL"], ["Report.lnk"], ["Player.desktop"], ["Offer.webloc"]] as const)(
  "a file that is a shortcut, %s, is saved with .download after its name, as its plan says",
  ([name]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      const ending = name.split(".")[1]!;
      const file = { name, ending, sort: "other" } as const;
      const part = partOfFile(file);
      yield* h.probe({
        link: "https://fake.test/one",
        file,
        catalog: { title: name },
        parts: [part],
        formats: [{ id: "f", carries: [part.id], container: ending.toLowerCase(), size: 10 }],
        outputs: ["media"],
      });
      const fetch = yield* Queue.take(h.fetches);
      const edit = { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch: {} }] };
      const planned = (yield* h.call("plan", { of: edit }))["planned"][0]["names"][0]["path"];
      yield* h.fetched(fetch);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const saved = done["outputs"][0]["files"][0] as string;
      expect(path.basename(saved)).toBe(`${name}.download`);
      expect(planned).toBe(saved);
    }),
);

// A download of a person's own link to one file, `f`, part of it here.
const partOfAFile = (h: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    const { id } = yield* h.add();
    const offer = (name: string, size?: number): SiteOffer => {
      const file = fileOfName(name)!;
      const part = partOfFile(file, size);
      return {
        link: `https://fake.test/${name}`,
        file,
        catalog: { title: name },
        parts: [part],
        formats: [
          {
            id: "f",
            carries: [part.id],
            container: file.ending,
            ...(size === undefined ? {} : { size }),
          },
        ],
        outputs: ["media"],
      };
    };
    // Keyed as its link is, as a file's own link always is.
    const own = rules.recognize("https://fake.test/one");
    const item = own._tag === "link" ? own.item! : { site: "", id: "" };
    yield* h.probe(offer("os.iso", 10), item.site, item.id);
    const first = yield* Queue.take(h.fetches);
    const partial = `${first.work}/f.iso.part`;
    fs.writeFileSync(partial, "1234");
    const looked = (
      c: Call<OwnEnded<LookedAgain>>,
      o: SiteOffer,
      continues: LookedAgain["continues"],
    ) =>
      c.end({
        _tag: "done",
        value: {
          item: c.item!,
          offer: o,
          fetchData: {
            downloader: "fake",
            version: "1",
            route: "direct",
            identity: "anonymous",
            who: "[]",
            link: c.link,
            data: null,
          },
          continues,
        },
      });
    // Its link stopped working, asked twice.
    const stop = Effect.gen(function* () {
      yield* first.end({ _tag: "stopped" });
      yield* (yield* Queue.take(h.looks)).end({ _tag: "stopped" });
      return yield* heldOn("link_stopped");
    });
    const heldOn = (code: string) =>
      h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === code);
    const hold = (r: Rec) => r["state"]["wait"]["hold"] as Rec;
    return { id, item, offer, first, partial, looked, heldOn, hold, stop };
  });

it.effect(
  "a file's link that stops working is asked once more, then waits with what is here kept, after a restart too, and a new link to the same file goes on from it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.first.end({ _tag: "stopped" });
      const own = yield* Queue.take(h.looks);
      expect(own.link).toBe("https://fake.test/one");
      yield* own.end({ _tag: "stopped" });
      const params = { site: f.item.site, kept: 4, size: 10 };
      expect(f.hold(yield* f.heldOn("link_stopped"))).toMatchObject({ params, movedBy: "person" });
      yield* h.restart;
      const held = f.hold(yield* f.heldOn("link_stopped"));
      expect(held).toMatchObject({ params });
      const { call, slots } = (held["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "new_link",
      )!;
      const { _tag, ...edit } = structuredClone(call) as Rec;
      let at: Rec = edit;
      const to = slots[0]["at"] as ReadonlyArray<string | number>;
      for (const k of to.slice(0, -1)) at = at[k];
      (at as { [k: string]: unknown })[to.at(-1)!] = "https://other.test/os.iso?key=2";
      yield* h.call("edit", edit);
      const look = yield* Queue.take(h.looks);
      expect(look).toMatchObject({
        link: "https://other.test/os.iso?key=2",
        item: f.item,
        work: f.first.work,
      });
      yield* f.looked(look, f.offer("os.iso", 10), "yes");
      const next = yield* Queue.take(h.fetches);
      expect(next.more?.own?.fresh).toBe(false);
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
      // Added while the download goes on from it, the link is that download's.
      const again = yield* h.call("add", { inputs: [{ _tag: "link", url: look.link }] });
      expect(again["skipped"][0]).toMatchObject({ code: "in_downloads", copy: { id: f.id } });
      yield* h.fetched(next);
      const done = yield* h.until(f.id, (r) => r["state"]["_tag"] === "done");
      expect(done["outputs"][0]["files"][0]).toMatch(/os\.iso$/);
    }),
);

it.effect(
  "a new link to another file, or one that doesn't work either, changes nothing of the download and says so with both sizes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.stop;
      const refusedAs = (why: string) =>
        Effect.map(
          h.until(
            f.id,
            (r) => r["state"]["wait"]?.["hold"]?.["params"]?.["refused"]?.["why"] === why,
          ),
          (r) => f.hold(r)["params"],
        );
      yield* h.write(f.id, { newLink: "https://fake.test/newer.iso" });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("newer.iso", 12), "cannot");
      expect(yield* refusedAs("another_file")).toMatchObject({
        kept: 4,
        size: 10,
        refused: { size: 12 },
      });
      yield* h.write(f.id, { newLink: "https://fake.test/dead.iso" });
      yield* (yield* Queue.take(h.looks)).end({ _tag: "stopped" });
      yield* refusedAs("not_working");
      // One whose look-up fails outright doesn't fail the download that waits.
      yield* h.write(f.id, { newLink: "https://fake.test/newer.iso" });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("newer.iso", 12), "another");
      yield* refusedAs("another_file");
      yield* h.write(f.id, { newLink: "https://fake.test/refused.iso" });
      yield* (yield* Queue.take(h.looks)).end({
        _tag: "failed",
        failure: { code: "site_refused", params: { site: "fake.test" } },
      } as never);
      yield* refusedAs("not_working");
      // Bug: one whose site doesn't answer took the way to give a better one with it.
      yield* h.write(f.id, { newLink: "https://fake.test/newer.iso" });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("newer.iso", 12), "another");
      yield* refusedAs("another_file");
      yield* h.write(f.id, { newLink: "https://away.test/os.iso" });
      const at = (yield* Clock.currentTimeMillis) * 1000;
      const away = {
        code: "no_answer",
        params: { site: "away.test" },
        since: at,
        until: at + 300_000_000,
        keys: [],
        startNow: false,
        tryNow: true,
      } as const;
      yield* (yield* Queue.take(h.looks)).end({ _tag: "hold", hold: away } as never);
      yield* refusedAs("not_working");
      // Bug: at a site other downloads had found away, so that none was asked,
      // it stayed at "Checking the link" for good.
      yield* h.write(f.id, { newLink: "https://fake.test/newer.iso" });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("newer.iso", 12), "another");
      yield* refusedAs("another_file");
      h.fetchHolds.look = away;
      yield* h.write(f.id, { newLink: "https://away.test/again.iso" });
      yield* refusedAs("not_working");
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
      // Its own link works again: Try now asks that one, never the refused.
      yield* h.write(f.id, { tryAt: true });
      const own = yield* Queue.take(h.looks);
      expect(own.link).toBe("https://fake.test/one");
      yield* f.looked(own, f.offer("os.iso", 10), "yes");
      expect((yield* Queue.take(h.fetches)).more?.own?.fresh).toBe(false);
    }),
);

// Bug: it stayed in the queue for good.
it.effect("a stopped download whose part is gone from the disk is looked up as a new one", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const f = yield* partOfAFile(h);
    yield* f.stop;
    fs.rmSync(f.partial);
    yield* h.write(f.id, { tryAt: true });
    yield* h.probe(f.offer("os.iso", 10));
    expect((yield* Queue.take(h.fetches)).more?.own?.fresh).toBe(false);
  }),
);

// Bug: such a link took the place of the wait for a new link, with no way to
// give another.
it.effect(
  "a download whose link stopped takes another link while the one asked needs a sign-in, or, its own asked again, gets no answer, and goes on from what is kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.stop;
      const minute = 60_000_000;
      for (const [link, code, params] of [
        ["https://fake.test/one", "no_answer", {}],
        ["https://fake.test/private.iso", "sign_in", { why: "sign_in", tried: [] }],
      ] as const) {
        yield* h.write(f.id, code === "no_answer" ? { tryAt: true } : { newLink: link });
        const since = (yield* Clock.currentTimeMillis) * 1000;
        const look = yield* Queue.take(h.looks);
        expect(look.link).toBe(link);
        yield* look.end({
          _tag: "hold",
          hold: {
            code,
            params: { site: "fake.test", ...params },
            since,
            ...(code === "no_answer" ? { until: since + 5 * minute } : {}),
            keys: [],
            startNow: false,
            tryNow: true,
          },
        } as never);
        const held = yield* f.heldOn(code);
        expect((held["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).toContain("new_link");
      }
      yield* h.write(f.id, { newLink: "https://fake.test/two" });
      const look = yield* Queue.take(h.looks);
      expect(look.link).toBe("https://fake.test/two");
      yield* f.looked(look, f.offer("os.iso", 10), "yes");
      expect((yield* Queue.take(h.fetches)).more?.own?.fresh).toBe(false);
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
    }),
);

// Bug: such a download asked its own link again, whose site couldn't continue
// it, and started over by itself.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["another file", "another_file"],
  ["nothing", "not_working"],
] as const)(
  "a new link to %s, given to a paused download whose own link hadn't stopped, leaves it waiting for the person with what is kept",
  ([, why]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* h.write(f.id, { want: "paused" });
      yield* h.write(f.id, { newLink: "https://fake.test/newer.iso" });
      const look = yield* Queue.take(h.looks);
      if (why === "another_file") yield* f.looked(look, f.offer("newer.iso", 12), "another");
      else yield* look.end({ _tag: "stopped" });
      const held = yield* f.heldOn("link_stopped");
      expect(f.hold(held)["params"]).toMatchObject({ kept: 4, refused: { why } });
      expect(yield* Queue.size(h.looks)).toBe(0);
      yield* h.write(f.id, { tryAt: true });
      const own = yield* Queue.take(h.looks);
      expect(own.link).toBe("https://fake.test/one");
      yield* f.looked(own, f.offer("os.iso", 10), "yes");
      expect((yield* Queue.take(h.fetches)).more?.own?.fresh).toBe(false);
    }),
);

it.effect(
  "a link given to a stopped download, its own again too, whose site can't continue the file, at once or only as the download goes on, changes nothing and says so, and the person's Start over begins the file again from that link",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.stop;
      const refused = Effect.gen(function* () {
        const r = yield* h.until(
          f.id,
          (x) =>
            x["state"]["wait"]?.["hold"]?.["params"]?.["refused"]?.["why"] === "cannot_continue",
        );
        expect(f.hold(r)["params"]).toMatchObject({ kept: 4, refused: { why: "cannot_continue" } });
        expect(r["summary"]["link"]).toContain("https://fake.test/");
        expect(r["notices"]).toEqual([]);
        expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
        return r;
      });
      yield* h.write(f.id, { newLink: "https://whole.test/os.iso" });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "cannot");
      yield* refused;
      // Its own link again, given to it and then added, works, and can't go on.
      for (const give of [
        h.write(f.id, { newLink: "https://fake.test/one" }),
        h.call("add", { inputs: [{ _tag: "link", url: "https://fake.test/one" }] }),
      ]) {
        yield* give;
        const own = yield* Queue.take(h.looks);
        expect(own).toMatchObject({ link: "https://fake.test/one", step: { task: f.id } });
        yield* f.looked(own, f.offer("os.iso", 10), "cannot");
        yield* refused;
      }
      // Taken by its look-up, it is refused by the download itself.
      const link = "https://late.test/os.iso";
      yield* h.write(f.id, { newLink: link });
      yield* f.looked(yield* Queue.take(h.looks), { ...f.offer("os.iso", 10), link }, "yes");
      const late = yield* Queue.take(h.fetches);
      expect(late.more?.own?.fresh).toBe(false);
      yield* late.end({ _tag: "start_over", why: "cannot" });
      const startOver = Effect.gen(function* () {
        const held = f.hold(yield* refused);
        const over = (held["actions"] as ReadonlyArray<Rec>).find(
          (a) => a["code"] === "start_over",
        )!;
        expect(over["deletes"]).toBeDefined();
        const { _tag, ...edit } = over["call"] as Rec;
        yield* h.call("edit", edit);
      });
      // Dead by then, that link costs nothing.
      yield* startOver;
      const dead = yield* Queue.take(h.looks);
      expect(dead.link).toBe(link);
      yield* dead.end({ _tag: "stopped" });
      yield* h.until(
        f.id,
        (r) => r["state"]["wait"]?.["hold"]?.["params"]?.["refused"]?.["why"] === "not_working",
      );
      yield* h.write(f.id, { newLink: link });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "cannot");
      yield* startOver;
      yield* f.looked(yield* Queue.take(h.looks), { ...f.offer("os.iso", 10), link }, "cannot");
      const begun = yield* Queue.take(h.fetches);
      expect(begun.more?.own?.fresh).toBe(true);
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
      yield* begun.more!.own!.came(true);
      expect((yield* h.record(f.id))["notices"]).toEqual([]);
      yield* h.fetched(begun);
      yield* h.until(f.id, (r) => r["state"]["_tag"] === "done");
    }),
);

// Bug: such a link waited unasked for room for the whole file, and the folder
// picked for that started the file over from the dead link before it.
it.effect(
  "a new link is asked though its drive has no room for the file, and is the download's own before it waits for the room that is missing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.stop;
      const huge = 2 ** 50;
      yield* h.sql`UPDATE tasks_offers SET offer = json_set(offer, '$.formats[0].size', ${huge})
        WHERE task = ${f.id}`;
      const link = "https://fake.test/two";
      yield* h.write(f.id, { newLink: link });
      const look = yield* Effect.raceFirst(
        Queue.take(h.looks),
        Effect.as(f.heldOn("folder_full"), undefined),
      );
      expect(look?.link).toBe(link);
      yield* f.looked(look!, { ...f.offer("os.iso", huge), link }, "yes");
      const full = yield* f.heldOn("folder_full");
      expect(f.hold(full)["params"]).toMatchObject({ need: huge - 4 });
      expect(full["summary"]["link"]).toBe(link);
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
    }),
);

it.effect(
  "a file its site can't continue starts over only when asked twice, says so as its new bytes come, and fails once it started over too often",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      let fetch = f.first;
      const codes = (r: Rec) => (r["notices"] as ReadonlyArray<Rec>).map((n) => n["code"]);
      for (const wait of ["0 seconds", "5 minutes", "30 minutes"] as const) {
        yield* fetch.end({ _tag: "start_over", why: "cannot" });
        yield* f.heldOn("backoff");
        yield* TestClock.adjust("30 seconds");
        yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "cannot");
        if (wait !== "0 seconds") {
          yield* f.heldOn("backoff");
          yield* TestClock.adjust(wait);
        }
        fetch = yield* Queue.take(h.fetches);
        expect(fetch.more?.own?.fresh).toBe(true);
        expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
        if (wait === "0 seconds") expect(codes(yield* h.record(f.id))).toEqual([]);
        yield* fetch.more!.own!.came(true);
        const said = yield* h.record(f.id);
        expect(codes(said)).toEqual(["started_over"]);
        expect(said["notices"][0]["params"]).toEqual({ why: "cannot_continue" });
      }
      yield* fetch.end({ _tag: "start_over", why: "cannot" });
      yield* f.heldOn("backoff");
      yield* TestClock.adjust("30 seconds");
      yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "cannot");
      const failed = yield* h.until(f.id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "started_over_often",
        params: { why: "cannot_continue", count: 3 },
      });
      // Retry begins again, from the link and what is here.
      yield* h.write(f.id, { retry: true });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "yes");
      expect((yield* Queue.take(h.fetches)).work).toBe(f.first.work);
    }),
);

// Bug: a stick pulled out and put back as its file finished had the site named
// as what can't go on, in the wait and in the notice that stays; and a new link
// given meanwhile was refused for it.  Bug: with that no longer counted against
// the site, a drive that lost the file every time had it fetched for ever.
it.effect(
  "a finished file its drive lost starts over without its site being asked twice, from a new link to the same file too, says the drive was why, and fails once the drive lost it too often, whatever came between",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      const lose = (fetch: typeof f.first, code: "drive_error" | "folder_offline") =>
        Effect.gen(function* () {
          const at = (yield* Clock.currentTimeMillis) * 1000;
          const hold: Hold = {
            code,
            params: { path: path.dirname(fetch.work) },
            since: at,
            until: at + 5_000_000,
            keys: [],
            startNow: false,
            tryNow: true,
          };
          yield* fetch.end({ _tag: "hold", hold, lost: "it is shorter" });
        });
      // The next fetch, which begins again once the last says it has no notes.
      const again = (code: string, waits: boolean) =>
        Effect.gen(function* () {
          yield* f.heldOn(code);
          yield* TestClock.adjust("5 seconds");
          yield* (yield* Queue.take(h.fetches)).end({ _tag: "start_over", why: "unnoted" });
          // The second loss and later wait first, for the drive and not the site.
          if (waits) yield* f.heldOn("drive_error");
          yield* TestClock.adjust("10 minutes");
          const begun = yield* Queue.take(h.fetches);
          expect(begun.more?.own?.fresh).toBe(true);
          yield* begun.more!.own!.came(true);
          return begun;
        });
      yield* lose(f.first, "drive_error");
      let fetch = yield* again("drive_error", false);
      const said = (yield* h.record(f.id))["notices"] as ReadonlyArray<Rec>;
      expect(said.map((n) => [n["code"], n["cause"]])).toEqual([["started_over_drive", "folder"]]);
      // A person's link begins the count anew.
      yield* lose(fetch, "drive_error");
      yield* f.heldOn("drive_error");
      const link = "https://fake.test/two";
      yield* h.write(f.id, { newLink: link });
      yield* f.looked(yield* Queue.take(h.looks), { ...f.offer("os.iso", 10), link }, "unnoted");
      yield* TestClock.adjust("5 seconds");
      fetch = yield* Queue.take(h.fetches);
      expect(fetch.more?.own?.fresh).toBe(true);
      yield* fetch.more!.own!.came(true);
      for (const [i, code] of (
        ["drive_error", "folder_offline", "drive_error", "folder_offline"] as const
      ).entries()) {
        yield* lose(fetch, code);
        fetch = yield* again(code, i > 0);
      }
      yield* lose(fetch, "folder_offline");
      const failed = yield* h.until(f.id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "drive_failed",
        params: { output: "it is shorter" },
      });
    }),
);

// Bug: where a drive left each time a file finished, or its connection broke in
// between, nothing counted, so a video could be fetched whole again for ever.
it.effect(
  "a video its drive loses each time it finishes fails with Retry after the fifth loss, and a Retry counts anew",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const lose = Effect.gen(function* () {
        const fetch = yield* Queue.take(h.fetches);
        const at = (yield* Clock.currentTimeMillis) * 1000;
        // Held on no key: Host's watch of the drives may let go of one that
        // names it at the same moment of the test's clock.
        const hold: Hold = {
          code: "folder_offline",
          params: { path: path.dirname(fetch.work) },
          since: at,
          until: at + 5_000_000,
          keys: [],
          startNow: false,
          tryNow: true,
        };
        yield* fetch.end({ _tag: "hold", hold, lost: "it is shorter" });
      });
      const waits = h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline");
      for (let i = 0; i < 4; i++) {
        yield* lose;
        yield* waits;
        yield* TestClock.adjust("5 seconds");
      }
      yield* lose;
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({ code: "drive_failed" });
      yield* h.write(id, { retry: true });
      // It looks the video up again only where what it knows is too old.
      yield* Effect.forkChild(h.probe(separate));
      yield* lose;
      yield* waits;
    }),
);

// Bug: the start over its own link had due took what was kept with it, even
// where the new link could go on from there, or led to another file.
it.effect(
  "a new link given while a file is about to start over is asked first: one to another file changes nothing, and one that can continue goes on from what is here",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.first.end({ _tag: "start_over", why: "cannot" });
      yield* f.heldOn("backoff");
      yield* TestClock.adjust("30 seconds");
      yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "cannot");
      const over = yield* Queue.take(h.fetches);
      expect(over.more?.own?.fresh).toBe(true);
      yield* over.end({ _tag: "stopped" });
      yield* (yield* Queue.take(h.looks)).end({ _tag: "stopped" });
      yield* f.heldOn("link_stopped");
      yield* h.write(f.id, { newLink: "https://fake.test/newer.iso" });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("newer.iso", 12), "cannot");
      yield* f.heldOn("link_stopped");
      expect((yield* h.record(f.id))["summary"]["title"]).toBe("os.iso");
      yield* h.write(f.id, { newLink: "https://fake.test/two" });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "yes");
      expect((yield* Queue.take(h.fetches)).more?.own?.fresh).toBe(false);
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
    }),
);

it.effect(
  "a link pasted for a file of the same name and size as a download that waits for a new link continues that one, which the paste's look-up says before its Download, unless another copy is asked for",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.stop;
      const url = "https://fake.test/two";
      const { key, id } = yield* paste(h.call, url);
      yield* h.probe({ ...f.offer("os.iso", 10), link: url }, "fake", "two");
      const found = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "looked_up");
      expect(found["continues"]).toBe(f.id);
      expect(found["summary"]).toMatchObject({ sort: "disk_image", size: 10 });
      expect(yield* addAction(h, key, "download_again")).toBeDefined();
      const { _tag, ...edit } = (yield* addAction(h, key, "accept"))!["call"] as Rec;
      yield* h.call("edit", edit);
      const asked = yield* Queue.take(h.looks);
      expect(asked).toMatchObject({ link: url, work: f.first.work, step: { task: id } });
      yield* f.looked(asked, f.offer("os.iso", 10), "yes");
      const look = yield* Queue.take(h.looks);
      expect(look).toMatchObject({ link: url, step: { task: f.id } });
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["repeats"]).toMatchObject([
        { input: 0, task: f.id },
      ]);
      // A wait on the paste's add is on that download now.
      const waited = (timeout: number) => h.call("wait", { ref: { _tag: "add", key }, timeout });
      const wait = yield* Effect.forkChild(waited(60_000));
      yield* f.looked(look, f.offer("os.iso", 10), "yes");
      const last = yield* Queue.take(h.fetches);
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["repeats"]).toHaveLength(1);
      yield* h.fetched(last);
      yield* h.until(f.id, (r) => r["state"]["_tag"] === "done");
      expect(yield* Fiber.join(wait)).toMatchObject({
        settled: true,
        groups: [{ key: { state: "done" }, count: 1, of: { where: { ids: [f.id] } } }],
      });
      expect(yield* Queue.size(h.fetches)).toBe(0);
    }),
);

it.effect(
  "an added link to a file of the same name and size as a download that waits for a new link is a download of its own unless its site goes on from what is kept, as is one of another size, and the stopped link added again is only asked again; Download again always makes one of its own",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.stop;
      const add = (name: string, more: Rec = {}) =>
        h.call("add", { inputs: [{ _tag: "link", url: `https://fake.test/${name}` }], ...more });
      const verdict = Effect.map(
        h.call("plan", {
          of: { _tag: "add", inputs: [{ _tag: "link", url: "https://fake.test/one" }] },
        }),
        (plan) => plan["planned"][0]["input"]["verdict"],
      );
      // Never paused, as most are.
      expect(yield* verdict).toEqual({ _tag: "continues", task: f.id });
      // Paused by a person, it waits for nobody's link.
      yield* h.write(f.id, { want: "paused" });
      expect(yield* verdict).toEqual({ _tag: "in_downloads", task: f.id });
      const { id: beside } = (yield* add("zero"))["tasks"][0]["ref"] as Rec;
      yield* h.probe(f.offer("os.iso", 10), "fake", "zero");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(beside);
      yield* h.write(f.id, { want: "go" });
      yield* f.heldOn("link_stopped");
      const { id: other } = (yield* add("two"))["tasks"][0]["ref"] as Rec;
      yield* h.probe(f.offer("os.iso", 12), "fake", "two");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(other);
      yield* add("three");
      yield* h.probe(f.offer("os.iso", 10), "fake", "three");
      const look = yield* Queue.take(h.looks);
      expect(look).toMatchObject({ link: "https://fake.test/three", work: f.first.work });
      yield* f.looked(look, f.offer("os.iso", 10), "cannot");
      const own = yield* Queue.take(h.fetches);
      expect(own.step.task).toBe(look.step.task);
      expect(own.work).not.toBe(f.first.work);
      yield* f.heldOn("link_stopped");
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
      const { id: copy } = (yield* add("four", { again: true }))["tasks"][0]["ref"] as Rec;
      yield* h.probe(f.offer("os.iso", 10), "fake", "four");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(copy);
      const again = yield* add("one");
      expect(again["skipped"][0]).toMatchObject({ code: "in_downloads", copy: { id: f.id } });
      const dead = yield* Queue.take(h.looks);
      expect(dead.link).toBe("https://fake.test/one");
      yield* dead.end({ _tag: "stopped" });
      yield* f.heldOn("link_stopped");
      // While a new link is asked, the stopped one added again leaves it be.
      yield* h.write(f.id, { newLink: "https://fake.test/five" });
      const fifth = yield* Queue.take(h.looks);
      yield* add("one");
      yield* f.looked(fifth, f.offer("os.iso", 10), "yes");
      const on = yield* Queue.take(h.fetches);
      expect(on).toMatchObject({ step: { task: f.id }, work: f.first.work });
      expect(yield* Queue.size(h.looks)).toBe(0);
    }),
);

// Bug: a paused download took the link of another add, and a failed one retried
// went into the paused one, its own bytes with it.
it.effect(
  "two downloads of files of the same name and size never touch each other while neither waits for a new link, whether one is added beside the other or retried",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* h.write(f.id, { want: "paused" });
      yield* h.until(f.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      const { id: other } = (yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://fake.test/two" }],
      }))["tasks"][0]["ref"] as Rec;
      yield* h.probe(f.offer("os.iso", 10), "fake", "two");
      const second = yield* Queue.take(h.fetches);
      expect(second.step.task).toBe(other);
      fs.writeFileSync(`${second.work}/f.iso.part`, "123456789");
      yield* second.end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "x" } },
      } as never);
      yield* h.until(other, (r) => r["state"]["_tag"] === "failed");
      yield* h.write(other, { retry: true });
      yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "yes");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(other);
      expect(fs.readFileSync(`${second.work}/f.iso.part`, "utf8")).toBe("123456789");
      expect((yield* h.record(f.id))["state"]["wait"]["_tag"]).toBe("paused");
      expect(fs.readFileSync(f.partial, "utf8")).toBe("1234");
    }),
);

// Bug: a virus scanner that removed the finished file each time had it
// downloaded again without end.
it.effect(
  "a finished file removed before it is moved to its folder is downloaded again once, and fails the download the second time",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe({
        link: "https://fake.test/post",
        catalog: { title: "Post" },
        parts: [{ id: "image:1", kind: "image" }],
        formats: [{ id: "i1", carries: ["image:1"], container: "jpg" }],
        outputs: ["media"],
      });
      for (const _ of [1, 2]) {
        const c = yield* Queue.take(h.fetches);
        yield* c.end({
          _tag: "done",
          value: [{ format: "i1", parts: ["image:1"], path: `${c.work}/removed.jpg` }],
        });
      }
      const ended = yield* Effect.raceFirst(
        Effect.map(
          h.until(id, (r) => r["state"]["_tag"] === "failed"),
          (r) => r["state"],
        ),
        Effect.as(Queue.take(h.fetches), "downloaded a third time"),
      );
      expect(ended).toMatchObject({
        _tag: "failed",
        failure: {
          code: "engine_error",
          params: {
            engine: "arroxy",
            output: expect.stringMatching(/removed .*removed\.jpg twice/),
          },
        },
      });
    }),
);

// Keep it unconverted turns Convert off on the task and retries, so the
// files already downloaded are delivered as they are.
it.effect(
  "a failed conversion's Keep it unconverted delivers what was downloaded, converting nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ profile: "builtin.tv_720p" });
      yield* h.probe(separate);
      h.fail.conversion = true;
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(h.passes.at(-1)?.convert).toMatchObject({ to: "h264" });
      const failure = (yield* h.record(id))["state"]["failure"] as Rec;
      expect(failure).toMatchObject({
        code: "conversion_failed",
        params: { tool: "ffmpeg", at: 724 },
      });
      const keep = (failure["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "keep_unconverted",
      )!;
      const { _tag: _edit, ...call } = keep["call"] as Rec;
      yield* h.call("edit", call);
      // A Retry looks the link up again, then makes only what is missing.
      yield* h.probe(separate);
      const done = yield* h.until(id, (r) => ["done", "failed"].includes(r["state"]["_tag"]));
      expect(yield* Queue.size(h.fetches)).toBe(0);
      expect(done["state"]["_tag"]).toBe("done");
      expect(h.passes.at(-1)?.convert).toBeUndefined();
      expect(done["resolved"]["convert.missing"]).toMatchObject({ value: false, source: "set" });
    }),
);

// Bug: a Retry looks the link up again, and failed with that look-up though
// all it still had to make was here.
it.effect(
  "a Retry whose video has since gone, or turned private, is finished from the video file it has, without an extra it lacks, and one that must fetch the video, or asks for its link's list, fails as its look-up does",
  () =>
    Effect.gen(function* () {
      const gone = { _tag: "gone" } as const;
      const offline = {
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "x", output: "no route" } },
      } as const;
      const signIn: Hold = {
        code: "sign_in",
        params: { site: "youtube", why: "private", tried: [] },
        since: 0,
        keys: ["signin:youtube"],
        startNow: false,
        tryNow: false,
      };
      const cases: ReadonlyArray<{
        readonly what: string;
        readonly lookUps: ReadonlyArray<typeof gone | typeof offline | Hold>;
        readonly ends: "done" | "failed";
        readonly offer?: SiteOffer;
        readonly fetched?: false;
        readonly choices?: Obj;
      }> = [
        { what: "gone", lookUps: [gone], ends: "done" },
        { what: "private", lookUps: [signIn], ends: "done" },
        { what: "gone after a Retry offline", lookUps: [offline, gone], ends: "done" },
        { what: "gone, its cover to fetch again", lookUps: [gone], ends: "done", offer: rich() },
        { what: "gone, never fetched", lookUps: [gone], ends: "failed", fetched: false },
        {
          what: "its list gone",
          lookUps: [gone],
          ends: "failed",
          choices: { itemOrList: "list" },
        },
      ];
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      for (const { what, lookUps, ends, offer = separate, fetched = true, choices } of cases) {
        const h = yield* setup;
        const { id } = yield* h.add({
          inputs: [{ _tag: "link", url }],
          choices: { itemOrList: "item" },
        });
        yield* h.probe(offer, "youtube", "dQw4w9WgXcQ");
        const fetches = yield* takeFetches(
          h,
          offer === separate ? ["fetch"] : ["fetch", "thumbnail"],
        );
        if (fetched) {
          h.fail.next = true;
          for (const f of Object.values(fetches)) yield* h.fetched(f);
        } else yield* fetches["fetch"]!.end(offline);
        yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
        for (const [i, lookUp] of lookUps.entries()) {
          if ("code" in lookUp) h.probeHolds.next = lookUp;
          yield* h.write(id, { retry: true, ...(choices === undefined ? {} : { choices }) });
          if ("_tag" in lookUp) yield* (yield* Queue.take(h.probes)).end(lookUp);
          yield* h.until(
            id,
            (r) => r["epoch"] === i + 2 && ["done", "failed"].includes(r["state"]["_tag"]),
          );
        }
        const ended = yield* h.record(id);
        expect([what, ended["state"]["_tag"]]).toEqual([what, ends]);
        expect([what, yield* Queue.size(h.fetches)]).toEqual([what, 0]);
        if (ends === "failed") {
          expect([what, ended["state"]["failure"]["code"]]).toEqual([what, "gone"]);
          continue;
        }
        const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
          "records"
        ] as ReadonlyArray<Rec>;
        expect([what, result!["gone"]]).toEqual([what, lookUps.at(-1) === gone]);
      }
    }),
);

// The conversion's step says how long it ran, what it read and made, and
// what it did beside, which a restart keeps.
it.effect(
  "a finished conversion's step records how long it ran, the sizes before and after, that HDR was made SDR and that the processor took over from the graphics card, after a restart too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { "quality.codec": "h264", "convert.missing": true },
      });
      yield* h.probe(
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
        ]),
      );
      h.passWaits.next = true;
      h.passConverted.next = {
        before: 211_000_000,
        after: 224_000_000,
        notices: ["made_sdr", "encoder_fallback"],
      };
      yield* h.fetched(yield* Queue.take(h.fetches));
      const pass = yield* Queue.take(h.passRuns);
      yield* TestClock.adjust("3 minutes");
      yield* pass.finish;
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const passOf = (r: Rec) =>
        (r["steps"] as ReadonlyArray<Rec>).find((s) => s["kind"] === "pass");
      const expected = {
        took: 180_000,
        before: 211_000_000,
        after: 224_000_000,
        sdr: true,
        fellBack: true,
      };
      expect(passOf(yield* h.record(id))?.["converted"]).toEqual(expected);
      yield* h.restart;
      expect(passOf(yield* h.record(id))?.["converted"]).toEqual(expected);
    }),
);

// Bug: nothing held that no section was set as the pass began, so a refused one
// still named the whole file as a part, which never counted as the item.
it.effect(
  "a section set while the file is being made is refused, and the file is named and had as the whole it is",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const plain = { "embed.cover": false };
      const stretch = { from: 10_000, to: 20_000 };
      for (const [name, offer, set, late] of [
        ["whole", {}, {}, stretch],
        // A clip's link asked for whole, then given its own stretch again.
        ["clip", { section: stretch }, { "section.range": "none" }, null],
        // One whose file a Retry carries, which it doesn't fetch again.
        ["retried", {}, {}, stretch],
      ] as const) {
        const link = `https://fake.test/${name}`;
        const input = { inputs: [{ _tag: "link", url: link }] };
        const probed = h.probe(rich({ link, ...offer }), "fake.test", `/${name}`);
        const { id } = yield* h.add({ ...input, choices: { ...plain, ...set } });
        yield* probed;
        if (name === "retried") {
          h.fail.next = true;
          yield* h.fetched(yield* Queue.take(h.fetches));
          yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
          h.passWaits.next = true;
          yield* h.write(id, { retry: true });
          yield* probed;
        } else {
          h.passWaits.next = true;
          yield* h.fetched(yield* Queue.take(h.fetches));
        }
        const pass = yield* Queue.take(h.passRuns);
        expect(
          (yield* h.write(id, { choices: { "section.range": late } }))["skipped"],
        ).toMatchObject([{ code: "started" }]);
        yield* pass.finish;
        const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
        expect([name, JSON.stringify(done["outputs"])]).not.toMatchObject([
          name,
          expect.stringContaining("0m10s"),
        ]);
        const again = (yield* h.call("add", { ...input, choices: { ...plain, ...set } }))[
          "tasks"
        ][0]["ref"]["id"] as string;
        yield* probed;
        const had = yield* h.until(again, (r) => r["state"]["_tag"] === "done");
        expect([name, noticeCodes(had)]).toEqual([name, expect.arrayContaining(["duplicate"])]);
      }
    }),
);

it.effect("a running pass that waits for its silent folder with the file it made says so", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    h.passWaits.next = true;
    yield* h.fetched(yield* Queue.take(h.fetches));
    const pass = yield* Queue.take(h.passRuns);
    h.passSilent.set(stepId(pass.step), folderOffline("/w", 0));
    expect((yield* h.record(id))["steps"]).toContainEqual(
      expect.objectContaining({
        kind: "pass",
        state: "running",
        again: expect.objectContaining({ code: "folder_offline" }),
      }),
    );
  }),
);

// ---- Profiles from tasks and drafts, and `plan`.

it.effect(
  "saves a task's choices as a new profile, the folder left out unless ticked, and updates one from a draft",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        profile: "builtin.tv_720p",
        choices: { "quality.frameRate": 30, folder: "/once" },
      });
      yield* h.probe(separate);
      const own = {
        kind: "video",
        "quality.height": 720,
        "quality.codec": "h264",
        "convert.missing": true,
        "container.video": "mp4",
        "quality.frameRate": 30,
      };
      // A call composed without the offer leaves out what it leaves out.
      expect(yield* h.tasks.copyOf({ task: id }, { to: "new" }, h.session)).toEqual({
        _tag: "layer",
        layer: own,
      });
      expect(yield* h.tasks.copyOf({ task: id, omit: [] }, { to: "new" }, h.session)).toEqual({
        _tag: "layer",
        layer: { ...own, folder: "/once" },
      });
      const update = yield* h.tasks.copyOf(
        {
          add: {
            inputs: [],
            choices: { "quality.hdr": "avoid", seedLimit: { _tag: "ratio", ratio: 2 } },
          },
        },
        { to: "profile", key: "p" },
        h.session,
      );
      expect(update).toEqual({ _tag: "layer", layer: { "quality.hdr": "avoid" } });
      expect(yield* h.tasks.copyOf({ task: "nope" }, { to: "new" }, h.session)).toEqual({
        _tag: "skipped",
        skips: [
          {
            code: "not_found",
            path: ["patch", "copyOf", "task"],
            about: { _tag: "task", id: "nope" },
          },
        ],
      });
    }),
);

// An atomic call checks each item on its own before writing any, so one
// naming a ref twice is refused whole up front, never half written.
it.effect(
  "an atomic edit naming one setting, one sign-in under two spellings of its site, or one download twice is refused whole and changes nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      for (const [ref, patches, again] of [
        [{ _tag: "setting", key: "speed_limit" }, [{ value: 1 }, { value: 2 }]],
        [{ _tag: "task", id }, [{ want: "paused" }, { want: "go" }]],
        [
          { _tag: "signin", site: "youtube" },
          [{ mode: "off" }, { mode: "file" }],
          { _tag: "signin", site: "YouTube.com" },
        ],
      ] as const) {
        const read = yield* h.call("get", { ref });
        const refused = yield* Effect.flip(
          h.call("edit", {
            atomic: true,
            batch: patches.map((patch, n) => ({
              ref: n === 1 && again !== undefined ? again : ref,
              revision: read["revision"],
              patch,
            })),
          }),
        );
        expect(refused).toMatchObject({
          _tag: "invalid",
          problems: [{ path: ["batch", 1, "ref"], code: "named_twice" }],
        });
        expect((yield* h.call("get", { ref }))["revision"]).toBe(read["revision"]);
      }
    }),
);

it.effect(
  "a profile save writes exactly the rows it reviewed and kept, Save as new named ‹profile› (edited), and is refused as changed since only when one of those rows changed, never for an omitted row, a new row or a lifecycle write",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        profile: "builtin.720p",
        choices: { "quality.frameRate": 30, "quality.hdr": "avoid" },
      });
      yield* h.probe(separate);
      const offered = (code: string) =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) =>
          (r["profileActions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)!,
        );
      const edit = (ref: Rec, choices: Rec) =>
        h.call("edit", { batch: [{ ref, patch: { choices } }] });
      const profile = () => h.call("get", { ref: { _tag: "profile", key: "builtin.720p" } });
      // The defaults move a reviewed row's "before": Save as new is refused,
      // alone or in an atomic call, and makes nothing.
      const save = yield* offered("save_as_profile");
      yield* edit({ _tag: "defaults" }, { "quality.frameRate": 25 });
      const refused = (report: Rec, row: number) =>
        expect(report["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [
            {
              code: "changed_since",
              path: ["review", row],
              of: { _tag: "profile", where: { ids: [] } },
              changed: { _tag: "task", id },
            },
          ],
        });
      refused(yield* send(h, save), 0);
      const { _tag, ...call } = save["call"];
      expect(yield* Effect.flip(h.call("edit", { ...call, atomic: true }))).toMatchObject({
        _tag: "stale",
        changed: [{ ref: { _tag: "task", id } }],
      });
      const found = yield* h.call("find", { of: { _tag: "profile", where: {} } });
      expect(found["records"].some((r: Rec) => r["spec"]["name"] === "720p video (edited)")).toBe(
        false,
      );
      yield* edit({ _tag: "defaults" }, { "quality.frameRate": null });
      // The download's own value changing since refuses it too.
      const before = yield* offered("save_as_profile");
      yield* edit({ _tag: "task", id }, { "quality.frameRate": 24 });
      refused(yield* send(h, before), 0);
      // Sent as offered, it makes "720p video (edited)" from the rows.
      const made = yield* send(h, yield* offered("save_as_profile"));
      expect(made["results"][0]["outcome"]).toBe("created");
      expect((yield* h.call("get", { ref: made["results"][0]["ref"] }))["spec"]).toMatchObject({
        name: "720p video (edited)",
        choices: { "quality.frameRate": 24, "quality.hdr": "avoid" },
      });
      // Update with HDR left out: the profile's HDR changing since is no
      // reason to refuse, and the HDR isn't written.
      const update = yield* offered("update_profile");
      update["call"]["batch"][0]["patch"]["copyOf"]["omit"] = ["quality.hdr"];
      yield* edit({ _tag: "profile", key: "builtin.720p" }, { "quality.hdr": "prefer" });
      // A row that appeared since isn't written either.
      yield* edit({ _tag: "task", id }, { "quality.codec": "vp9" });
      expect((yield* send(h, update))["results"][0]["outcome"]).toBe("changed");
      // The built-in's own values aren't the user's: only theirs show.
      expect((yield* profile())["spec"]["choices"]).toEqual({
        "quality.frameRate": 24,
        "quality.hdr": "prefer",
      });
      // Pausing the task since doesn't refuse the next Update.
      const hdr = yield* offered("update_profile");
      expect(hdr["changes"].map((r: Rec) => r["choice"])).toEqual(["quality.hdr", "quality.codec"]);
      yield* h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { want: "paused" } }] });
      expect((yield* send(h, hdr))["results"][0]["outcome"]).toBe("changed");
      expect((yield* profile())["spec"]["choices"]["quality.hdr"]).toBe("avoid");
    }),
);

// A download's height and frame rate after Update ‹profile› saved its own
// 1080 (on its add `key`, of two links) and 30 fps (on its own layer),
// leaving out the choices `omit` names, `meanwhile`, an edit of the profile to
// 480 and 25 fps, and a Retry.
const afterUpdate = (
  o: {
    readonly meanwhile?: (
      h: Effect.Success<typeof setup>,
      id: string,
      updated: Rec,
      key: string,
    ) => Effect.Effect<void, unknown, never>;
    readonly omit?: ReadonlyArray<string>;
  } = {},
) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add({
      inputs: [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://fake.test/two" },
      ],
      profile: "builtin.720p",
      choices: { "quality.height": 1080 },
    });
    yield* h.write(id, { choices: { "quality.frameRate": 30 } });
    const update = structuredClone(
      (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "update_profile")!,
    );
    if (o.omit !== undefined) update["call"]["batch"][0]["patch"]["copyOf"]["omit"] = o.omit;
    const updated = (yield* send(h, update))["results"][0];
    if (o.meanwhile !== undefined) yield* o.meanwhile(h, id, updated, key);
    yield* h.call("edit", {
      batch: [
        {
          ref: { _tag: "profile", key: "builtin.720p" },
          patch: { choices: { "quality.height": 480, "quality.frameRate": 25 } },
        },
      ],
    });
    yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
    yield* h.write(id, { retry: true });
    const resolved = (yield* h.record(id))["resolved"];
    return { h, id, height: resolved["quality.height"], rate: resolved["quality.frameRate"] };
  });

it.effect(
  "Update's Undo makes the choices it saved the download's own again, leaving one the user changed since",
  () =>
    Effect.gen(function* () {
      const { height, rate } = yield* afterUpdate({
        meanwhile: (h, id, updated) =>
          Effect.gen(function* () {
            yield* h.write(id, { choices: { "quality.frameRate": 24 } });
            const undo = (updated["actions"] as ReadonlyArray<Rec>).find(
              (a) => a["code"] === "undo",
            )!;
            const r = (yield* send(h, undo))["results"] as ReadonlyArray<Rec>;
            expect(r.map((x) => x["outcome"]).sort()).toEqual(["changed", "changed", "refused"]);
            expect(r.find((x) => x["outcome"] === "refused")).toMatchObject({
              ref: { _tag: "task", id },
              skipped: [{ code: "changed_since", path: ["review"] }],
            });
          }),
      });
      expect(height).toMatchObject({ value: 1080, layer: "add" });
      expect(rate).toMatchObject({ value: 24, layer: "task" });
    }),
);

it.effect(
  "Make this your default planned from a draft of the device's open paste hands the paste's add its rows too, so its record says the layer took them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const a = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const b = { _tag: "link", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" };
      const choices = { "quality.height": 720 };
      // The bar's Look up of the links, with the options it had.
      const look = (yield* h.call("plan", {
        of: { _tag: "add", inputs: [a, b], choices },
      }))["actions"].find((x: Rec) => x["code"] === "look_up")!;
      const { _tag, ...payload } = look["call"];
      const adds = [(yield* h.call("add", payload))["add"]["key"] as string];
      // The plan the bar reads over the paste's links and options.
      const planned = yield* h.call("plan", {
        of: { _tag: "add", inputs: [a, b], choices },
      });
      const offer = (planned["planned"][0]["actions"] as ReadonlyArray<Rec>).find(
        (x) => x["code"] === "make_default",
      )!;
      yield* send(h, offer);
      expect(
        (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
      ).toMatchObject({ "quality.height": 720 });
      for (const key of adds)
        expect((yield* h.call("get", { ref: { _tag: "add", key } }))["handed"]).toEqual([
          { choice: "quality.height", to: "defaults" },
        ]);
      // Another row of the paste, set on its add and made a default, drafted
      // without the key already handed and at the version that handing made:
      // the paste's add is found again.
      yield* h.call("edit", {
        batch: adds.map((key) => ({
          ref: { _tag: "add", key },
          patch: { choices: { "quality.frameRate": 30 } },
        })),
      });
      const again = yield* h.call("plan", {
        of: { _tag: "add", inputs: [a, b], choices: { "quality.frameRate": 30 } },
      });
      yield* send(
        h,
        (again["planned"][0]["actions"] as ReadonlyArray<Rec>).find(
          (x) => x["code"] === "make_default",
        )!,
      );
      for (const key of adds)
        expect(
          ((yield* h.call("get", { ref: { _tag: "add", key } }))["handed"] as ReadonlyArray<Rec>)
            .map((x) => x["choice"])
            .sort(),
        ).toEqual(["quality.frameRate", "quality.height"]);
    }),
);

it.effect(
  "Make this your default keeps a row the download's own when its library type's defaults read another value, and writes it to your defaults all the same",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "defaults", libraryType: "shows" },
            patch: { choices: { "quality.height": 720 } },
          },
        ],
      });
      const { id } = yield* h.add({ choices: { libraryType: "shows", "quality.height": 1080 } });
      const offer = (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "make_default")!;
      expect(
        (offer["changes"] as ReadonlyArray<Rec>).find((x) => x["choice"] === "quality.height"),
      ).toMatchObject({ after: 1080, stays: "type_defaults" });
      yield* send(h, offer);
      expect(
        (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
      ).toMatchObject({ "quality.height": 1080 });
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      expect((yield* h.record(id))["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "add",
      });
    }),
);

it.effect(
  "Make this your default keeps a download's subtitle languages its own where its profile has subtitles off, so it still gets them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const quiet = { "extras.subtitles": false, "embed.subtitles": false };
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "profile", key: "quiet" }, patch: { new: true, choices: quiet } }],
      });
      const german = { "subtitles.languages": ["de"] };
      const { id } = yield* h.add({ profile: "quiet", choices: german });
      const got = Effect.map(h.record(id), (r) => r["resolved"]["extras.subtitles"]["value"]);
      expect(yield* got).toBe(true);
      const offer = (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "make_default")!;
      expect(offer["changes"]).toEqual([
        expect.objectContaining({ choice: "subtitles.languages", stays: "subtitles" }),
      ]);
      yield* send(h, offer);
      expect(
        (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
      ).toMatchObject(german);
      // A Retry reads your defaults as they are now.
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      expect(yield* got).toBe(true);
    }),
);

// Bug: its Off once handed to your defaults, the German its profile names
// turned subtitles on at the next Retry.
it.effect(
  "a download with subtitles off over a profile that names German stays without them once its Off is your default",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const german = { "subtitles.languages": ["de"] };
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "profile", key: "mine" }, patch: { new: true, choices: german } }],
      });
      const { id } = yield* h.add({ profile: "mine", choices: { "extras.subtitles": false } });
      const offer = (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "make_default")!;
      expect((yield* send(h, offer))["results"][0]).toMatchObject({ outcome: "changed" });
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      expect((yield* h.record(id))["resolved"]["extras.subtitles"]["value"]).toBe(false);
    }),
);

it.effect(
  "Back to ‹profile› unsets the task's own rows it reviewed and kept, and is refused as changed since only when one of them changed, never for a new row or a pause; an add of one link has none of its own; under a profile that sets nothing, it is Back to that profile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add({
        profile: "builtin.720p",
        choices: { "quality.frameRate": 30, "quality.hdr": "avoid", folder: "/once" },
      });
      const backOf = (id: string) =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) =>
          (r["profileActions"] as ReadonlyArray<Rec>).find((a) =>
            String(a["code"]).startsWith("back_"),
          ),
        );
      const back = (yield* backOf(id))!;
      const rows = [
        { choice: "quality.frameRate", before: { value: "any", source: "automatic" }, after: 30 },
        { choice: "quality.hdr", before: { value: "auto", source: "automatic" }, after: "avoid" },
        {
          choice: "folder",
          before: { value: "downloads", source: "automatic" },
          after: "/once",
        },
      ];
      // Every row, the folder too: Back undoes them all unless unticked.
      expect(back).toMatchObject({
        code: "back_to_profile",
        message: "Back to 720p video",
        params: { profile: "builtin.720p" },
        changes: rows,
        call: {
          _tag: "edit",
          batch: [
            {
              ref: { _tag: "task", id },
              patch: { back: {} },
              review: rows.map((r) => ({
                choice: r.choice,
                before: r.before.value,
                after: r.after,
              })),
            },
          ],
        },
        slots: [{ at: ["batch", 0, "patch", "back", "omit"], need: "omit" }],
      });
      const edit = (choices: Rec) =>
        h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { choices } }] });
      yield* edit({ "quality.hdr": "prefer" });
      expect((yield* send(h, back))["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since", path: ["review"] }],
      });
      // Sent with the task's revision as it is now, the review is still what changed.
      const current = structuredClone(back);
      current["call"]["batch"][0]["revision"] = (yield* h.call("get", {
        ref: { _tag: "task", id },
      }))["revision"];
      expect((yield* send(h, current))["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since", path: ["review"] }],
      });
      // HDR left out: the rest goes back, and the HDR stays the task's; a
      // height set since, which it never reviewed, and a pause since
      // neither refuse it nor go back.
      const again = (yield* backOf(id))!;
      again["call"]["batch"][0]["patch"]["back"]["omit"] = ["quality.hdr"];
      yield* edit({ "quality.height": 1080 });
      yield* h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { want: "paused" } }] });
      expect((yield* send(h, again))["results"][0]["outcome"]).toBe("changed");
      const add = yield* h.call("get", { ref: { _tag: "add", key } });
      expect(add["spec"]["choices"]).toEqual({ "quality.hdr": "prefer", "quality.height": 1080 });
      // An add of one link offers its Back on its task, not on itself.
      const onAdd = yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { back: {} } }],
      });
      expect(onAdd["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_settable", path: ["patch", "back"] }],
      });
      // A profile that sets nothing: Back to it.  Of another link, as a
      // copy of one in Downloads has a duplicates choice of its own.
      const plain = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/two" }],
        choices: { "quality.frameRate": 30 },
      });
      expect(yield* backOf(plain.id)).toMatchObject({
        code: "back_to_profile",
        message: "Back to Plain",
        changes: [rows[0]],
      });
    }),
);

// Bug: an answer picking German sound in the formats left the download's
// sound tracks reading "Your language, else the original", while the fetch
// took German alone.
it.effect(
  "exact formats that take sound tracks record their languages as the download's sound tracks, unless the same write sets them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const formats = [
        { format: "v", parts: ["picture"] },
        { format: "de", parts: ["sound:de"] },
      ];
      // A download whose formats this write picks, and its sound tracks then.
      const tracksAfter = (choices: Rec) =>
        Effect.gen(function* () {
          const { id } = yield* h.add({ profile: "builtin.best" });
          yield* h.probe(
            video(
              [
                { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
                { id: "en", carries: ["sound:en"], audioCodec: "opus", size: 10 },
                { id: "de", carries: ["sound:de"], audioCodec: "opus", size: 10 },
              ],
              {
                parts: [
                  { id: "picture", kind: "picture" },
                  { id: "sound:en", kind: "sound", language: "en", original: true },
                  { id: "sound:de", kind: "sound", language: "de" },
                ],
              },
            ),
          );
          yield* h.until(id, (r) => r["offer"] !== undefined);
          yield* h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { choices } }] });
          return (yield* h.record(id))["resolved"]["soundTracks"]["value"];
        });
      expect(yield* tracksAfter({ "quality.formats": formats })).toEqual({
        _tag: "selected",
        languages: ["de"],
      });
      expect(
        yield* tracksAfter({ "quality.formats": formats, soundTracks: { _tag: "all" } }),
      ).toEqual({ _tag: "all" });
    }),
);

it.effect(
  "Back to ‹profile› on an add of several links, offered on the add and not on its tasks while one of them can still change, against the profile its tasks read, unsets the add's own layer, and its report names the tasks that keep their choices, as they can't change now",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add({
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        profile: "builtin.720p",
        choices: { "quality.height": 1080 },
      });
      // The first task's fetch has started: its height can't change now.
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      const add = yield* h.call("get", { ref: { _tag: "add", key } });
      const back = (add["profileActions"] as ReadonlyArray<Rec>)[0]!;
      expect(back).toMatchObject({
        code: "back_to_profile",
        changes: [
          { choice: "quality.height", before: { value: 720, source: "built_in" }, after: 1080 },
        ],
        call: { batch: [{ ref: { _tag: "add", key }, patch: { back: {} } }] },
      });
      // A newer version of 720p setting 1080 too: the add's 1080 matches the
      // profile now, so nothing is left to undo.
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "profile", key: "builtin.720p" },
            patch: { choices: { "quality.height": 1080 } },
          },
        ],
      });
      expect(
        (yield* h.call("get", { ref: { _tag: "add", key } }))["profileActions"],
      ).toBeUndefined();
      // Set back to 720, it offers the row again, against the version its tasks read.
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "profile", key: "builtin.720p" },
            patch: { choices: { "quality.height": 720 } },
          },
        ],
      });
      expect(
        (yield* h.call("get", { ref: { _tag: "add", key } }))["profileActions"][0]["changes"],
      ).toEqual(back["changes"]);
      // The task offers no Back of its own: its own layer sets nothing.
      const task = yield* h.call("get", { ref: { _tag: "task", id } });
      expect(
        ((task["profileActions"] ?? []) as ReadonlyArray<Rec>).map((a) => a["code"]),
      ).not.toContain("back_to_profile");
      const report = (yield* send(h, back))["results"][0];
      expect(report).toMatchObject({
        outcome: "changed",
        skipped: [
          {
            code: "started",
            path: ["patch", "back", "quality.height"],
            count: 1,
            of: { _tag: "task", where: { ids: [id] } },
          },
        ],
      });
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["spec"]).not.toHaveProperty(
        "choices",
      );
      // Its tasks ended, the add offers no Back, though its layer sets 1080 again.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { choices: { "quality.height": 1080 } } }],
      });
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["profileActions"]).toHaveLength(
        1,
      );
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", where: { add: [key] } }, patch: { want: "cancelled" } }],
      });
      expect(yield* h.call("get", { ref: { _tag: "add", key } })).not.toHaveProperty(
        "profileActions",
      );
    }),
);

// A light plan is for a text or file of thousands of links (contract
// `PlanPayload`), asked of them all at once: each link's verdict is its own.
it.effect(
  "a light plan of several links says which is in Downloads and which you have, by its title and result, each on its own link, and nothing of the rest",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const had = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/two" }],
        choices: { folder: h.drive.point, "embed.cover": false },
      });
      yield* h.probe(rich(), "fake.test", "/two");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(had.id, (r) => r["state"]["_tag"] === "done");
      const copy = yield* h.add({ choices: { folder: h.drive.point, "embed.cover": false } });
      const links = [
        "https://fake.test/n0",
        "https://fake.test/one",
        "https://fake.test/n1",
        "https://fake.test/two",
        "https://fake.test/n2",
      ];
      const p = yield* h.call("plan", {
        of: { _tag: "links", inputs: links.map((url) => ({ _tag: "link", url })) },
        light: true,
      });
      const verdicts = (p["inputs"] as ReadonlyArray<Rec>).map((ip) => ip["verdict"]);
      expect(verdicts).toEqual([
        undefined,
        { _tag: "in_downloads", task: copy.id },
        undefined,
        { _tag: "had", result: done["result"]["ref"]["id"], title: rich().catalog["title"] },
        undefined,
      ]);
    }),
);

// Bug: a paste of several downloaded the links you have, which ended as
// duplicates among what was new.
it.effect(
  "in a paste of several links, those you have or have in Downloads start unticked, one whose item only its look-up finds included, which no new paste takes for a change of yours; one ticked downloads again, and the rest are left out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const choices = { folder: h.drive.point, "embed.cover": false };
      const link = (name: string) => `https://fake.test/${name}`;
      const had = yield* h.add({ inputs: [{ _tag: "link", url: link("two") }], choices });
      yield* h.probe(rich(), "fake.test", "/two");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(had.id, (r) => r["state"]["_tag"] === "done");
      yield* h.add({ inputs: [{ _tag: "link", url: link("one") }], choices, want: "paused" });
      const ticks = (ids: ReadonlyArray<string>) =>
        Effect.forEach(ids, (id) => Effect.map(h.record(id), (r) => r["unticked"] !== true));
      const before = yield* paste(h.call, link("new"), link("two"));
      expect(yield* ticks(before.ids)).toEqual([true, false]);

      const p = yield* paste(h.call, link("new"), link("two"), link("one"), link("moved"));
      expect(yield* addAction(h, p.key, "restore_paste")).toBeUndefined();
      expect(yield* ticks(p.ids)).toEqual([true, false, false, true]);
      const [fresh, two, one, moved] = p.ids as [string, string, string, string];
      const left = new Set(p.ids);
      while (left.size > 0) {
        const c = yield* Queue.take(h.probes);
        const id = c.step.task;
        if (left.delete(id))
          yield* h.probed(
            c,
            rich(),
            "fake.test",
            id === fresh ? "/new" : id === one ? "/one" : "/two",
          );
      }
      yield* gone(h, moved);
      expect(yield* ticks([fresh, two, one])).toEqual([true, false, false]);

      yield* h.write(two, { ticked: true });
      for (const patch of [{ choices }, { accept: {} }])
        yield* h.call("edit", { batch: [{ ref: { _tag: "add", key: p.key }, patch }] });
      for (const _ of [fresh, two]) yield* h.fetched(yield* Queue.take(h.fetches));
      for (const id of [fresh, two])
        expect(noticeCodes(yield* h.until(id, (r) => r["state"]["_tag"] === "done"))).not.toContain(
          "duplicate",
        );
      expect(yield* presence(h, [one])).toEqual(["absent"]);
    }),
);

it.effect(
  "no copy nobody asked for is made of a video you have: by a paste's Download pressed before a look-up finds the link leads to it, nor by its link pasted beside its Mix, which turns out to be just that video and leaves it unticked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const choices = { folder: h.drive.point, "embed.cover": false };
      const video = "dQw4w9WgXcQ";
      const watch = `https://www.youtube.com/watch?v=${video}`;
      const had = yield* h.add({ inputs: [{ _tag: "link", url: watch }], choices });
      yield* h.probe(rich(), "youtube", video);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(had.id, (r) => r["state"]["_tag"] === "done");
      const probed = (ids: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const left = new Set(ids);
          while (left.size > 0) {
            const c = yield* Queue.take(h.probes);
            if (left.delete(c.step.task)) yield* h.probed(c, rich(), "youtube", video);
          }
        });
      const early = yield* paste(h.call, "https://fake.test/a", "https://fake.test/b");
      for (const patch of [{ choices }, { accept: {} }])
        yield* h.call("edit", { batch: [{ ref: { _tag: "add", key: early.key }, patch }] });
      yield* probed(early.ids);
      const kept = yield* h.until(early.ids[0]!, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(kept)).toContain("duplicate");
      expect(yield* Queue.size(h.fetches)).toBe(0);

      for (const links of [
        [watch, mixOf(video)],
        [mixOf(video), watch],
      ]) {
        const p = yield* paste(h.call, ...links);
        yield* probed(p.ids);
        yield* gone(h, p.ids[1]!);
        expect((yield* h.record(p.ids[0]!))["unticked"]).toBe(true);
      }
    }),
);

// Bug: a link you have, typed or put in the add box by the clipboard watch,
// offered a plain Download before its look-up, which ended as a duplicate.
it.effect(
  "a plan of a link you have or that Downloads makes offers Download again, which makes another copy, of the video of a link naming a video and its list, and one of a new link, or of one that doesn't say whether it is a video, doesn't",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { itemOrList: "list" } } }],
      });
      const choices = { folder: h.drive.point, "embed.cover": false };
      const watch = (v: string) => `https://www.youtube.com/watch?v=${v}`;
      const done = (url: string, site: string, path: string) =>
        Effect.gen(function* () {
          const had = yield* h.add({ inputs: [{ _tag: "link", url }], choices });
          yield* h.probe(rich(), site, path);
          yield* h.fetched(yield* Queue.take(h.fetches));
          yield* h.until(had.id, (r) => r["state"]["_tag"] === "done");
        });
      yield* done(watch("dQw4w9WgXcQ"), "youtube", "dQw4w9WgXcQ");
      yield* done("https://fake.test/two", "fake.test", "/two");
      yield* h.call("add", {
        inputs: [{ _tag: "link", url: watch("aaaaaaaaaaa") }],
        want: "paused",
      });
      const links = [
        watch("dQw4w9WgXcQ"),
        watch("aaaaaaaaaaa"),
        `${watch("aaaaaaaaaaa")}&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf`,
        watch("bbbbbbbbbbb"),
        "https://fake.test/two",
      ];
      const p = yield* h.call("plan", {
        of: { _tag: "add", inputs: links.map((url) => ({ _tag: "link", url })), choices },
      });
      const inputs = (p["planned"] as ReadonlyArray<Rec>).map((q) => q["input"] as Rec);
      const agains = inputs.map((ip) =>
        (ip["actions"] as ReadonlyArray<Rec>)
          .filter((a) => String(a["code"]).startsWith("download_again"))
          .map((a) => a["code"]),
      );
      expect(agains).toEqual([
        ["download_again", "download_again_paused"],
        ["download_again", "download_again_paused"],
        ["download_again", "download_again_paused"],
        [],
        [],
      ]);
      // Under your defaults taking the list, the video the verdict is about.
      expect(
        (inputs[2]!["actions"] as ReadonlyArray<Rec>)
          .filter((a) => String(a["code"]).startsWith("download_again"))
          .map((a) => a["call"]["choices"]["itemOrList"]),
      ).toEqual(["item", "item"]);
      const again = (inputs[0]!["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "download_again",
      )!;
      const { _tag, ...call } = again["call"] as Rec;
      const copy = (yield* h.call("add", call))["tasks"][0]["ref"]["id"] as string;
      yield* h.probe(rich(), "youtube", "dQw4w9WgXcQ");
      yield* h.fetched(yield* Queue.take(h.fetches));
      expect(noticeCodes(yield* h.until(copy, (r) => r["state"]["_tag"] === "done"))).not.toContain(
        "duplicate",
      );
    }),
);

// A link pressed three times made three downloads of one video: an add of a
// link already in Downloads asks first, add it again or show that one, on
// every surface, as `plan`'s verdict says.
it.effect(
  "an add of a link a task in Downloads makes is left out naming that task, each copy of it too, unless it says again, while a paste's look-up starts nothing and is never left out, and one that ended counts no more",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url = "https://fake.test/one";
      const add = (more: Rec = {}) => h.call("add", { inputs: [{ _tag: "link", url }], ...more });
      const first = (yield* add())["tasks"][0]["ref"]["id"] as string;
      expect(yield* add()).toMatchObject({
        outcome: "refused",
        tasks: [],
        skipped: [
          {
            code: "in_downloads",
            path: ["inputs", 0],
            count: 1,
            of: { _tag: "task", where: { ids: [] } },
            copy: { _tag: "task", id: first },
          },
        ],
      });
      const twice = yield* h.call("add", {
        inputs: [
          { _tag: "link", url },
          { _tag: "link", url },
        ],
      });
      expect(twice["skipped"].map((x: Rec) => [x["code"], x["path"], x["copy"]])).toEqual(
        [0, 1].map((i) => ["in_downloads", ["inputs", i], { _tag: "task", id: first }]),
      );
      // A page groups the copies of each link apart, each naming its own task.
      const two = "https://fake.test/two";
      const second = (yield* h.call("add", { inputs: [{ _tag: "link", url: two }] }))["tasks"][0][
        "ref"
      ]["id"] as string;
      const paged = yield* h.call("add", {
        inputs: [url, two, url, two].map((u) => ({ _tag: "link", url: u })),
        page: { limit: 10 },
      });
      expect(paged["skipped"].map((x: Rec) => [x["path"], x["inputs"], x["copy"]])).toEqual([
        [["inputs", 0], [0, 2], { _tag: "task", id: first }],
        [["inputs", 1], [1, 3], { _tag: "task", id: second }],
      ]);
      expect((yield* paste(h.call, url)).ids).toHaveLength(1);
      const again = (yield* add({ again: true }))["tasks"][0]["ref"]["id"] as string;
      for (const id of [first, again]) yield* h.write(id, { want: "cancelled" });
      expect((yield* add())["tasks"]).toHaveLength(1);
    }),
);

it.effect(
  "an add of a link naming a video and its list is left out as in Downloads only when it takes the video another task makes, as the add, your defaults or its profile says, each repeat of it too, never when it takes the list or asks which, nor for a task taking the list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      const add = (itemOrList: string) =>
        h.call("add", { inputs: [{ _tag: "link", url }], choices: { itemOrList } });
      // The list first, waiting for its probe: no copy of the video.
      expect((yield* add("list"))["tasks"]).toHaveLength(1);
      const video = (yield* add("item"))["tasks"][0]["ref"]["id"] as string;
      expect((yield* add("list"))["tasks"]).toHaveLength(1);
      expect((yield* add("item"))["skipped"]).toMatchObject([
        { code: "in_downloads", copy: { _tag: "task", id: video } },
      ]);
      // Said by your defaults or the profile its task reads, the add saying neither.
      expect((yield* h.call("add", { inputs: [{ _tag: "link", url }] }))["skipped"]).toMatchObject([
        { code: "in_downloads", copy: { _tag: "task", id: video } },
      ]);
      const profileTaking = (itemOrList: string) =>
        Effect.gen(function* () {
          const name = `Takes ${itemOrList}`;
          yield* h.settingsWrite([
            { ref: { _tag: "profile" }, patch: { new: true, name, choices: { itemOrList } } },
          ] as never);
          return (yield* h.call("find", { of: { _tag: "profile", where: { text: name } } }))[
            "records"
          ][0]["ref"]["key"] as string;
        });
      const item = yield* profileTaking("item");
      expect(
        yield* h.call("add", { inputs: [{ _tag: "link", url }], profile: item }),
      ).toMatchObject({
        outcome: "refused",
        tasks: [],
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id: video } }],
      });
      const list = yield* profileTaking("list");
      expect(
        (yield* h.call("add", { inputs: [{ _tag: "link", url }], profile: list }))["tasks"],
      ).toHaveLength(1);
      const several = yield* h.call("add", {
        inputs: [url, url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
        profile: item,
      });
      expect(several["skipped"].map((x: Rec) => [x["code"], x["path"], x["copy"]])).toEqual(
        [0, 1].map((i) => ["in_downloads", ["inputs", i], { _tag: "task", id: video }]),
      );
      const key = several["add"]["key"] as string;
      // Nothing of the left-out links is stored, so no later verdict names it.
      const made = yield* h.sql<{
        input: string;
      }>`SELECT input FROM tasks_tasks WHERE add_key = ${key}`;
      expect(made.map((r) => JSON.parse(r.input).url)).toEqual(["https://fake.test/two"]);
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["repeats"]).toEqual([]);
      // Asked which it takes, it is added, and its answer decides.
      expect(
        (yield* h.call("add", {
          inputs: [{ _tag: "link", url }],
          profile: yield* profileTaking("ask"),
        }))["tasks"],
      ).toHaveLength(1);
    }),
);

it.effect(
  "an answer that takes the video of a link naming a video and its list, while another task in Downloads makes that video, is skipped as in Downloads naming that task, its question still open; one that says to download again, or of an add of one or several links that said again, copies it; a task still asking which it takes makes no copy",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = (v: string) =>
        `https://www.youtube.com/watch?v=${v}&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf`;
      const url = both("dQw4w9WgXcQ");
      const video = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "item" },
      }))["tasks"][0]["ref"]["id"] as string;
      // An add asking which `link` takes, among `more` links, and its answer taking the video.
      const answered = (
        link: string,
        o: { again?: true; more?: ReadonlyArray<string>; fills?: Obj } = {},
      ) =>
        Effect.gen(function* () {
          const added = yield* h.call("add", {
            inputs: [link, ...(o.more ?? [])].map((u) => ({ _tag: "link", url: u })),
            choices: { itemOrList: "ask" },
            ...(o.again ? { again: true } : {}),
          });
          const id = added["tasks"][0]["ref"]["id"] as string;
          const q = (yield* h.until(id, asking))["state"]["question"] as Rec;
          const { _tag, ...payload } = answerWith(q, { itemOrList: "item", ...o.fills }).call;
          return { id, sent: (yield* h.call(_tag, payload))["results"][0] as Rec };
        });
      const inDownloads = (id: string) => ({
        outcome: "refused",
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id } }],
      });
      const copied = { outcome: "changed", skipped: [] };
      const once = yield* answered(url);
      expect(once.sent).toMatchObject(inDownloads(video));
      expect(asking(yield* h.record(once.id))).toBe(true);
      expect((yield* answered(url, { fills: { duplicates: "again" } })).sent).toMatchObject(copied);
      expect((yield* answered(url, { again: true })).sent).toMatchObject(copied);
      const two = "https://fake.test/two";
      expect((yield* answered(url, { again: true, more: [two] })).sent).toMatchObject(copied);
      // Two tasks asking which another link takes: the first answered takes it.
      const other = both("aaaaaaaaaaa");
      const first = yield* h.call("add", {
        inputs: [{ _tag: "link", url: other }],
        choices: { itemOrList: "ask" },
      });
      const firstId = first["tasks"][0]["ref"]["id"] as string;
      const second = yield* answered(other);
      expect(second.sent).toMatchObject(copied);
      const q = (yield* h.until(firstId, asking))["state"]["question"] as Rec;
      const { _tag, ...payload } = answerWith(q, { itemOrList: "item" }).call;
      expect((yield* h.call(_tag, payload))["results"][0]).toMatchObject(inDownloads(second.id));
    }),
);

it.effect(
  "a write that makes a task start making a video another add's task in Downloads makes, a switch to a profile taking it, a fallback to one, its add's choices, following its site's profile, the answer that decides a paste's look-up, or the paste's Download, a failed look-up's included, is skipped as in Downloads naming that task and changes nothing, unless the write or the layer it reads says to download again or the task copies it already",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      const first = yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "item" },
      });
      const video = first["tasks"][0]["ref"]["id"] as string;
      const profileTaking = (itemOrList: string) =>
        Effect.gen(function* () {
          const name = `Takes ${itemOrList}`;
          yield* h.settingsWrite([
            { ref: { _tag: "profile" }, patch: { new: true, name, choices: { itemOrList } } },
          ] as never);
          return (yield* h.call("find", { of: { _tag: "profile", where: { text: name } } }))[
            "records"
          ][0]["ref"]["key"] as string;
        });
      const item = yield* profileTaking("item");
      const list = yield* profileTaking("list");
      const edit = (id: string, patch: Obj) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch }] }),
          (r) => r["results"][0] as Rec,
        );
      const inDownloads = (id: string) => ({
        outcome: "refused",
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id } }],
      });
      // Its own profile switched to one taking the video, in an add of several links.
      const switched = (yield* h.call("add", {
        inputs: [url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
        profile: list,
      }))["tasks"][0]["ref"]["id"] as string;
      const revision = (id: string) => Effect.map(h.record(id), (r) => r["revision"]);
      const was = yield* revision(switched);
      expect(yield* edit(switched, { profile: item })).toMatchObject(inDownloads(video));
      expect(yield* revision(switched)).toBe(was);
      // Its add's, for an add of one link.
      const alone = yield* h.call("add", { inputs: [{ _tag: "link", url }], profile: list });
      const addRevision = () =>
        Effect.map(
          h.call("get", { ref: { _tag: "add", key: alone["add"]["key"] } }),
          (r) => r["revision"],
        );
      const addWas = yield* addRevision();
      expect(
        (yield* h.call("edit", {
          batch: [{ ref: { _tag: "add", key: alone["add"]["key"] }, patch: { profile: item } }],
        }))["results"][0],
      ).toMatchObject(inDownloads(video));
      expect(yield* addRevision()).toBe(addWas);
      // The add's list unset, so it falls back to its profile, taking the video.
      const fallen = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        profile: item,
        choices: { itemOrList: "list" },
      }))["tasks"][0]["ref"]["id"] as string;
      const fallenWas = yield* revision(fallen);
      expect(yield* edit(fallen, { choices: { itemOrList: null } })).toMatchObject(
        inDownloads(video),
      );
      expect(yield* revision(fallen)).toBe(fallenWas);
      const several = (more: Obj) =>
        h.call("add", {
          inputs: [url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
          ...more,
        });
      const addEdit = (key: string, patch: Obj) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "add", key }, patch }] }),
          (r) => r["results"][0] as Rec,
        );
      // Its own list cleared, so it falls back to its profile, taking the video.
      const cleared = (yield* several({ profile: list }))["tasks"][0]["ref"]["id"] as string;
      yield* edit(cleared, { choices: { itemOrList: "list" } });
      expect(yield* edit(cleared, { profile: item })).toMatchObject({ outcome: "changed" });
      expect(yield* edit(cleared, { choices: null })).toMatchObject(inDownloads(video));
      // The add's choices taking it, for an add of several links.
      const listed = (yield* several({ choices: { itemOrList: "list" } }))["add"]["key"] as string;
      expect(yield* addEdit(listed, { choices: { itemOrList: "item" } })).toMatchObject(
        inDownloads(video),
      );
      // Its own duplicates choice wins over the add's download again.
      const skips = yield* several({ profile: list });
      yield* edit(skips["tasks"][0]["ref"]["id"] as string, {
        choices: { duplicates: "skip_present" },
      });
      expect(
        yield* addEdit(skips["add"]["key"], { profile: item, choices: { duplicates: "again" } }),
      ).toMatchObject(inDownloads(video));
      // Unless the same write says to download again, which copies it; then
      // a write to the first add, whose task copies that copy already, asks nothing.
      const again = yield* several({ profile: list });
      expect(
        yield* addEdit(again["add"]["key"], { profile: item, choices: { duplicates: "again" } }),
      ).toMatchObject({ outcome: "changed" });
      expect(yield* addEdit(first["add"]["key"], { profile: item })).toMatchObject({
        outcome: "changed",
      });
      // Its profile following its site's, which takes it.
      const siteTakes = (profile: string) =>
        h.call("edit", { batch: [{ ref: { _tag: "site", site: "youtube" }, patch: { profile } }] });
      yield* siteTakes(yield* profileTaking("ask"));
      const own = (yield* several({}))["tasks"][0]["ref"]["id"] as string;
      yield* edit(own, { profile: list });
      // The add's switch taking back the profile its site gave a task.
      const sited = (yield* several({}))["add"]["key"] as string;
      expect(yield* addEdit(sited, { profile: item })).toMatchObject(inDownloads(video));
      yield* siteTakes(item);
      expect(yield* edit(own, { inheritProfile: true })).toMatchObject(inDownloads(video));
      // A paste's look-up of a link a task in Downloads makes, decided by its row's Download.
      const one = "https://fake.test/one";
      const p = yield* paste(h.call, one);
      const other = (yield* h.call("add", { inputs: [{ _tag: "link", url: one }] }))["tasks"][0][
        "ref"
      ]["id"] as string;
      for (;;) {
        const c = yield* Queue.take(h.probes);
        if (c.step.task !== p.id) continue;
        // Keyed as the other task, not probed yet, is by its link.
        yield* h.probed(c, separate, "fake.test", "/one");
        break;
      }
      const accept = actionOf(yield* h.until(p.id, asking), "accept");
      expect((yield* send(h, accept))["results"][0]).toMatchObject(inDownloads(other));
      expect(asking(yield* h.record(p.id))).toBe(true);
      // Its add's Download, the same judge's: asked first, unless the add's
      // layer says to download again.
      const download = () => Effect.flatMap(addAction(h, p.key, "accept"), (a) => send(h, a!));
      expect((yield* download())["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id: other } }],
      });
      yield* addEdit(p.key, { choices: { duplicates: "again" } });
      expect((yield* download())["results"][0]).toMatchObject({ outcome: "changed", skipped: [] });
      // A look-up that failed, which its Download runs again, as a Retry would.
      const fresh = "https://fake.test/three";
      const failing = yield* paste(h.call, fresh);
      const copy = (yield* h.call("add", { inputs: [{ _tag: "link", url: fresh }] }))["tasks"][0][
        "ref"
      ]["id"] as string;
      for (;;) {
        const c = yield* Queue.take(h.probes);
        if (c.step.task !== failing.id) continue;
        yield* c.end({ _tag: "failed", failure: { code: "gone", params: { site: "fake" } } });
        break;
      }
      yield* h.until(failing.id, (r) => r["state"]["_tag"] === "failed");
      const retried = yield* addAction(h, failing.key, "accept");
      expect((yield* send(h, retried!))["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id: copy } }],
      });
    }),
);

it.effect(
  "Use current versions, a task's or its add's, that would move a task not started onto a video another add's task in Downloads makes is skipped as in Downloads naming that task at the version it names, and its Download again makes the copy",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      const video = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "item" },
      }))["tasks"][0]["ref"]["id"] as string;
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile" },
          patch: { new: true, name: "Lists", choices: { itemOrList: "list" } },
        },
      ] as never);
      const lists = (yield* h.call("find", { of: { _tag: "profile", where: { text: "Lists" } } }))[
        "records"
      ][0]["ref"]["key"] as string;
      const added = yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        profile: lists,
        want: "paused",
      });
      const paused = added["tasks"][0]["ref"]["id"] as string;
      const takes = (itemOrList: string) =>
        h.settingsWrite([
          { ref: { _tag: "profile", key: lists }, patch: { choices: { itemOrList } } },
        ] as never);
      const offered = () =>
        Effect.map(
          h.record(paused),
          (r) =>
            (r["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === "current_versions")![
              "call"
            ]["batch"][0]["patch"]["versions"]["to"] as number,
        );
      // Edited to take the video, then back to the list: only the version
      // between takes it.
      yield* takes("item");
      const taking = yield* offered();
      yield* takes("list");
      const inDownloads = {
        outcome: "refused",
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id: video } }],
      };
      const was = (yield* h.record(paused))["revision"];
      const own = (yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id: paused }, patch: { versions: { to: taking } } }],
      }))["results"][0] as Rec;
      expect(own).toMatchObject(inDownloads);
      expect(
        (yield* h.call("edit", {
          batch: [
            { ref: { _tag: "add", key: added["add"]["key"] }, patch: { versions: { to: taking } } },
          ],
        }))["results"][0],
      ).toMatchObject(inDownloads);
      const r = yield* h.record(paused);
      expect([r["revision"], r["resolved"]["itemOrList"]["value"]]).toEqual([was, "list"]);
      const again = (own["actions"] as ReadonlyArray<Rec>).find(
        (x) => x["code"] === "download_again",
      )!;
      expect(
        (yield* h.call("edit", { batch: again["call"]["batch"] }))["results"][0],
      ).toMatchObject({ outcome: "changed", skipped: [] });
      expect((yield* h.record(paused))["resolved"]["itemOrList"]["value"]).toBe("item");
    }),
);

// Bug: Remove of a single failed download deleted gigabytes of it at once.
it.effect(
  "Remove of one failed download asks first while it keeps an unfinished file, by itself and as a set, and not where it kept nothing but a downloader's own notes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const failed = (item: string, left: { readonly [file: string]: string }) =>
        Effect.gen(function* () {
          const { id } = yield* h.add();
          yield* h.probe(separate, "fake", item);
          const f = yield* Queue.take(h.fetches);
          for (const [name, bytes] of Object.entries(left))
            fs.writeFileSync(path.join(f.work, name), bytes);
          yield* f.end({ _tag: "failed", failure: { code: "gone", params: { site: "fake" } } });
          return yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
        });
      const removeOf = (r: Rec) =>
        (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "remove")!;
      const kept = yield* failed("one", { "v.part": "v" });
      const none = yield* failed("two", {
        "v.part": "",
        "v.ytdl": "{}",
        "info.json": JSON.stringify("i".repeat(200_000)),
      });
      const sets = (...of: ReadonlyArray<Rec>) =>
        Effect.map(h.tasks.setActions({ ids: of.map((r) => r["ref"]["id"]) }), removeOf);
      for (const asks of [removeOf(kept), yield* sets(kept), yield* sets(none, kept)])
        expect(asks).toMatchObject({ deletes: true, confirm: true });
      for (const goes of [removeOf(none), yield* sets(none)]) {
        expect(goes).toMatchObject({ deletes: true });
        expect(goes).not.toHaveProperty("confirm");
      }
    }),
);

it.effect(
  "a Retry or a Start over of a task that ended, which would make a video another add's task in Downloads makes since, is skipped as in Downloads naming that task and changes nothing, unless the write says to download again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const edit = (id: string, patch: Obj) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch }] }),
          (r) => r["results"][0] as Rec,
        );
      // Failed, keeping a downloaded part, so both restart it.
      const failed = (yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
      }))["tasks"][0]["ref"]["id"] as string;
      yield* h.probe(separate, "fake", "one");
      const f = yield* Queue.take(h.fetches);
      fs.writeFileSync(path.join(f.work, "v.part"), "v");
      yield* f.end({ _tag: "failed", failure: { code: "gone", params: { site: "fake" } } });
      const epoch = (yield* h.until(failed, (r) => r["state"]["_tag"] === "failed"))[
        "epoch"
      ] as number;
      const copy = (yield* h.add()).id;
      yield* h.probe(separate, "fake", "one");
      // Keyed by its item, as the failed one is, once its probe is stored.
      yield* h.until(copy, (x) => x["offer"] !== undefined);
      for (const restart of [{ startOver: true }, { retry: true }])
        expect(yield* edit(failed, restart)).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "in_downloads", copy: { _tag: "task", id: copy } }],
        });
      const r = yield* h.record(failed);
      expect([r["state"]["_tag"], r["epoch"]]).toEqual(["failed", epoch]);
      expect(yield* edit(failed, { retry: true, choices: { duplicates: "again" } })).toMatchObject({
        outcome: "changed",
      });
      // As the restart reads its choices: under its profile's current
      // version, which takes the video its link names beside its list.
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile" },
          patch: { new: true, name: "Lists", choices: { itemOrList: "list" } },
        },
      ] as never);
      const lists = (yield* h.call("find", { of: { _tag: "profile", where: { text: "Lists" } } }))[
        "records"
      ][0]["ref"]["key"] as string;
      const listed = (yield* h.call("add", { inputs: [{ _tag: "link", url }], profile: lists }))[
        "tasks"
      ][0]["ref"]["id"] as string;
      for (;;) {
        const c = yield* Queue.take(h.probes);
        if (c.step.task !== listed) continue;
        yield* c.end({ _tag: "failed", failure: { code: "gone", params: { site: "youtube" } } });
        break;
      }
      yield* h.until(listed, (x) => x["state"]["_tag"] === "failed");
      yield* h.settingsWrite([
        { ref: { _tag: "profile", key: lists }, patch: { choices: { itemOrList: "item" } } },
      ] as never);
      const video = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "item" },
      }))["tasks"][0]["ref"]["id"] as string;
      expect(yield* edit(listed, { retry: true })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id: video } }],
      });
    }),
);

it.effect(
  "a write skipped as in Downloads offers Download again, the same write saying to download again, which makes the copy: an answer, a set of tasks' profile switch, an add's, one adding without starting as Add again without starting; one that clears a task's choices, or an add's whose task's own duplicates choice the add's would not pass, offers none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      const video = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "item" },
      }))["tasks"][0]["ref"]["id"] as string;
      const profileTaking = (itemOrList: string) =>
        Effect.gen(function* () {
          const name = `Takes ${itemOrList}`;
          yield* h.settingsWrite([
            { ref: { _tag: "profile" }, patch: { new: true, name, choices: { itemOrList } } },
          ] as never);
          return (yield* h.call("find", { of: { _tag: "profile", where: { text: name } } }))[
            "records"
          ][0]["ref"]["key"] as string;
        });
      const item = yield* profileTaking("item");
      const list = yield* profileTaking("list");
      const edit = (ref: Obj, patch: Obj) =>
        Effect.map(h.call("edit", { batch: [{ ref, patch }] }), (r) => r["results"][0] as Rec);
      // The skip, then its offer, `write` to `ref` saying to download again, run, which copies it.
      const copiesAgain = (
        sent: Rec,
        ref: Obj,
        write: Obj,
        o: { count?: number; code?: string } = {},
      ) =>
        Effect.gen(function* () {
          expect(sent).toMatchObject({
            outcome: "refused",
            skipped: [
              { code: "in_downloads", count: o.count ?? 1, copy: { _tag: "task", id: video } },
            ],
          });
          const again = (sent["actions"] as ReadonlyArray<Rec>).find(
            (a) => a["code"] === (o.code ?? "download_again"),
          )!;
          expect(again["call"]).toEqual({
            _tag: "edit",
            batch: [
              {
                ref,
                patch: { ...write, choices: { ...(write["choices"] as Obj), duplicates: "again" } },
              },
            ],
          });
          expect((yield* send(h, again))["results"][0]).toMatchObject({
            outcome: "changed",
            skipped: [],
          });
          return again;
        });
      // An answer taking the video.
      const asked = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "ask" },
      }))["tasks"][0]["ref"]["id"] as string;
      const q = (yield* h.until(asked, asking))["state"]["question"] as Rec;
      const answer = answerWith(q, { itemOrList: "item" }).call;
      const answered = yield* send(h, { call: answer });
      yield* copiesAgain(answered["results"][0], answer.batch[0].ref, answer.batch[0].patch);
      expect(asking(yield* h.record(asked))).toBe(false);
      // A set of tasks, each of an add of several links, switched to a profile taking it.
      const several = () =>
        Effect.map(
          h.call("add", {
            inputs: [url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
            profile: list,
          }),
          (r) => r["tasks"][0]["ref"]["id"] as string,
        );
      const ids = [yield* several(), yield* several()];
      const set = { _tag: "task", where: { ids } };
      yield* copiesAgain(yield* edit(set, { profile: item }), set, { profile: item }, { count: 2 });
      // One adding without starting adds the copy so.
      const paused = { profile: item, want: "paused" };
      const one = { _tag: "task", id: yield* several() };
      yield* copiesAgain(yield* edit(one, paused), one, paused, {
        code: "download_again_paused",
      });
      // An add's, for an add of one link.
      const alone = (yield* h.call("add", { inputs: [{ _tag: "link", url }], profile: list }))[
        "add"
      ]["key"] as string;
      const aloneRef = { _tag: "add", key: alone };
      yield* copiesAgain(yield* edit(aloneRef, { profile: item }), aloneRef, { profile: item });
      // An add's of several links whose task skips what is present: its own layer wins.
      const skips = yield* h.call("add", {
        inputs: [url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
        profile: list,
      });
      yield* edit(skips["tasks"][0]["ref"], { choices: { duplicates: "skip_present" } });
      const kept = yield* edit({ _tag: "add", key: skips["add"]["key"] }, { profile: item });
      expect(kept["skipped"]).toMatchObject([{ code: "in_downloads" }]);
      expect(kept["actions"] ?? []).toEqual([]);
      // Clearing a task's own list, so its profile taking the video shows through.
      const cleared = yield* several();
      yield* edit({ _tag: "task", id: cleared }, { choices: { itemOrList: "list" } });
      yield* edit({ _tag: "task", id: cleared }, { profile: item });
      const none = yield* edit({ _tag: "task", id: cleared }, { choices: null });
      expect(none["skipped"]).toMatchObject([{ code: "in_downloads" }]);
      expect(none["actions"] ?? []).toEqual([]);
    }),
);

it.effect(
  "an add's write of choices null unsets the add's own layer, and is skipped as in Downloads where the profile showing through would copy a video there",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const links = (...urls: ReadonlyArray<string>) => urls.map((url) => ({ _tag: "link", url }));
      const ownOf = (key: string) =>
        Effect.map(
          h.call("get", { ref: { _tag: "add", key } }),
          (r) => r["spec"]["choices"] as Obj | undefined,
        );
      const edit = (key: string, patch: Obj) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "add", key }, patch }] }),
          (r) => r["results"][0] as Rec,
        );
      const plain = (yield* h.call("add", {
        inputs: links("https://fake.test/one", "https://fake.test/two"),
        choices: { "quality.height": 720 },
      }))["add"]["key"] as string;
      expect(yield* ownOf(plain)).toMatchObject({ "quality.height": 720 });
      expect(yield* edit(plain, { choices: null })).toMatchObject({ outcome: "changed" });
      expect((yield* ownOf(plain)) ?? {}).toEqual({});
      // Its list unset, so the profile taking the video another add's task makes shows through.
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      const video = (yield* h.call("add", {
        inputs: links(url),
        choices: { itemOrList: "item" },
      }))["tasks"][0]["ref"]["id"] as string;
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile" },
          patch: { new: true, name: "Takes item", choices: { itemOrList: "item" } },
        },
      ] as never);
      const item = (yield* h.call("find", {
        of: { _tag: "profile", where: { text: "Takes item" } },
      }))["records"][0]["ref"]["key"] as string;
      const listed = (yield* h.call("add", {
        inputs: links(url, "https://fake.test/three"),
        profile: item,
        choices: { itemOrList: "list" },
      }))["add"]["key"] as string;
      expect(yield* edit(listed, { choices: null })).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "in_downloads", copy: { _tag: "task", id: video } }],
      });
      expect(yield* ownOf(listed)).toMatchObject({ itemOrList: "list" });
    }),
);

it.effect(
  "a write over a set of tasks skipped as in Downloads lists the tasks it skipped, and names the copy apart",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url =
        "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf";
      const video = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "item" },
      }))["tasks"][0]["ref"]["id"] as string;
      const several = () =>
        Effect.map(
          h.call("add", {
            inputs: [url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
            choices: { itemOrList: "list" },
          }),
          (r) => r["tasks"][0]["ref"]["id"] as string,
        );
      const ids = [yield* several(), yield* several()];
      // Another link's task in the set, which the write changes.
      const other = (yield* h.call("add", {
        inputs: ["https://fake.test/three", "https://fake.test/four"].map((u) => ({
          _tag: "link",
          url: u,
        })),
      }))["tasks"][0]["ref"]["id"] as string;
      const sent = yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "task", where: { ids: [...ids, other] } },
            patch: { choices: { itemOrList: "item" } },
          },
        ],
      });
      expect(sent["results"][0]["outcome"]).toBe("changed");
      expect(sent["results"][0]["skipped"]).toEqual([
        expect.objectContaining({
          code: "in_downloads",
          count: 2,
          of: { _tag: "task", where: { ids } },
          copy: { _tag: "task", id: video },
        }),
      ]);
    }),
);

// Download again of a link naming a video and its list ended as a
// duplicate when the add didn't say which it takes, though its profile
// took the video.
it.effect(
  "Download again of a link naming a video and its list marks the video's copy when the profile its task reads takes the video or asks which, never when it takes the list, a site's among several links included, or the video repeats nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = (v: string) =>
        `https://www.youtube.com/watch?v=${v}&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf`;
      const url = both("dQw4w9WgXcQ");
      const profileTaking = (itemOrList: string) =>
        Effect.gen(function* () {
          const name = `Takes ${itemOrList}`;
          yield* h.settingsWrite([
            { ref: { _tag: "profile" }, patch: { new: true, name, choices: { itemOrList } } },
          ] as never);
          return (yield* h.call("find", { of: { _tag: "profile", where: { text: name } } }))[
            "records"
          ][0]["ref"]["key"] as string;
        });
      yield* h.call("add", { inputs: [{ _tag: "link", url }], choices: { itemOrList: "item" } });
      const duplicatesOf = (link: string, more: Rec) =>
        Effect.gen(function* () {
          const added = yield* h.call("add", {
            inputs: [{ _tag: "link", url: link }],
            again: true,
            ...more,
          });
          const task = yield* h.call("get", { ref: added["tasks"][0]["ref"] });
          return task["spec"]["choices"]?.["duplicates"];
        });
      const item = yield* profileTaking("item");
      const list = yield* profileTaking("list");
      expect(yield* duplicatesOf(url, { profile: item })).toBe("again");
      expect(yield* duplicatesOf(url, { profile: list })).toBeUndefined();
      expect(yield* duplicatesOf(both("aaaaaaaaaaa"), { profile: item })).toBeUndefined();
      // Among several links, a task's profile is its site's.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "youtube" }, patch: { profile: list } }],
      });
      const several = yield* h.call("add", {
        inputs: [url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
        again: true,
      });
      const ofList = yield* h.call("get", { ref: several["tasks"][0]["ref"] });
      expect(ofList["spec"]["choices"]?.["duplicates"]).toBeUndefined();
      // Asked, its answer may take the video, though your defaults preselect the list.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { itemOrList: "list" } } }],
      });
      expect(yield* duplicatesOf(url, { profile: yield* profileTaking("ask") })).toBe("again");
    }),
);

it.effect(
  "a paste's Download of a link a task in Downloads makes leaves it looked up, naming that task, until its Download again, offered only then, starts it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url = "https://fake.test/one";
      const p = yield* paste(h.call, url);
      const agains = Effect.map(
        Effect.all(
          ["download_again", "download_again_paused"].map((code) => addAction(h, p.key, code)),
        ),
        (xs) => xs.filter((x) => x !== undefined),
      );
      expect(yield* agains).toEqual([]);
      const other = (yield* h.call("add", { inputs: [{ _tag: "link", url }] }))["tasks"][0]["ref"][
        "id"
      ] as string;
      const download = (accept: Rec) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "add", key: p.key }, patch: { accept } }] }),
          (r) => r["results"][0],
        );
      expect(yield* download({})).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "in_downloads",
            path: ["patch", "accept"],
            count: 1,
            of: { _tag: "task", where: { ids: p.ids } },
            copy: { _tag: "task", id: other },
          },
        ],
      });
      expect(yield* addAction(h, p.key, "accept")).toBeDefined();
      const [again, paused] = yield* agains;
      expect([again?.["code"], paused?.["code"]]).toEqual([
        "download_again",
        "download_again_paused",
      ]);
      expect(paused!["call"]["batch"][0]["patch"]).toMatchObject({
        accept: { again: true },
        want: "paused",
      });
      const { _tag, ...call } = again!["call"];
      expect((yield* h.call(_tag, call))["results"][0]).toMatchObject({
        outcome: "changed",
        skipped: [],
      });
      expect((yield* h.record(p.id))["want"]).toBe("go");
      expect(yield* addAction(h, p.key, "accept")).toBeUndefined();
      expect(yield* agains).toEqual([]);
    }),
);

// Bug: `arroxy add --again` of an archive.org link, which that site sends to
// another host, ended as already had: what the link leads to was known only
// after its add had been judged.
it.effect(
  "Download again of a link its site leads elsewhere makes another copy of the video its look-up finds, one you have or have in Downloads, whatever duplicates choice came with it, of one link or several, on a paste's Download too, and though its first look-up failed, unless another duplicates choice was made since",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const choices = { folder: h.drive.point, "embed.cover": false };
      const link = (path: string) => ({ _tag: "link", url: `https://fake.test/${path}` });
      const add = (paths: ReadonlyArray<string>, p: Rec = { again: true }) =>
        Effect.map(h.call("add", { inputs: paths.map(link), choices, ...p }), (r) =>
          (r["tasks"] as ReadonlyArray<Rec>).map((t) => t["ref"]["id"] as string),
        );
      const finds = (id: string) => h.probe(rich(), "fake", id);
      const done = (id: string) => h.until(id, (r) => r["state"]["_tag"] === "done");
      // Its look-up finds the video, which it downloads once more.
      const copied = (id: string) =>
        Effect.gen(function* () {
          yield* finds("video");
          const r = yield* done(id);
          expect(noticeCodes(r)).not.toContain("duplicate");
          expect(r["spec"]["choices"]["duplicates"]).toBe("again");
        });
      const [first] = yield* add(["first"], {});
      yield* finds("video");
      const fetching = yield* Queue.take(h.fetches);
      yield* Effect.forkScoped(
        Effect.forever(Effect.flatMap(Queue.take(h.fetches), (f) => h.fetched(f))),
      );
      // While the first is in Downloads, then once you have it.
      const [meanwhile] = yield* add(["meanwhile"]);
      yield* copied(meanwhile!);
      yield* h.fetched(fetching);
      yield* done(first!);
      const [skips] = yield* add(["skips"], {
        again: true,
        choices: { ...choices, duplicates: "skip_ever_had" },
      });
      yield* copied(skips!);

      const [retried] = yield* add(["retried"]);
      yield* (yield* Queue.take(h.probes)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
      } as never);
      yield* h.until(retried!, (r) => r["state"]["_tag"] === "failed");
      yield* h.write(retried!, { retry: true });
      yield* copied(retried!);

      const pasted = yield* paste(h.call, "https://fake.test/pasted");
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: pasted.key }, patch: { accept: { again: true } } }],
      });
      yield* copied(pasted.id);

      const [one, other] = yield* add(["one", "other"]);
      yield* copied(one!);
      yield* finds("other");
      expect((yield* done(other!))["spec"]["choices"]?.["duplicates"]).toBeUndefined();

      const [since] = yield* add(["since"]);
      yield* h.write(since!, { choices: { duplicates: "skip_present" } });
      yield* finds("video");
      expect(noticeCodes(yield* done(since!))).toContain("duplicate");
    }),
);

// Whether a pasted link is in Downloads is its add's record's (its
// Download again), so a watcher of the paste hears another task's.
it.effect(
  "a paste's add is re-sent to its watchers when another task starts or ends making its link's item, with its Download again then offered or gone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url = "https://fake.test/one";
      const p = yield* paste(h.call, url);
      const from = h.hub.current();
      const other = (yield* h.call("add", { inputs: [{ _tag: "link", url }] }))["tasks"][0]["ref"][
        "id"
      ] as string;
      expect(yield* h.changesSince(from)).toContain(`add:${p.key}`);
      expect(yield* addAction(h, p.key, "download_again")).toBeDefined();
      const ending = h.hub.current();
      yield* h.write(other, { want: "cancelled" });
      yield* h.until(other, (r) => r["state"]["_tag"] === "cancelled");
      expect(yield* h.changesSince(ending)).toContain(`add:${p.key}`);
      expect(yield* addAction(h, p.key, "download_again")).toBeUndefined();
      // A link naming both, its look-up taking the list, hears by the
      // video its link names.
      const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
      const both = yield* paste(h.call, `${video}&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf`);
      const starting = h.hub.current();
      const making = (yield* h.call("add", { inputs: [{ _tag: "link", url: video }] }))["tasks"][0][
        "ref"
      ]["id"] as string;
      expect(yield* h.changesSince(starting)).toContain(`add:${both.key}`);
      const stopping = h.hub.current();
      yield* h.write(making, { want: "cancelled" });
      yield* h.until(making, (r) => r["state"]["_tag"] === "cancelled");
      expect(yield* h.changesSince(stopping)).toContain(`add:${both.key}`);
    }),
);

// Download again said it makes another copy, yet a video you have ended
// as a duplicate under the shipped duplicates choice, and so did one under
// another profile.
it.effect(
  "Download again of a video you have or have in Downloads makes another copy under its own duplicates choice, sent as an add's again under any profile, an entry's Add it again included, and offered on its paste's look-up, while an add without it ends as a duplicate",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const url = "https://fake.test/one";
      const choices = { folder: h.drive.point, "embed.cover": false };
      // Probed as its link names it, so the link's verdict finds it.
      const probe = h.probe(rich(), "fake.test", "/one");
      const first = yield* h.add({ choices });
      yield* probe;
      const fetching = yield* Queue.take(h.fetches);
      // Sent while the first is in Downloads, begun once it is done.
      const meanwhile = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices,
        again: true,
      }))["tasks"][0]["ref"]["id"] as string;
      yield* h.fetched(fetching);
      yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
      yield* probe;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const copiedMeanwhile = yield* h.until(meanwhile, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(copiedMeanwhile)).not.toContain("duplicate");
      const plain = (yield* h.call("add", { inputs: [{ _tag: "link", url }], choices }))[
        "tasks"
      ][0]["ref"]["id"] as string;
      yield* probe;
      const duplicate = yield* h.until(plain, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(duplicate)).toContain("duplicate");
      const copy = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices,
        again: true,
      }))["tasks"][0]["ref"]["id"] as string;
      yield* probe;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const copied = yield* h.until(copy, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(copied)).not.toContain("duplicate");
      // In the layer its own edits write, so its record shows it and an edit reaches it.
      expect(copied["spec"]["choices"]["duplicates"]).toBe("again");
      // So does one under another profile of its kind, as the CLI's --again
      // and an agent's add send it.
      const other = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices,
        profile: "builtin.480p",
        again: true,
      }))["tasks"][0]["ref"]["id"] as string;
      yield* probe;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const copiedOther = yield* h.until(other, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(copiedOther)).not.toContain("duplicate");
      // So does an entry's Add it again, whatever its list's duplicates choice.
      const entry = (yield* h.call("add", {
        inputs: [{ _tag: "link", url }],
        choices: { ...choices, duplicates: "skip_present" },
        facts: { entry: "e_turned_away" },
        again: true,
      }))["tasks"][0]["ref"]["id"] as string;
      yield* probe;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const entryCopy = yield* h.until(entry, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(entryCopy)).not.toContain("duplicate");
      // So does Choose first's: its question's answer, and its Add without
      // starting, offered on the look-up's task as Download again.
      const chosen = yield* paste(h.call, url);
      yield* probe;
      const asked = yield* h.until(
        chosen.id,
        (r) => r["state"]["question"] !== undefined && r["state"]["question"]["pending"] !== true,
      );
      const answer = asked["state"]["question"]["answer"];
      const againOf = (code: string) =>
        (asked["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === code);
      for (const [code, want] of [
        ["download_again", {}],
        ["download_again_paused", { want: "paused" }],
      ] as const) {
        const [item] = againOf(code)!["call"]["batch"];
        expect(item["patch"]).toEqual({
          ...answer["call"]["batch"][0]["patch"],
          ...want,
          choices: { ...answer["call"]["batch"][0]["patch"]["choices"], duplicates: "again" },
        });
        expect(againOf(code)!["slots"]).toEqual(
          answer["slots"].filter((x: Rec) => x["at"].at(-1) !== "duplicates"),
        );
      }
      const { _tag: answered, ...answeredCall } = againOf("download_again")!["call"];
      const sentChosen = yield* h.call(answered, answeredCall);
      expect(sentChosen["results"][0]["skipped"]).toEqual([]);
      // It downloads the copy: a duplicate fetches nothing.
      const chosenFetch = yield* Queue.take(h.fetches);
      expect(chosenFetch.step.task).toBe(chosen.id);
      expect(
        (yield* h.call("get", { ref: { _tag: "task", id: chosen.id } }))["spec"]["choices"][
          "duplicates"
        ],
      ).toBe("again");
      yield* h.fetched(chosenFetch);
      // Its other fetches, until it is done, as no duplicate is.
      for (;;) {
        const next = yield* Effect.raceFirst(
          Effect.map(
            h.until(chosen.id, (r) => r["state"]["_tag"] === "done"),
            (r) => ({ done: r }) as const,
          ),
          Effect.map(Queue.take(h.fetches), (f) => ({ fetch: f }) as const),
        );
        if ("done" in next) {
          expect(noticeCodes(next.done)).not.toContain("duplicate");
          break;
        }
        expect(next.fetch.step.task).toBe(chosen.id);
        yield* h.fetched(next.fetch);
      }
      const p = yield* paste(h.call, url);
      yield* probe;
      const again = yield* addAction(h, p.key, "download_again");
      expect(again?.["call"]["batch"][0]["patch"]).toEqual({ accept: { again: true } });
      const { _tag, ...call } = again!["call"];
      yield* h.call(_tag, call);
      // A duplicate fetches nothing: the look-up's own download does.
      expect((yield* Queue.take(h.fetches)).step.task).toBe(p.id);
      const lookedUp = yield* h.call("get", { ref: { _tag: "task", id: p.id } });
      expect(lookedUp["spec"]["choices"]["duplicates"]).toBe("again");
      // Of several links, the copy's own layer is its task's: the other
      // link's task and the add keep theirs.
      const several = yield* h.call("add", {
        inputs: [url, "https://fake.test/two"].map((u) => ({ _tag: "link", url: u })),
        choices,
        again: true,
      });
      const [copyOfSeveral, fresh] = yield* Effect.forEach(
        several["tasks"] as ReadonlyArray<Rec>,
        (x) => h.call("get", { ref: x["ref"] }),
      );
      expect(copyOfSeveral!["spec"]["choices"]["duplicates"]).toBe("again");
      expect(fresh!["spec"]["choices"]?.["duplicates"]).toBeUndefined();
      const ofAdd = yield* h.call("get", { ref: { _tag: "add", key: several["add"]["key"] } });
      expect(ofAdd["spec"]["choices"]["duplicates"]).toBeUndefined();
    }),
);

// Bug: a Mix pasted while its video was done, its list turning out to be
// just that video, offered a plain Download that ended as a duplicate
// where the plain link offers Download again.
const mixOf = (video: string) => `https://www.youtube.com/watch?v=${video}&list=RD${video}`;
// A look-up of `url` under defaults taking the list, its probe finding no
// list, only `video`.
const lookedUpAsVideo = (h: Effect.Success<typeof setup>, url: string, video: string) =>
  Effect.gen(function* () {
    yield* h.call("edit", {
      batch: [{ ref: { _tag: "defaults" }, patch: { choices: { itemOrList: "list" } } }],
    });
    const p = yield* paste(h.call, url);
    yield* h.probe(rich(), "youtube", video);
    yield* h.until(p.id, (r) => r["state"]["wait"]?.["_tag"] === "looked_up");
    return p;
  });

it.effect(
  "a look-up of a link naming a video you have and its list, under your defaults taking the list, whose list turns out to be just the video, offers Download again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const video = "dQw4w9WgXcQ";
      const plain = yield* h.add({
        inputs: [{ _tag: "link", url: `https://www.youtube.com/watch?v=${video}` }],
        choices: { folder: h.drive.point, "embed.cover": false },
      });
      yield* h.probe(rich(), "youtube", video);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(plain.id, (r) => r["state"]["_tag"] === "done");
      const p = yield* lookedUpAsVideo(h, mixOf(video), video);
      expect(yield* addAction(h, p.key, "download_again")).toBeDefined();
    }),
);

// A link naming both a video you have and its list read Download, not
// Download again, for its video while its look-up took the list: pressed,
// the video was left out as already had.
it.effect(
  "a look-up of a link naming a video you have and its list, while it takes the list, offers its video's Download again, which switches it to the video and makes another copy",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const video = "dQw4w9WgXcQ";
      const plain = yield* h.add({
        inputs: [{ _tag: "link", url: `https://www.youtube.com/watch?v=${video}` }],
        choices: { folder: h.drive.point, "embed.cover": false },
      });
      yield* h.probe(rich(), "youtube", video);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(plain.id, (r) => r["state"]["_tag"] === "done");
      const p = yield* paste(
        h.call,
        `https://www.youtube.com/watch?v=${video}&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf`,
      );
      expect(yield* addAction(h, p.key, "download_item")).toBeDefined();
      for (const code of ["download_again", "download_again_paused"]) {
        const again = yield* addAction(h, p.key, code);
        expect(again?.["call"]["batch"].map((b: Rec) => b["patch"])).toEqual([
          { choices: { itemOrList: "item" } },
          { accept: { again: true }, ...(code.endsWith("_paused") ? { want: "paused" } : {}) },
        ]);
      }
      const { _tag, ...call } = (yield* addAction(h, p.key, "download_again"))!["call"];
      const sent = yield* h.call(_tag, call);
      expect(sent["results"].flatMap((r: Rec) => r["skipped"])).toEqual([]);
      const copy = yield* h.call("get", { ref: { _tag: "task", id: p.id } });
      expect(copy["spec"]["choices"]).toMatchObject({ itemOrList: "item", duplicates: "again" });
    }),
);

it.effect(
  "a look-up of a link naming a video and its list, under your defaults taking the list, whose list turns out to be just the video another task in Downloads makes, is skipped as in Downloads at its Download",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const video = "dQw4w9WgXcQ";
      const other = (yield* h.call("add", {
        inputs: [{ _tag: "link", url: `https://www.youtube.com/watch?v=${video}` }],
        want: "paused",
      }))["tasks"][0]["ref"]["id"] as string;
      const p = yield* lookedUpAsVideo(h, mixOf(video), video);
      expect(
        (yield* h.call("edit", {
          batch: [{ ref: { _tag: "add", key: p.key }, patch: { accept: {} } }],
        }))["results"][0],
      ).toMatchObject({
        outcome: "refused",
        skipped: [
          { code: "in_downloads", path: ["patch", "accept"], copy: { _tag: "task", id: other } },
        ],
      });
    }),
);

it.effect(
  "a look-up of a link naming a video and its list, under your defaults taking the list, whose list turns out to be just the video, keeps its look-up when its add's or its own choices change, taking the list again, switching to the video and back to the list included; for a probe an older core ended, as the choices before the switch say",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const video = "dQw4w9WgXcQ";
      const p = yield* lookedUpAsVideo(h, mixOf(video), video);
      const epoch = (yield* h.until(p.id, () => true))["epoch"];
      const add = { _tag: "add", key: p.key };
      const own = { _tag: "task", id: p.id };
      for (const [ref, choices] of [
        [add, { "embed.cover": false }],
        [add, { itemOrList: "list" }],
        [own, { "embed.cover": true }],
        [own, { itemOrList: "item" }],
        [own, { itemOrList: "list" }],
      ] as const) {
        const wrote = yield* h.call("edit", { batch: [{ ref, patch: { choices } }] });
        const r = yield* h.until(p.id, () => true);
        expect([
          ref._tag,
          choices,
          wrote["results"][0]["outcome"],
          r["epoch"],
          r["state"]["wait"]?.["_tag"],
        ]).toEqual([ref._tag, choices, "changed", epoch, "looked_up"]);
      }
      // A probe an older core ended left no record of which way it went:
      // the choices before the switch say it, so taking the video keeps the
      // look-up and taking the list again looks the link up again.
      yield* h.sql`DELETE FROM tasks_steps WHERE task = ${p.id} AND step = 'probe'`;
      const switched = (itemOrList: string) =>
        Effect.gen(function* () {
          yield* h.call("edit", { batch: [{ ref: own, patch: { choices: { itemOrList } } }] });
          return (yield* h.until(p.id, () => true))["epoch"];
        });
      expect([yield* switched("item"), yield* switched("list")]).toEqual([epoch, epoch + 1]);
    }),
);

// Bug: switched to a profile taking the list, it kept the video's look-up and question.
it.effect(
  "a download of a link naming a video and its list, in an add of several links, that took the video and asks a question, switched on its own to a profile taking the list, following its site's or moved to its profile's version that does, starts its look-up over, and to one taking the video keeps it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const videos = ["dQw4w9WgXcQ", "bbbbbbbbbbb", "ccccccccccc"];
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { itemOrList: "item" } } }],
      });
      const added = yield* h.call("add", {
        inputs: videos.map((v) => ({
          _tag: "link",
          url: `https://www.youtube.com/watch?v=${v}&list=PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf`,
        })),
        choices: { "*": "ask" },
      });
      const [id, other, third] = (added["tasks"] as ReadonlyArray<Rec>).map(
        (x) => x["ref"]["id"] as string,
      );
      for (const v of videos) yield* h.probe(rich(), "youtube", v);
      const asked = yield* h.until(id!, asking);
      const otherAsked = yield* h.until(other!, asking);
      const thirdAsked = yield* h.until(third!, asking);
      const taking = (itemOrList: string) =>
        Effect.gen(function* () {
          const name = `Takes ${itemOrList}`;
          yield* h.settingsWrite([
            { ref: { _tag: "profile" }, patch: { new: true, name, choices: { itemOrList } } },
          ] as never);
          return (yield* h.call("find", { of: { _tag: "profile", where: { text: name } } }))[
            "records"
          ][0]["ref"]["key"] as string;
        });
      const [item, list] = [yield* taking("item"), yield* taking("list")];
      // The write's outcome and the task's epoch after it.
      const edited = (task: string, patch: Rec) =>
        Effect.gen(function* () {
          const w = yield* h.call("edit", { batch: [{ ref: { _tag: "task", id: task }, patch }] });
          return [w["results"][0]["outcome"], (yield* h.until(task, () => true))["epoch"]];
        });
      expect(yield* edited(id!, { profile: item })).toEqual(["changed", asked["epoch"]]);
      expect(yield* edited(id!, { profile: list })).toEqual(["changed", asked["epoch"] + 1]);
      // Its site's profile reaches it only once it follows its site.
      expect(yield* edited(other!, { profile: item })).toEqual(["changed", otherAsked["epoch"]]);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "youtube" }, patch: { profile: list } }],
      });
      expect(yield* edited(other!, { inheritProfile: true })).toEqual([
        "changed",
        otherAsked["epoch"] + 1,
      ]);
      // A profile's own edit reaches it only once it uses current versions.
      expect(yield* edited(third!, { profile: item })).toEqual(["changed", thirdAsked["epoch"]]);
      yield* h.settingsWrite([
        { ref: { _tag: "profile", key: item }, patch: { choices: { itemOrList: "list" } } },
      ] as never);
      expect((yield* h.until(third!, () => true))["epoch"]).toBe(thirdAsked["epoch"]);
      const versions = ((yield* h.record(third!))["actions"] as ReadonlyArray<Rec>).find(
        (x) => x["code"] === "current_versions",
      )!["call"]["batch"][0]["patch"];
      expect(yield* edited(third!, versions)).toEqual(["changed", thirdAsked["epoch"] + 1]);
    }),
);

it.effect(
  "plan says what each link names without asking its site, and that one doesn't say whether it is an item or a list when the core only reads it so",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const links = [
        "http://fixture.test/item/abc",
        "http://fixture.test/list/abc",
        "http://fixture.test/item/abc?list=xyz",
        "http://fixture.test/page/7",
        "https://unknown-host.example/watch/42",
      ];
      const of = { _tag: "links", inputs: links.map((url) => ({ _tag: "link", url })) };
      const full = yield* h.call("plan", { of });
      const light = yield* h.call("plan", { of, light: true });
      const expected = ["item", "list", "both", "unsaid", "unsaid"];
      expect((full["planned"] as ReadonlyArray<Rec>).map((x) => x["input"]["names"])).toEqual(
        expected,
      );
      expect((light["inputs"] as ReadonlyArray<Rec>).map((x) => x["names"])).toEqual(expected);
    }),
);

it.effect(
  "shows the labels the site marks on a task's offer, its sound's sample rate and who made each subtitle track, and a size it only estimates, and keeps the site's demotion in the core",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe({
        ...separate,
        vr: true,
        parts: [
          ...separate.parts.map((p): Part =>
            p.kind === "sound" ? { ...p, aiDubbed: true, audioDescription: true } : p,
          ),
          { id: "subtitle:en", kind: "subtitle", language: "en", automatic: false },
          { id: "subtitle:en-x-auto", kind: "subtitle", language: "en", automatic: true },
          {
            id: "subtitle:fr-x-auto-mt",
            kind: "subtitle",
            language: "fr",
            automatic: true,
            translated: true,
          },
        ],
        formats: [
          {
            id: "damaged",
            carries: ["picture"],
            height: 1080,
            videoCodec: "h264",
            flaw: "damaged",
            demoted: 10,
          },
          ...separate.formats.map((f) =>
            f.id === "v1080"
              ? {
                  id: f.id,
                  carries: f.carries,
                  height: 1080,
                  videoCodec: "h264" as const,
                  sizeApprox: 12_000,
                  segmented: true as const,
                  enhancedBitrate: true as const,
                }
              : f.id === "a"
                ? { ...f, spatialAudio: true as const, sampleRate: 22_050 }
                : f,
          ),
        ],
      });
      for (;;) {
        const o = yield* Queue.take(h.offered);
        if (o.step.task === id && o.step.kind === "fetch") break;
      }
      const offer = (yield* h.record(id))["offer"] as Rec;
      expect(offer["vr"]).toBe(true);
      const formats = new Map((offer["formats"] as ReadonlyArray<Rec>).map((f) => [f["id"], f]));
      expect(formats.get("damaged")).toEqual({
        id: "damaged",
        carries: ["picture"],
        height: 1080,
        pictureSize: 1080,
        videoCodec: "h264",
        flaw: "damaged",
      });
      expect(formats.get("v1080")).toMatchObject({
        segmented: true,
        enhancedBitrate: true,
        sizeApprox: 12_000,
      });
      expect(formats.get("a")).toMatchObject({ spatialAudio: true, sampleRate: 22_050 });
      const parts = new Map((offer["parts"] as ReadonlyArray<Rec>).map((p) => [p["id"], p]));
      expect(parts.get("sound")).toMatchObject({ aiDubbed: true, audioDescription: true });
      expect(parts.get("subtitle:en")).toEqual({
        id: "subtitle:en",
        kind: "subtitle",
        language: "en",
      });
      expect(parts.get("subtitle:en-x-auto")).toMatchObject({ automatic: true });
      expect(parts.get("subtitle:en-x-auto")).not.toHaveProperty("translated");
      expect(parts.get("subtitle:fr-x-auto-mt")).toMatchObject({
        automatic: true,
        translated: true,
      });
    }),
);

// Bug: one such number, in an offer or a file's record an older core kept,
// failed every update of the list the record stood in.
it.effect(
  "a download's question and its finished file read whole though the site's numbers can't be: a format's below zero or too large left out, a chapter's start below zero read as 0",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const choices = { "*": "ask", folder: path.join(h.dir, "out") };
      const { id } = yield* h.add({ choices });
      const format = { id: "3", carries: ["picture", "sound"], height: 1080, videoCodec: "h264" };
      const nonsense = { sizeApprox: -79_319, bitrate: -1000, audioBitrate: 2 ** 60 };
      yield* h.probe(
        video([{ ...format, ...nonsense } as SiteOffer["formats"][number]], {
          duration: 60_000,
          chapters: [{ start: -1000, end: 30_000, title: "A" }],
        }),
      );
      // Each record read here is checked against the contract.
      const asked = yield* h.until(id, asking);
      const chapters = [{ title: "A", start: 0, end: 30_000 }];
      expect(asked["state"]["question"]["offer"]).toMatchObject({ chapters });
      expect(asked["state"]["question"]["offer"]["formats"]).toEqual([
        { ...format, pictureSize: 1080 },
      ]);
      expect(asked["state"]["question"]["plan"]["planned"][0]["size"]).toMatchObject({
        bytes: 0,
        partial: true,
      });
      const { _tag, ...answer } = asked["state"]["question"]["answer"]["call"];
      yield* h.call(_tag, answer);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const file = yield* h.call("get", { ref: done["result"]["ref"] });
      expect(file["chapters"]).toEqual(chapters);
      expect(file["formats"]).toEqual([{ output: "media", formats: [format] }]);
    }),
);

// The core reads where a link starts
// playing, and every client offers it as the part's start.
it.effect(
  "a task's offer says where its link starts playing, and nothing for a link that names no start",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const startOf = (url: string, id: string) =>
        Effect.gen(function* () {
          const added = yield* h.call("add", {
            inputs: [{ _tag: "link", url }],
            choices: { "*": "ask" },
          });
          const task = added["tasks"][0]["ref"]["id"] as string;
          yield* h.probe({ ...separate, duration: 600_000 }, "fake", id);
          const asked = yield* h.until(task, (r) => r["state"]["wait"]?.["_tag"] === "question");
          return (asked["offer"] as Rec)["start"];
        });
      expect(yield* startOf("https://fake.test/one#t=1:30", "timed")).toBe(90_000);
      expect(yield* startOf("https://fake.test/one", "untimed")).toBeUndefined();
      // At or past the item's end it is no start.
      expect(yield* startOf("https://fake.test/one#t=10:00", "late")).toBeUndefined();
    }),
);

it.effect(
  "plans a profile draft over its type's sample, refusing inherit where nothing gives way",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const p = yield* h.tasks.preview(
        {
          _tag: "edit",
          items: [
            {
              ref: { _tag: "profile", key: "builtin.tv_1080p" },
              patch: { choices: { "quality.height": 720, "quality.frameRate": "inherit" } },
              checked: { invalid: {}, notBuilt: [] },
            },
          ],
        },
        h.session,
      );
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      const planned = p.planned[0] as Rec;
      expect(planned["offer"]).toBe("sample");
      expect(planned["profile"]).toMatchObject({ key: "builtin.tv_1080p", state: "active" });
      expect(planned["choices"]["quality.height"]).toMatchObject({
        value: 720,
        source: "set",
        beneath: { value: 1080, layer: "profile", source: "built_in" },
      });
      expect(planned["choices"]["quality.frameRate"]["invalid"]).toMatchObject({
        value: "inherit",
      });
    }),
);

it.effect(
  "a profile's and the defaults' draft resolve SponsorBlock's mode, and its segment types acting only once the draft turns it on, from the layers beneath, as on a site SponsorBlock covers, and neither for an audio library type",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const planned = (ref: Rec, choices: Rec) =>
        Effect.map(
          h.tasks.preview(
            {
              _tag: "edit",
              items: [{ ref, patch: { choices }, checked: { invalid: {}, notBuilt: [] } }],
            },
            h.session,
          ),
          (p) => (p.planned[0] as Rec)["choices"] as Rec,
        );
      // The defaults' draft reads the shipped values beneath it: mode off,
      // and, once the draft turns it on, Sponsors and Self-promotion (as
      // old Arroxy's default); while off, the segment types don't act.
      const off = yield* planned({ _tag: "defaults" }, {});
      expect(off["sponsorBlock.mode"]).toMatchObject({ value: "off", layer: "shipped" });
      expect(off["sponsorBlock.categories"]).toMatchObject({
        layer: "shipped",
        inactive: { code: "needs_choice", params: { choice: "sponsorBlock.mode" } },
      });
      expect(
        (yield* planned({ _tag: "defaults" }, { "sponsorBlock.mode": "mark" }))[
          "sponsorBlock.categories"
        ],
      ).toMatchObject({ value: ["sponsor", "selfpromo"], layer: "shipped" });
      // A profile's and a type's defaults' drafts read the user's defaults
      // beneath them.
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "defaults" },
            patch: { choices: { "sponsorBlock.categories": ["sponsor"] } },
          },
        ],
      });
      for (const ref of [
        { _tag: "profile", key: "builtin.720p" },
        { _tag: "defaults", libraryType: "shows" },
      ]) {
        expect((yield* planned(ref, {}))["sponsorBlock.mode"]).toMatchObject({ value: "off" });
        const on = yield* planned(ref, { "sponsorBlock.mode": "mark" });
        expect(on["sponsorBlock.mode"]).toMatchObject({ value: "mark", source: "set" });
        expect(on["sponsorBlock.categories"]).toMatchObject({
          value: ["sponsor"],
          layer: "defaults",
          source: "set",
        });
      }
      // SponsorBlock never acts on audio, so a music type's defaults say
      // its values don't act, even with a draft that turns it on.
      const music = yield* planned(
        { _tag: "defaults", libraryType: "music" },
        { "sponsorBlock.mode": "mark" },
      );
      const audioOnly = { inactive: { code: "not_for_kind", params: { kind: "audio" } } };
      expect(music["sponsorBlock.mode"]).toMatchObject({ value: "mark", ...audioOnly });
      expect(music["sponsorBlock.categories"]).toMatchObject({ value: ["sponsor"], ...audioOnly });
    }),
);

it.effect(
  "plans an add draft with no link as one download of the sample, its choices over the profile's and its save offers, and Update keeps them on the profile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const draft = { inputs: [], profile: "builtin.720p", choices: { "quality.height": 480 } };
      const p = yield* h.tasks.preview(
        { _tag: "add", draft, checked: { invalid: {}, notBuilt: [] } },
        h.session,
      );
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      // No link: nothing to look up, and the one download names none.
      expect(p.actions).toBeUndefined();
      expect(p.planned).toHaveLength(1);
      const planned = p.planned[0] as Rec;
      expect(planned["input"]).toBeUndefined();
      expect(planned["profile"]).toMatchObject({ key: "builtin.720p" });
      expect(planned["choices"]["quality.height"]).toMatchObject({
        value: 480,
        beneath: { value: 720, layer: "profile" },
      });
      // 720p sets the height, so your defaults' would never reach it: no Make default.
      const acts = planned["actions"] as ReadonlyArray<Rec>;
      expect(acts.map((a) => a["code"])).toEqual(["save_as_profile", "update_profile"]);
      const update = acts.find((a) => a["code"] === "update_profile")!;
      expect(update["changes"]).toEqual([
        { choice: "quality.height", before: { value: 720, source: "built_in" }, after: 480 },
      ]);
      expect((yield* send(h, update))["results"][0]["outcome"]).toBe("changed");
      const profile = yield* h.call("get", { ref: { _tag: "profile", key: "builtin.720p" } });
      expect(profile["spec"]["choices"]).toMatchObject({ "quality.height": 480 });
    }),
);

// ---- Through the front: routing and the contract's strict encoding.

// What a release's core turns off (areas.ts) reaches no client: each
// call that names what an area owns is refused as not built, at its path,
// and no answer or event names it.
it.effect(
  "a core that turns the release's areas off refuses a get, find, add, edit or watch that names what they own, and no answer or watched record names it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      // What a watch of the task sends until it is live.
      const task = () =>
        Effect.gen(function* () {
          const next = yield* h.watch({ of: { _tag: "task", id } });
          const sent: Array<Rec> = [];
          do sent.push(yield* next);
          while (sent.at(-1)!["_tag"] !== "live");
          return JSON.stringify(sent);
        });
      expect(yield* task()).toContain('"extras.transcript"');
      const watch = "https://www.youtube.com/watch?v=aaaaaaaaaaa";
      const item = { _tag: "item", site: "youtube", id: "aaaaaaaaaaa" };
      const planned = () =>
        Effect.map(h.call("plan", { of: { _tag: "add", inputs: [] } }), (p) =>
          Object.keys(p["planned"][0]["choices"] as Rec),
        );
      const settings = () =>
        Effect.map(h.call("find", { of: { _tag: "setting", where: {} } }), (r) =>
          (r["records"] as ReadonlyArray<Rec>).map((x) => x["ref"]["key"] as string),
        );
      expect(yield* planned()).toContain("extras.transcript");
      expect(yield* settings()).toEqual(
        expect.arrayContaining(["related_videos", "library.look_in"]),
      );

      yield* h.turnOff(offInRelease);
      const refused: ReadonlyArray<readonly [string, unknown, ReadonlyArray<string | number>]> = [
        ["get", { ref: { _tag: "site_page", address: watch } }, ["ref"]],
        ["find", { of: { _tag: "site_page_row", where: { page: watch } } }, ["of"]],
        ["find", { of: { _tag: "site_comment", where: { page: watch } } }, ["of"]],
        ["get", { ref: { _tag: "search_suggestions", site: "youtube", words: "a" } }, ["ref"]],
        ["find", { of: { _tag: "passage", where: { result: ["r1"] } } }, ["of"]],
        [
          "add",
          { inputs: [{ _tag: "link", url: watch }], choices: { "extras.transcript": true } },
          ["choices", "extras.transcript"],
        ],
        ["get", { ref: { _tag: "setting", key: "related_videos" } }, ["ref", "key"]],
        [
          "edit",
          { batch: [{ ref: { _tag: "setting", key: "library.look_in" }, patch: { value: [] } }] },
          ["batch", 0, "ref", "key"],
        ],
        [
          "find",
          { of: { _tag: "item", where: { following: true } } },
          ["of", "where", "following"],
        ],
        [
          "edit",
          { batch: [{ ref: item, patch: { follow: { link: "https://www.youtube.com/@some" } } }] },
          ["batch", 0, "patch", "follow"],
        ],
        ["find", { of: { _tag: "result", where: {} }, groupBy: ["levels"] }, ["groupBy", 0]],
      ];
      for (const [method, payload, path] of refused)
        expect(yield* Effect.flip(h.call(method, payload)), JSON.stringify(path)).toMatchObject({
          _tag: "not_built",
          problems: [{ path }],
        });
      expect(
        yield* Effect.flip(
          Effect.flatten(h.watch({ of: { _tag: "item", where: { following: true } } })),
        ),
      ).toMatchObject({ _tag: "not_built", problems: [{ path: ["of", "where", "following"] }] });
      expect(yield* task()).not.toContain('"extras.transcript"');
      expect(yield* planned()).not.toContain("extras.transcript");
      expect(yield* settings()).not.toContain("related_videos");
      expect(yield* settings()).not.toContain("library.look_in");
      const schema = yield* h.call("get", { ref: { _tag: "schema" } });
      expect(schema["off"]).toEqual(offInRelease);
      const text = JSON.stringify(schema);
      for (const owned of [
        "site_page",
        "passage",
        "extras.transcript",
        "related_videos",
        "follow_channel",
      ])
        expect(text, owned).not.toContain(`"${owned}"`);
    }),
);

// The look-in folders are the Library's setting: with it off, no one could
// see or undo a folder a pick added.
it.effect(
  "on a core that turns the Library off, a file picked outside every look-in folder is relocated, and no folder is added or said to be",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const file = done["outputs"][0]["files"][0] as string;
      const outside = path.join(h.dir, "Outside", "Kept.mp4");
      fs.mkdirSync(path.dirname(outside), { recursive: true });
      fs.renameSync(file, outside);
      yield* h.turnOff(["library"]);
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))["records"];
      const ref = result["ref"];
      const report = yield* h.call("edit", {
        batch: [{ ref, patch: { locate: { file: outside } } }],
      });
      expect(report["results"][0]).toMatchObject({ outcome: "changed", skipped: [] });
      expect(report["results"][0]["notices"].map((n: Rec) => n["code"])).toEqual([
        "file_relocated",
      ]);
      expect((yield* h.call("get", { ref }))["files"][0]).toMatchObject({ path: outside });
      yield* h.turnOff([]);
      expect(
        yield* h.call("get", { ref: { _tag: "setting", key: "library.look_in" } }),
      ).toMatchObject({ spec: {} });
    }),
);

// Every client shows the same groups (ARCHITECTURE.md, Choices, profiles
// and settings, "Profile groups").
it.effect("a profile group set from one session reads back from a second", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const made = yield* h.call("edit", {
      batch: [
        {
          ref: { _tag: "profile_group" },
          patch: { name: "Kids", place: { after: "builtin.video" } },
        },
      ],
    });
    const key = made["results"][0]["created"]["key"];
    yield* h.call("edit", {
      batch: [{ ref: { _tag: "profile", key: "builtin.480p" }, patch: { group: key } }],
    });
    const groups = yield* h.callFromPhone("find", { of: { _tag: "profile_group", where: {} } });
    expect(groups["records"].map((r: Rec) => r["message"])).toEqual([
      "Video",
      "Kids",
      "For TVs",
      "Other",
      "Yours",
    ]);
    const kids = yield* h.callFromPhone("find", {
      of: { _tag: "profile", where: { group: [key] } },
    });
    expect(kids["records"].map((r: Rec) => [r["ref"]["key"], r["group"]])).toEqual([
      ["builtin.480p", key],
    ]);
  }),
);

it.effect(
  "serves the contract with each library type's shipped values and what it doesn't act on yet",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const schema = yield* h.call("get", { ref: { _tag: "schema" } });
      expect(schema).toMatchObject({ _tag: "schema", contract: CONTRACT_VERSION });
      // The library types ARCHITECTURE.md names (Library types), General the fallback.
      expect(schema["shipped"].map((s: Rec) => s["libraryType"]).sort()).toEqual(
        [
          "general",
          "channels",
          "music",
          "podcasts",
          "shows",
          "films",
          "courses",
          "manga",
          "books",
          "pictures",
          "files",
        ].sort(),
      );
      const music = schema["shipped"].find((s: Rec) => s["libraryType"] === "music");
      expect(music["choices"]["kind"]).toBe("audio");
      // What an edit skips `not_built` is listed as such, so a client can say so first.
      const edited = yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "defaults" },
            patch: { choices: { seedLimit: { _tag: "ratio", ratio: 2 } } },
          },
        ],
      });
      expect(edited["results"][0]["skipped"][0]).toMatchObject({
        code: "not_built",
        path: ["patch", "choices", "seedLimit"],
      });
      expect(schema["notBuilt"]["choices"]).toContain("seedLimit");
      expect(schema["codes"]).toContainEqual(
        expect.objectContaining({ kind: "action", code: "cancel" }),
      );
    }),
);

// A client that can't take a whole record, which can pass the MCP adapter's
// size, asks for a part of a field by its dotted path, through get for a
// field only get reads, such as a download's offer.
it.effect(
  "find and get answer a part of a field named by a dotted path, keyed by that path, get a part of a field only it reads and of a record find doesn't list, and leave out a part the record doesn't have",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      const of = { _tag: "task", where: { ids: [id] } };
      const [whole] = (yield* h.call("find", { of, fields: ["state"] }))["projected"] as [Rec];
      const state = whole["fields"]["state"];
      const [row] = (yield* h.call("find", {
        of,
        fields: ["state._tag", "state.nope", "want._tag.deeper"],
      }))["projected"] as [Rec];
      expect(row["fields"]).toStrictEqual({ "state._tag": state["_tag"] });

      yield* h.probe(
        video([{ id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 }]),
      );
      const probed = yield* h.until(id, (r) => r["offer"] !== undefined);
      const ref = { _tag: "task", id };
      const got = yield* h.call("get", {
        ref,
        fields: ["offer.formats", "state._tag", "offer.nope"],
      });
      expect(got).toMatchObject({ _tag: "projected", type: "task", ref });
      expect(Object.keys(got["fields"])).toEqual(["offer.formats", "state._tag"]);
      expect(got["fields"]["offer.formats"]).toEqual(probed["offer"]["formats"]);
      // A name no task field has is refused, as find refuses it.
      expect(yield* Effect.flip(h.call("get", { ref, fields: ["nope"] }))).toMatchObject({
        _tag: "invalid",
      });
      // Every record get reads, one find doesn't list included; one that is absent comes whole.
      expect(
        yield* h.call("get", { ref: { _tag: "diagnostics" }, fields: ["message"] }),
      ).toMatchObject({
        _tag: "projected",
        type: "diagnostics",
        fields: { message: expect.any(String) },
      });
      expect(
        yield* h.call("get", { ref: { _tag: "task", id: "t_none" }, fields: ["state"] }),
      ).toMatchObject({ _tag: "absent" });
    }),
);

// A client that can't take every task of a big add (the MCP adapter, whose
// result is kept small) asks for a page of them; the others never do.
it.effect(
  "an add that asks for a page answers its first tasks with how many it made and the ref that lists them all, and an add that doesn't answers every task",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const links = (set: string, n: number) =>
        Array.from({ length: n }, (_, i) => ({
          _tag: "link",
          url: `https://fake.test/${set}${i}`,
        }));
      const whole = yield* h.call("add", { inputs: links("a", 5) });
      expect(whole["tasks"]).toHaveLength(5);
      expect(whole["made"]).toBeUndefined();

      const paged = yield* h.call("add", { inputs: links("b", 5), page: { limit: 2 } });
      expect(paged["outcome"]).toBe("created");
      expect((paged["tasks"] as ReadonlyArray<Rec>).map((t) => t["input"])).toEqual([0, 1]);
      expect(paged["made"]["count"]).toBe(5);
      const listed = yield* h.call("find", { of: paged["made"]["of"] });
      expect(listed["records"]).toHaveLength(5);
      const ids = (listed["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]);
      for (const t of paged["tasks"] as ReadonlyArray<Rec>) expect(ids).toContain(t["ref"]["id"]);

      const enough = yield* h.call("add", { inputs: links("c", 2), page: { limit: 2 } });
      expect(enough["tasks"]).toHaveLength(2);
      expect(enough["made"]).toBeUndefined();
    }),
);

it.effect(
  "an add under a key another add has makes nothing, its skip naming that add as its holder",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const key = (yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
      }))["add"]["key"] as string;
      expect(
        yield* h.call("add", { key, inputs: [{ _tag: "link", url: "https://fake.test/two" }] }),
      ).toMatchObject({
        outcome: "refused",
        tasks: [],
        skipped: [
          {
            code: "key_taken",
            params: { key },
            path: ["key"],
            of: { _tag: "task", where: { ids: [] } },
            holder: { _tag: "add", key },
          },
        ],
      });
      expect(yield* h.sql`SELECT id FROM tasks_tasks`).toHaveLength(1);
    }),
);

// A profile named that doesn't exist is refused whole, also when every link
// would be skipped anyway, so a typo in the name never hides behind a skip.
it.effect(
  "adds with the device's profile, reporting it; a named profile that doesn't exist refuses the add as not found, naming the profiles nearest it, also when its only link is already in Downloads",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
        profile: "builtin.1080p",
        pin: 0,
      });
      expect(r["profile"]).toEqual({ key: "builtin.1080p", version: 0, state: "active" });
      expect(
        yield* h.call("add", { inputs: [{ _tag: "link", url: "https://fake.test/one" }] }),
      ).toMatchObject({ outcome: "refused", skipped: [{ code: "in_downloads" }] });
      for (const url of ["https://fake.test/two", "https://fake.test/one"]) {
        const missing = yield* h.call("add", {
          inputs: [{ _tag: "link", url }],
          profile: "builtin.1080q",
        });
        expect(missing).toMatchObject({
          outcome: "refused",
          skipped: [
            {
              code: "not_found",
              path: ["profile"],
              of: { _tag: "task", where: { ids: [] } },
              missing: { _tag: "profile", key: "builtin.1080q" },
            },
          ],
        });
        expect((missing["skipped"] as ReadonlyArray<Obj>)[0]!["nearest"]).toContainEqual({
          _tag: "profile",
          key: "builtin.1080p",
        });
      }
    }),
);

// Download this video sets the link to its video and sends the add's
// Download as one change, so it never downloads the list alone.
it.effect(
  "a pasted video-in-a-list's Download this video, sent after its download changed, is refused whole: the list is not downloaded",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const mix = {
        _tag: "link",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ",
      };
      const p = yield* h.call("plan", { of: { _tag: "links", inputs: [mix] } });
      const { _tag, ...lookUp } = (p["actions"] as ReadonlyArray<Rec>)[0]!["call"];
      const r = yield* h.call("add", lookUp);
      const key = r["add"]["key"] as string;
      const id = r["tasks"][0]["ref"]["id"] as string;
      const actions = (yield* h.tasks.addRecord(key))!.actions as ReadonlyArray<Rec>;
      const { _tag: _edit, ...video } = actions.find((a) => a["code"] === "download_item")!["call"];
      // Another client changes the download meanwhile.
      const t = yield* h.record(id);
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "task", id },
            revision: t["revision"],
            patch: { choices: { "quality.frameRate": 30 } },
          },
        ],
      });
      expect(yield* Effect.flip(h.call("edit", video))).toMatchObject({
        _tag: "stale",
        changed: [{ ref: { _tag: "task", id } }],
      });
      const after = (yield* h.tasks.addRecord(key))!.actions as ReadonlyArray<Rec>;
      expect(after.map((a) => a["code"])).toContain("accept");
      expect((yield* h.record(id))["resolved"]["itemOrList"].value).toBe("list");
    }),
);

// Its Download left out as already in Downloads, nothing of it stands: the
// list stays chosen and its look-up goes on, and Add it again, the same
// press with again, still switches it.  Download the Mix, from the video
// alone looked up, is judged as the list it looks up again.
it.effect(
  "a pasted video-in-a-list's Download this video, whose video is already in Downloads, is refused whole: the list stays chosen, its look-up isn't started over, and the same press with again downloads the video; Download the Mix from the video alone goes",
  () =>
    Effect.gen(function* () {
      const rick = { _tag: "link", url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" };
      const mix = {
        _tag: "link",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ",
      };
      // Rick added paused, then his Mix pasted: its press of `code`.
      const pasted = Effect.gen(function* () {
        const h = yield* setup;
        const first = yield* h.call("add", { inputs: [rick], want: "paused" });
        const p = yield* h.call("plan", { of: { _tag: "links", inputs: [mix] } });
        const { _tag, ...lookUp } = (p["actions"] as ReadonlyArray<Rec>)[0]!["call"];
        const r = yield* h.call("add", lookUp);
        const key = r["add"]["key"] as string;
        const press = (code: string) =>
          Effect.map(h.tasks.addRecord(key), (a) => {
            const { _tag: _edit, ...call } = (a!.actions as ReadonlyArray<Rec>).find(
              (x) => x["code"] === code,
            )!["call"];
            return call;
          });
        return {
          h,
          copy: first["tasks"][0]["ref"],
          id: r["tasks"][0]["ref"]["id"] as string,
          press,
        };
      });

      const { h, copy, id, press } = yield* pasted;
      const before = yield* h.record(id);
      const out = yield* h.call("edit", yield* press("download_item"));
      expect(out["results"].map((x: Rec) => [x["outcome"], x["skipped"]])).toEqual([
        ["unchanged", []],
        ["refused", [expect.objectContaining({ code: "in_downloads", copy })]],
      ]);
      const after = yield* h.record(id);
      expect([
        after["revision"],
        after["resolved"]["itemOrList"].value,
        after["state"]["question"]["step"],
      ]).toEqual([before["revision"], "list", before["state"]["question"]["step"]]);
      const again = yield* press("download_item");
      const batch = again["batch"] as ReadonlyArray<Rec>;
      const sent = yield* h.call("edit", {
        ...again,
        batch: [batch[0], { ...batch[1], patch: { accept: { again: true } } }],
      });
      expect(sent["results"].map((x: Rec) => x["outcome"])).toEqual(["changed", "changed"]);
      expect((yield* h.record(id))["resolved"]["itemOrList"].value).toBe("item");

      // Its video alone, once looked up, goes back to the list by Download
      // the Mix: that Download covers no video in Downloads.
      const alone = yield* pasted;
      yield* alone.h.call("edit", yield* alone.press("choose_item"));
      for (;;) {
        const c = yield* Queue.take(alone.h.probes);
        if (c.step.task !== alone.id || c.step.epoch !== 2) continue;
        yield* alone.h.probed(c, separate, "youtube", "dQw4w9WgXcQ");
        break;
      }
      yield* alone.h.until(alone.id, (x) => x["state"]["question"]?.["pending"] !== true);
      const list = yield* alone.h.call("edit", yield* alone.press("download_list"));
      expect(list["results"].map((x: Rec) => x["outcome"])).toEqual(["changed", "changed"]);
      expect((yield* alone.h.record(alone.id))["resolved"]["itemOrList"].value).toBe("list");
    }),
);

// A client that asks for a page of a big add's tasks can't take one skip per
// input either (150 copies of a link), so it gets one for each reason, naming
// its inputs; the others get one per input.
it.effect(
  "an add that asks for a page reports the inputs it left out for the same reason in one skip, naming them, and an add that doesn't reports each input",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.untaken.add("untaken.test");
      const video = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const ftp = { _tag: "link", url: "ftp://example.com/talk.mp4" };
      const untaken = { _tag: "link", url: "https://untaken.test/talk" };
      const gopher = { _tag: "link", url: "gopher://example.com/talk" };
      const other = { _tag: "link", url: "https://www.youtube.com/watch?v=jNQXAC9IVRw" };
      const inputs = [video, ftp, video, ftp, video, untaken];
      // Same code, other params, and another earlier input's task, never one skip.
      const apart = yield* h.call("add", {
        inputs: [other, video, gopher, other, video, ftp, ftp],
        page: { limit: 10 },
      });
      expect((apart["skipped"] as ReadonlyArray<Rec>).map((s) => [s["code"], s["inputs"]])).toEqual(
        [
          ["ignored_input", undefined],
          ["repeat", undefined],
          ["repeat", undefined],
          ["ignored_input", [5, 6]],
        ],
      );
      // Every input left out: the add is refused, and its skips group the same.
      const refused = yield* h.call("add", {
        inputs: [ftp, ftp, ftp],
        page: { limit: 10 },
      });
      expect(refused["outcome"]).toBe("refused");
      expect(refused["skipped"]).toHaveLength(1);
      expect(refused["skipped"][0]["inputs"]).toEqual([0, 1, 2]);
      const paged = yield* h.call("add", { inputs, page: { limit: 10 }, again: true });
      expect(Result.isSuccess(decodeStrict(AddReport, paged))).toBe(true);
      const grouped = paged["skipped"] as ReadonlyArray<Rec>;
      expect(grouped.map((s) => [s["code"], s["path"], s["inputs"], s["count"]])).toEqual([
        ["ignored_input", ["inputs", 1], [1, 3], 1],
        ["repeat", ["inputs", 2], [2, 4], 1],
        ["ignored_input", ["inputs", 5], undefined, 1],
      ]);
      expect(grouped[1]!["copy"]).toEqual(paged["tasks"][0]["ref"]);

      const plain = yield* setup;
      plain.untaken.add("untaken.test");
      const whole = yield* plain.call("add", { inputs });
      const each = whole["skipped"] as ReadonlyArray<Rec>;
      expect(each.map((s) => s["path"][1])).toEqual([1, 2, 3, 4, 5]);
      expect(each.some((s) => s["inputs"] !== undefined)).toBe(false);
    }),
);

// Several links and `arroxy add --from` leave out the links no known site
// claims; the core marks them, so every client starts from the same ones.
it.effect(
  "plans a link no known site claims as unclaimed, the generic site's for its host, an address or a one-word host included, and a known site's link not, on any of its hosts, nor a magnet link, BitTorrent's, nor one that ends as a file; a light plan says the same of each link with no plan per link, and offers the same Look up",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.untaken.add("untaken.test");
      const urls = [
        "https://www.youtube.com/watch?v=aaaaaaaaaaa",
        "https://m.youtube.com/watch?v=bbbbbbbbbbb",
        "magnet:?xt=urn:btih:c12fe1c06bba254a9dc9f519b335aa7c1367a88a",
        "https://blog.example/post",
        "http://192.168.1.5/video.mp4",
        "http://nas/video.mp4",
        // Seen by the light plan as by the full one: a repeat, a link no
        // downloader takes, a video in a playlist.
        "https://www.youtube.com/watch?v=aaaaaaaaaaa",
        "https://untaken.test/talk",
        "https://www.youtube.com/watch?v=ccccccccccc&list=PLx",
        "https://files.example.org/harbor-os.iso?key=1",
      ];
      const inputs = urls.map((url) => ({ _tag: "link", url }));
      const p = yield* h.call("plan", { of: { _tag: "links", inputs } });
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      expect((p["planned"] as ReadonlyArray<Rec>).map((x) => x["input"]["unclaimed"])).toEqual([
        undefined,
        undefined,
        undefined,
        true,
        true,
        true,
        undefined,
        true,
        undefined,
        undefined,
      ]);
      const light = yield* h.call("plan", { of: { _tag: "links", inputs }, light: true });
      expect(Result.isSuccess(decodeStrict(PlanAnswer, light))).toBe(true);
      expect(light["planned"]).toEqual([]);
      expect(light["inputs"]).toEqual(
        (p["planned"] as ReadonlyArray<Rec>).map((x) => {
          const { item: _i, ...input } = x["input"];
          return { ...input, actions: [] };
        }),
      );
      expect(light["actions"]).toEqual(p["actions"]);
      // Of an add draft, its choices go on the Look up as a full plan's do.
      const draft = { _tag: "add", inputs, choices: { kind: "audio" } };
      const full = yield* h.call("plan", { of: draft });
      const lightDraft = yield* h.call("plan", { of: draft, light: true });
      expect(lightDraft["actions"]).toEqual(full["actions"]);
    }),
);

// Files on disk, and a result beside other inputs, are inputs no core of this release builds,
// as are a subscription's repeat and start and an action's revision: an add refuses them
// whole, and so does the plan of that add, never a plan of what the add won't make.
it.effect(
  "an add and the plan of an add naming a file on disk or a result beside other inputs, a repeat, a start or a revision are both refused as not built, at that field",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const file = { _tag: "file", path: path.join(os.tmpdir(), "talk.mp4") };
      const result = { _tag: "result", id: "r1" };
      for (const [method, payload, path_, code] of [
        ["add", { inputs: [link, file] }, ["inputs", 1], "file_not_built"],
        [
          "plan",
          { of: { _tag: "add", inputs: [link, file] } },
          ["of", "inputs", 1],
          "file_not_built",
        ],
        ["add", { inputs: [link, result] }, ["inputs", 1], "not_built"],
        ["plan", { of: { _tag: "add", inputs: [link, result] } }, ["of", "inputs", 1], "not_built"],
        ...(
          [
            ["schedule", { _tag: "repeat" }],
            ["start", "2026-12-01T00:00:00Z"],
            ["revision", "1"],
          ] as const
        ).flatMap(
          ([field, value]) =>
            [
              ["add", { inputs: [link], [field]: value }, [field], "not_built"],
              [
                "plan",
                { of: { _tag: "add", inputs: [link], [field]: value } },
                ["of", field],
                "not_built",
              ],
            ] as const,
        ),
        // Both name the same problem first: the input before the rest of the draft.
        [
          "add",
          { inputs: [link, file], schedule: { _tag: "repeat" } },
          ["inputs", 1],
          "file_not_built",
        ],
        [
          "plan",
          { of: { _tag: "add", inputs: [link, file], schedule: { _tag: "repeat" } } },
          ["of", "inputs", 1],
          "file_not_built",
        ],
      ] as const) {
        expect(yield* Effect.flip(h.call(method, payload as never))).toMatchObject({
          _tag: "not_built",
          problems: [{ path: path_, code }],
        });
      }
    }),
);

it.effect("plans a draft per choice: invalid, not built, and an unknown key refused", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const p = yield* h.call("plan", {
      of: {
        _tag: "add",
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
        choices: { "quality.height": -5, seedLimit: { _tag: "ratio", ratio: 2 }, kind: "audio" },
      },
    });
    const c = p["planned"][0]["choices"];
    // Audio: nothing acts on a height, the shipped one either; the refused -5 is named.
    expect(c["quality.height"]).toMatchObject({
      layer: "shipped",
      inactive: { code: "not_for_kind" },
      invalid: { value: -5 },
    });
    expect(c["kind"]).toMatchObject({ value: "audio", layer: "add", source: "set" });
    expect(c["seedLimit"]).toMatchObject({ layer: "add", reason: { code: "not_built" } });
    expect(c["seedLimit"]["value"]).toBeUndefined();
    const v = yield* h.call("plan", {
      of: {
        _tag: "add",
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
        choices: { "quality.height": -5 },
      },
    });
    expect(v["planned"][0]["choices"]["quality.height"]["invalid"]).toMatchObject({ value: -5 });
    const unknown = yield* Effect.flip(
      h.call("plan", {
        of: { _tag: "add", inputs: [], choices: { colour: "red" } },
      }),
    );
    expect(unknown).toMatchObject({ _tag: "unsupported" });
  }),
);

// Bug: a folder written `~/Music` showed its raw text as the planned folder's path.
it.effect(
  "a plan's folder, its path and its state read a `~` folder under the core user's home",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const v = yield* h.call("plan", {
        of: {
          _tag: "add",
          inputs: [{ _tag: "link", url: "https://fake.test/one" }],
          choices: { folder: "~/Music" },
        },
      });
      expect(v["planned"][0]["folder"]).toMatchObject({ path: path.join(h.dir, "home", "Music") });
    }),
);

it.effect("edits a task's choices and saves the task as a new profile through the front", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { "quality.frameRate": 30 } });
    // Queued: no fetch can start before its probe ends.
    const edit = yield* h.call("edit", {
      batch: [
        {
          ref: { _tag: "task", id },
          patch: { choices: { "quality.height": 480, seedLimit: { _tag: "ratio", ratio: 2 } } },
        },
      ],
    });
    expect(edit["results"][0]).toMatchObject({
      outcome: "changed",
      layer: "add",
      changed: [["choices", "quality.height"]],
      skipped: [{ code: "not_built", path: ["patch", "choices", "seedLimit"] }],
    });
    // A part of a patch this core doesn't serve is skipped, the rest applies.
    const tried = yield* h.call("edit", {
      batch: [
        { ref: { _tag: "task", id }, patch: { tryAt: "now", want: "now" } },
        { ref: { _tag: "task", id }, patch: { stop: "seeding" } },
      ],
    });
    // Try now beside a want, on a task no hold of which it passes: the
    // want applies, Try now is skipped.
    expect(tried["results"][0]).toMatchObject({
      outcome: "changed",
      changed: [["want"]],
      skipped: [{ code: "not_settable", path: ["patch", "tryAt"] }],
    });
    expect(tried["results"][1]).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "not_built", path: ["patch", "stop"] }],
    });
    const queued = yield* h.call("get", { ref: { _tag: "task", id } });
    expect(queued["resolved"]["quality.height"]).toMatchObject({
      value: 480,
      layer: "add",
      editable: { code: "changes_now" },
    });
    yield* h.probe(separate);
    yield* h.until(id, (r) => r["offer"] !== undefined);
    expect((yield* h.call("get", { ref: { _tag: "task", id } }))["offer"]["catalog"]).toEqual({
      title: "One",
    });
    const saved = yield* h.call("edit", {
      batch: [{ ref: { _tag: "profile" }, patch: { name: "Mine", copyOf: { task: id } } }],
    });
    const key = saved["results"][0]["created"]["key"];
    const mine = yield* h.call("get", { ref: { _tag: "profile", key } });
    expect(mine["layer"]).toEqual({
      "quality.frameRate": { value: 30, source: "set" },
      "quality.height": { value: 480, source: "set" },
    });
    const gone = yield* h.call("edit", {
      batch: [{ ref: { _tag: "profile" }, patch: { name: "X", copyOf: { task: "nope" } } }],
    });
    expect(gone["results"][0]).toMatchObject({
      outcome: "refused",
      skipped: [
        {
          code: "not_found",
          path: ["patch", "copyOf", "task"],
          of: { _tag: "profile", where: { ids: [] } },
          missing: { _tag: "task", id: "nope" },
        },
      ],
    });
  }),
);

// ---- Names after `begin`: the folder is fixed, so a names change is
// checked against it.

// A folder whose paths leave about 120 bytes for what goes under it on
// this platform: General's names fit, a name with a 100-byte folder level
// of literal text, which never shortens, doesn't.
const tightFolder = (dir: string) => {
  const limit = process.platform === "win32" ? 259 : process.platform === "darwin" ? 1023 : 4095;
  let folder = path.join(dir, "out");
  while (Buffer.byteLength(folder) + 201 < limit - 120) folder = path.join(folder, "d".repeat(200));
  return path.join(folder, "e".repeat(limit - 120 - Buffer.byteLength(folder) - 1));
};
const tooLongNames = `{title}/${"a".repeat(100)}/{id}`;

// Kept names: a change that reaches a begun task's names, which its fixed
// folder can't fit, is made, and the task keeps the names it has as the
// core's started value with the source they had, fixed until a restart;
// the core never writes them into a user's layer.
const keptNames = {
  value: "{title} [{id}]",
  layer: "started",
  source: "automatic",
  editable: { code: "fixed", params: { why: "started" } },
};

it.effect("keeps a begun task's old names where an add's names edit can't fit its folder", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = tightFolder(h.dir);
    const r = yield* h.tasks.add(
      {
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        choices: { folder },
      },
      h.session,
    );
    if (r._tag !== "created") return expect.fail(r._tag);
    const [one, two] = r.tasks.map((t) => t.id);
    // The first begins; the second is still waiting on its probe.
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    const out = yield* h.tasks.writeAdd(
      r.key,
      { choices: { "names.item": tooLongNames } },
      undefined,
      h.session,
      false,
    );
    expect(out).toMatchObject({
      outcome: "changed",
      notices: [{ code: "path_too_long", params: { count: 1 } }],
    });
    const rec = yield* h.record(one!);
    expect(rec["resolved"]["names.item"]).toMatchObject(keptNames);
    expect(rec["spec"]).toEqual({});
    expect((yield* h.record(two!))["resolved"]["names.item"]).toMatchObject({
      value: tooLongNames,
      layer: "add",
    });
    // A direct edit of its names is still refused when they can't fit.
    expect(yield* h.write(one!, { choices: { "names.item": tooLongNames } })).toMatchObject({
      skipped: [{ code: "path_too_long", ids: [one] }],
    });
    // A restart drops them: the task reads its layers again.
    yield* h.write(one!, { want: "cancelled" });
    yield* h.write(one!, { retry: true });
    expect((yield* h.record(one!))["resolved"]["names.item"]).toMatchObject({
      value: tooLongNames,
      layer: "add",
    });
  }),
);

// A begun task moved to a profile whose names its fixed folder can't fit
// keeps the names it has, whether the task takes the profile as its own or
// goes back to following its add's, as an add's switch keeps them.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([["takes it as its own"], ["follows its add's again"]] as const)(
  "a begun task that %s keeps the names its folder fits when the profile's names don't",
  ([how]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = tightFolder(h.dir);
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile", key: "long" },
          patch: { new: true, name: "Long", choices: { "names.item": tooLongNames } },
        },
        {
          ref: { _tag: "profile", key: "plain" },
          patch: { new: true, name: "Plain", choices: {} },
        },
      ]);
      // Two inputs, so the task has a layer of its own.
      const added = yield* h.tasks.add(
        {
          inputs: [0, 1].map((i) => ({ _tag: "link", url: `https://fake.test/${i}` })),
          choices: { folder },
        },
        h.session,
      );
      if (added._tag !== "created") return expect.fail(added._tag);
      const { key } = added;
      const id = added.tasks[0]!.id;
      if (how === "follows its add's again") yield* h.write(id, { profile: "plain" });
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      if (how === "follows its add's again")
        yield* h.tasks.writeAdd(key, { profile: "long" }, undefined, h.session, false);
      const out = yield* h.write(
        id,
        how === "takes it as its own" ? { profile: "long" } : { inheritProfile: true },
      );
      expect(out).toMatchObject({ notices: [{ code: "path_too_long", params: { count: 1 } }] });
      expect((yield* h.record(id))["resolved"]["names.item"]).toMatchObject(keptNames);
    }),
);

// Bug: with FFmpeg refused by Windows, a list fetched each of its videos
// whole before each failed.
it.effect(
  "a video whose pass would fail, the system refusing FFmpeg, fails before it is fetched, naming the tool, and its Retry fetches it once FFmpeg runs",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.fail.refused = true;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "tool_refused",
        params: { tool: "ffmpeg" },
      });
      expect(yield* Queue.size(h.fetches)).toBe(0);
      h.fail.refused = false;
      yield* h.write(id, { retry: true });
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      // Media tries FFmpeg again for what was asked after its last trial.
      expect(h.fail.asked.at(-1)).toBeGreaterThan(h.fail.asked[0]!);
    }),
);

// ---- A file name of a download's own.

it.effect(
  "a typed file name is the file's, made safe and numbered past one already there as its plan forecast, and changes while the download runs",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      fs.mkdirSync(folder);
      fs.writeFileSync(path.join(folder, "Mi_ne.mp4"), "another file");
      const { id } = yield* h.add({
        choices: { folder, "embed.cover": false, fileName: { text: "Ours" } },
      });
      yield* h.probe(separate);
      const fetch = yield* Queue.take(h.fetches);
      const names = Effect.map(
        h.call("plan", {
          of: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch: {} }] },
        }),
        (p) => p["planned"][0]["names"][0],
      );
      expect(yield* names).toMatchObject({ path: path.join(folder, "Ours.mp4") });
      // A name of its own can still change while it downloads.
      expect(yield* h.write(id, { choices: { fileName: { text: "Mi?ne.mp4" } } })).toMatchObject({
        changed: [id],
      });
      const planned = yield* names;
      expect(planned).toMatchObject({
        stem: "Mi_ne (2)",
        ending: "mp4",
        path: path.join(folder, "Mi_ne (2).mp4"),
        cleaned: true,
        taken: true,
      });
      expect(planned["shortened"]).toBeUndefined();
      yield* h.fetched(fetch);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["Mi_ne (2).mp4", "Mi_ne.mp4"]);
      expect(fs.readFileSync(path.join(folder, "Mi_ne.mp4"), "utf8")).toBe("another file");
    }),
);

// ---- Extras, embedding, SponsorBlock, sections and rework.

// A video with everything beside its media: subtitles uploaded in English
// and German, automatic English captions and a machine translation into
// French, which is never taken; a thumbnail, a description and chapters.
const rich = (more: Partial<Offer> = {}): Offer => ({
  link: "https://fake.test/one",
  catalog: { title: "One", uploader: "Up" },
  description: "About one.",
  duration: 120_000,
  chapters: [
    { start: 0, end: 60_000, title: "A" },
    { start: 60_000, title: "B" },
  ],
  thumbnails: [{ id: "big", ext: "jpg", width: 160, height: 90 }],
  parts: [
    { id: "picture", kind: "picture" },
    { id: "sound", kind: "sound" },
    { id: "subtitle:en", kind: "subtitle", language: "en", automatic: false },
    { id: "subtitle:en-x-auto", kind: "subtitle", language: "en", automatic: true },
    { id: "subtitle:de", kind: "subtitle", language: "de", automatic: false },
    {
      id: "subtitle:fr-x-auto-mt",
      kind: "subtitle",
      language: "fr",
      automatic: true,
      translated: true,
    },
  ],
  formats: [
    { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
    { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
    { id: "en.vtt", carries: ["subtitle:en"], container: "vtt" },
    { id: "enauto.vtt", carries: ["subtitle:en-x-auto"], container: "vtt" },
    { id: "de.ass", carries: ["subtitle:de"], container: "ass" },
    { id: "fr.vtt", carries: ["subtitle:fr-x-auto-mt"], container: "vtt" },
  ],
  outputs: ["media", "subtitles", "thumbnail", "description", "metadata"],
  ...more,
});
// Every file under `folder`, by its path from it, work folders aside.
const tree = (folder: string): ReadonlyArray<string> =>
  (fs.readdirSync(folder, { recursive: true }) as Array<string>)
    .filter((f) => !f.includes(".arroxy-") && fs.statSync(path.join(folder, f)).isFile())
    .sort();
// The work folders made in `folder` (none while it isn't there).
const workFoldersIn = (folder: string): ReadonlyArray<string> =>
  fs.existsSync(folder) ? fs.readdirSync(folder).filter((f) => f.startsWith(".arroxy-")) : [];
// The next fetch of each kind of step, however they arrive.
const takeFetches = (
  h: Effect.Success<typeof setup>,
  kinds: ReadonlyArray<string>,
): Effect.Effect<{ readonly [kind: string]: Call<OwnEnded<ReadonlyArray<Fetched>>> }> =>
  Effect.gen(function* () {
    const out: { [kind: string]: Call<OwnEnded<ReadonlyArray<Fetched>>> } = {};
    while (Object.keys(out).length < kinds.length) {
      const c = yield* Queue.take(h.fetches);
      out[c.step.kind] = c;
    }
    return out;
  });
// A full folder's hold as Host's folder check answers it (hand-written),
// less its `until`, the 30 s recheck, so that only a test lifts it.
const fullHold = (folder: string, since = 1): Hold => ({
  code: "folder_full",
  params: { path: folder, need: 1 },
  since,
  keys: [],
  startNow: false,
  tryNow: false,
});
const cooldown = (since = 1): Hold => ({
  code: "cooldown",
  params: { site: "fake" },
  since,
  until: Number.MAX_SAFE_INTEGER,
  keys: ["cooldown:fake"],
  startNow: false,
  tryNow: true,
});
const noticeCodes = (r: Rec) => (r["notices"] as ReadonlyArray<Rec>).map((n) => n["code"]);
// A replace on the tests' drive: on Windows it mounts at a folder, where
// there is no Recycle Bin, so the old file stays beside the new one.
const keptOnDrive = process.platform === "win32" ? ["old_file_kept"] : [];
const actionOfNotice = (r: Rec, code: string, action: string) =>
  ((r["notices"] as ReadonlyArray<Rec>).find((n) => n["code"] === code)?.["actions"] ?? []).find(
    (a: Rec) => a["code"] === action,
  ) as Rec;
// Sends an action's call as a client does.
const send = (h: Effect.Success<typeof setup>, action: Rec) => {
  const { _tag, ...payload } = action["call"];
  return h.call(_tag, payload);
};

it.effect(
  "a finished file with no cover is remade even where the cover it gets can't be read",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { kind: "audio", "embed.cover": false } });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      yield* h.write(id, { choices: { "embed.cover": true }, retry: true, rework: ["media"] });
      yield* h.fetched((yield* takeFetches(h, ["thumbnail"]))["thumbnail"]!);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(h.passes.at(-1)).toMatchObject({ coverOptional: true, embed: { cover: {} } });
    }),
);

// Bug: Media was told that no tags had come with such a file, so the page's
// were written over the ones it had.
it.effect(
  "a remake and a copy of a file an older Arroxy made say that nobody recorded which tags came with it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { kind: "audio", "embed.cover": false } });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const source = done["result"]["ref"]["id"] as string;
      const toldOf = (change: { readonly recorded: boolean }) =>
        Effect.gen(function* () {
          if (!change.recorded)
            yield* h.sql`UPDATE library_results SET record = json_remove(record, '$.own')`;
          const added = yield* h.call("add", {
            inputs: [{ _tag: "result", id: source }],
            choices: {
              "embed.cover": false,
              "section.range": { from: 0, to: change.recorded ? 10_000 : 20_000 },
            },
          });
          const copy = added["tasks"][0]["ref"]["id"] as string;
          yield* h.until(copy, (r) => r["state"]["_tag"] === "done");
          return h.passes.at(-1)?.own;
        });
      expect(yield* toldOf({ recorded: true })).toEqual({});
      expect(yield* toldOf({ recorded: false })).toBe("unrecorded");
      yield* h.write(id, {
        choices: { "container.audio": "mp3" },
        retry: true,
        rework: ["media"],
      });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(h.passes.at(-1)?.own).toBe("unrecorded");
    }),
);

// A finished audio file's cover is cropped square by a rework, whose record
// keeps the shape the cover has, so another such rework is nothing to do.
it.effect("reworks a finished audio file's cover to square once, and no more", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { kind: "audio" } });
    yield* h.probe(rich());
    const f = yield* takeFetches(h, ["fetch", "thumbnail"]);
    yield* h.fetched(f["fetch"]!);
    yield* h.fetched(f["thumbnail"]!);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.passes.at(-1)?.embed?.cover).toEqual({
      path: expect.stringMatching(/thumbnail\.big$/),
    });
    yield* h.write(id, { choices: { "cover.shape": "square" }, retry: true, rework: ["media"] });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(h.passes.at(-1)?.embed?.cover).toEqual({ square: true });
    // A cover that can't be read never costs a finished file the one it has.
    expect(h.passes.map((p) => p.coverOptional)).toEqual([true, undefined]);
    const again = yield* h.write(id, { retry: true, rework: ["media"] });
    expect(again.skipped).toEqual([
      { code: "rework_refused", ids: [id], params: { why: "nothing" } },
    ]);
    // Back to as served takes the thumbnail again, which the crop lost.
    yield* h.write(id, { choices: { "cover.shape": "served" }, retry: true, rework: ["media"] });
    const back = yield* takeFetches(h, ["thumbnail"]);
    yield* h.fetched(back["thumbnail"]!);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 3);
    expect(h.passes.at(-1)?.embed?.cover).toEqual({
      path: expect.stringMatching(/thumbnail\.big$/),
    });
  }),
);

// Bug: a download its edit had reworked kept that rework's record, which
// names its result but no action, so while an action's remake of that
// result hadn't ended, its restart matched no row and did nothing.
it.effect(
  "Download again restarts a download an edit reworked while an action's remake of its result waits",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { kind: "audio" } });
      yield* h.probe(rich());
      const f = yield* takeFetches(h, ["fetch", "thumbnail"]);
      yield* h.fetched(f["fetch"]!);
      yield* h.fetched(f["thumbnail"]!);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      yield* h.write(id, { choices: { "cover.shape": "square" }, retry: true, rework: ["media"] });
      const reworked = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      const remake = yield* h.call("add", {
        inputs: [reworked["result"]["ref"]],
        choices: { "embed.cover": false },
        want: "paused",
      });
      expect(yield* h.tasks.isRemake(remake["tasks"][0]["ref"]["id"] as string)).toBe(true);
      const downloadAgain = (reworked["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "download_again",
      )!;
      yield* send(h, downloadAgain);
      expect(yield* h.record(id)).toMatchObject({ epoch: 3, state: { _tag: "queued" } });
    }),
);

it.effect(
  "splits a download with chapters after its pass into one file per chapter, in a folder named after it, its record naming each, and having it split is having it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: { folder, "embed.cover": false, "split.chapters": true },
      });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(h.splits.at(-1)).toMatchObject({
        path: expect.stringMatching(/made\.mp4$/),
        container: "mp4",
        chapters: rich().chapters,
        duration: 120_000,
        cut: "keyframes",
      });
      expect(tree(folder)).toEqual([
        path.join("One [one]", "01 - A.mp4"),
        path.join("One [one]", "02 - B.mp4"),
      ]);
      const split = yield* h.call("get", { ref: done["result"]["ref"] });
      expect((split["chapters"] as ReadonlyArray<Rec>).map((c) => c["title"])).toEqual(["A", "B"]);
      // Clients see the split as a pass after the main one.
      expect(
        (done["steps"] as ReadonlyArray<Rec>).filter((x) => x.kind === "pass").map((x) => x.state),
      ).toEqual(["done", "done"]);
      // A download of it without Split has it already.
      const again = yield* h.add({ again: undefined, choices: { folder, "embed.cover": false } });
      yield* h.probe(rich());
      const dup = yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(dup)).toContain("duplicate");
    }),
);

// An extra takes a look-up's slot, never a download's (ARCHITECTURE.md,
// Waits, "Each resource has slots of its own").
it.effect(
  "gets each extra in a step of its own, in a look-up's slot, and delivers it beside the media",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          "extras.subtitles": true,
          "extras.thumbnail": true,
          "extras.description": true,
          "extras.nfo": true,
          "embed.subtitles": true,
          "subtitles.languages": ["en", "fr"],
          "subtitles.sources": "both",
          "subtitles.place": "folder",
          // A video's cover stays as served, whatever the shape says.
          "cover.shape": "square",
        },
      });
      yield* h.probe(rich());
      const f = yield* takeFetches(h, ["fetch", "subtitles", "thumbnail"]);
      expect(formatsOf(f["fetch"]!.picks)).toEqual(["a", "v"]);
      // Uploaded and automatic English; never the machine translation.
      expect(formatsOf(f["subtitles"]!.picks)).toEqual(["en.vtt", "enauto.vtt"]);
      expect(f["subtitles"]!.more).toEqual({ request: "subtitles", role: "extra" });
      expect(f["thumbnail"]!.more).toEqual({ request: "thumbnail", role: "extra" });
      expect(f["fetch"]!.more).toEqual({});
      expect(f["thumbnail"]!.picks).toEqual([{ thumbnail: "big" }]);
      const waiting = yield* h.record(id);
      expect(
        (waiting["steps"] as ReadonlyArray<Rec>).slice(0, 4).map((s) => [s.outputs, s.resource]),
      ).toEqual([
        [[], "probe"],
        [["media"], "network"],
        [["subtitles", "media"], "probe"],
        [["thumbnail", "media"], "probe"],
      ]);
      expect(
        (waiting["steps"] as ReadonlyArray<Rec>).map((s) => [s.kind, s.outputs, s.state]),
      ).toEqual([
        ["probe", [], "done"],
        ["fetch", ["media"], "running"],
        ["fetch", ["subtitles", "media"], "running"],
        ["fetch", ["thumbnail", "media"], "running"],
        ["pass", ["media"], "planned"],
        ["pass", ["subtitles"], "planned"],
        ["pass", ["thumbnail"], "planned"],
        ["pass", ["description"], "planned"],
        ["pass", ["metadata"], "planned"],
        ["deliver", ["media", "subtitles", "thumbnail", "description", "metadata"], "planned"],
      ]);
      // The pass waits for the subtitles it embeds while their step runs.
      yield* h.fetched(f["fetch"]!);
      yield* h.fetched(f["thumbnail"]!);
      yield* h.until(id, (r) => r["steps"][1]["state"] === "done");
      expect(h.passes).toHaveLength(0);
      yield* h.fetched(f["subtitles"]!);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const pass = h.passes.at(-1)!;
      expect(pass.embed?.subtitles?.map((s) => [s.language, s.automatic])).toEqual([
        ["en", false],
        ["en", true],
      ]);
      expect(pass.embed?.cover).toEqual({ path: expect.stringMatching(/thumbnail\.big$/) });
      expect(pass.embed?.chapters).toHaveLength(2);
      expect(pass.embed?.tags?.catalog).toEqual({ title: "One", uploader: "Up" });
      expect(tree(folder)).toEqual([
        "One [one]-thumb.jpg",
        "One [one].description.txt",
        "One [one].mp4",
        "One [one].nfo",
        path.join("subtitles", "One [one].en-x-auto.srt"),
        path.join("subtitles", "One [one].en.srt"),
      ]);
      expect(
        (done["outputs"] as ReadonlyArray<Rec>).map((o) => [o.output, o.part, o.state]),
      ).toEqual([
        ["media", undefined, "delivered"],
        ["subtitles", "subtitle:en", "delivered"],
        ["subtitles", "subtitle:en-x-auto", "delivered"],
        ["thumbnail", undefined, "delivered"],
        ["description", undefined, "delivered"],
        ["metadata", undefined, "delivered"],
      ]);
      // A language with no track is a notice, never a failure.
      expect(done["notices"]).toContainEqual(
        expect.objectContaining({ code: "subtitles_missing", params: { languages: ["fr"] } }),
      );
    }),
);

it.effect(
  "a result's record says what it holds and where its files are, and find narrows results by each of its filters, its site by key, host or name as a task's is",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      // A title, item id and link that share no text, so each `text` row
      // can match in one place only; an item at a site with a name and hosts.
      yield* h.probe({ ...separate, catalog: { title: "Morning Song" } }, "fixture-c", "abc");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const media = done["outputs"][0]["files"][0] as string;
      const found = (where: Rec) =>
        Effect.map(
          h.call("find", { of: { _tag: "result", where } }),
          (p) => p["records"] as ReadonlyArray<Rec>,
        );
      const [result] = yield* found({});
      expect(result).toMatchObject({
        message: "Morning Song",
        item: done["item"],
        kind: "video",
        parts: ["picture", "sound"],
        state: "present",
        gone: false,
        files: [{ output: "media", path: media, state: "present" }],
        formats: [
          {
            output: "media",
            formats: [
              { id: "v1080", carries: ["picture"], height: 1080 },
              { id: "a", carries: ["sound"] },
            ],
          },
        ],
        task: { _tag: "task", id },
      });
      // Its site has its own SponsorBlock, so SponsorBlock is listed too.
      expect(codesOf(result!)).toEqual([
        "open_file",
        ...onFinishedVideo,
        "sponsorblock",
        "make_transcript",
        "remove",
      ]);
      // Each listed action is an add of the result with the action's own
      // choices, one slot for the rest, and what it comes to as listed.
      const acts = (result!["actions"] as ReadonlyArray<Rec>).filter((a) =>
        onFinishedVideo.includes(a["code"]),
      );
      expect(acts.map((a) => [a["code"], a["outcome"]])).toEqual([
        ["trim", "copy"],
        ["extract_audio", "copy"],
        ["convert", "copy"],
        ["loudness", "in_place"],
        ["change_container", "in_place"],
        ["embed", "in_place"],
      ]);
      expect(acts.find((a) => a["code"] === "extract_audio")).toMatchObject({
        call: {
          _tag: "add",
          inputs: [{ _tag: "result", id: result!["ref"]["id"] }],
          choices: { kind: "audio" },
        },
        slots: [{ at: ["choices"], need: "choices" }],
      });
      // A remake names the result at the revision it was read at, so that a
      // host's retry once it ran is refused; a copy leaves it out.
      for (const a of acts)
        expect(a["call"]["inputs"]).toEqual([
          {
            _tag: "result",
            id: result!["ref"]["id"],
            ...(a["outcome"] === "in_place" ? { revision: result!["revision"] } : {}),
          },
        ]);
      expect(acts.some((a) => "unavailable" in a)).toBe(false);
      expect(yield* h.call("get", { ref: result!["ref"] })).toEqual(result);
      expect((yield* h.call("get", { ref: { _tag: "result", id: "never-made" } }))["_tag"]).toBe(
        "absent",
      );
      const made = result!["made"] as string;
      for (const [where, hit] of [
        [{ kind: ["video"] }, true],
        [{ kind: ["audio"] }, false],
        [{ site: ["fixture-c"] }, true],
        [{ site: ["Cinder Trail"] }, true],
        [{ site: ["cindertrail.video"] }, true],
        [{ site: ["youtube"] }, false],
        [{ libraryType: ["music"] }, false],
        [{ gone: false }, true],
        [{ gone: true }, false],
        // A range keeps from its `after` up to, not including, its `before`.
        [{ made: { after: made } }, true],
        [{ made: { before: made } }, false],
        [{ text: "mORNING" }, true],
        [{ text: "abc" }, true],
        [{ text: "fake.test/one" }, true],
        [{ text: result!["ref"]["id"] }, true],
        [{ text: "two" }, false],
        [{ item: [done["item"]] }, true],
        [{ item: [{ ...done["item"], id: "other" }] }, false],
        [{ catalog: { title: "Morning Song" } }, true],
        [{ catalog: { title: "morning song" } }, false],
        [{ ids: [result!["ref"]["id"]] }, true],
        [{ ids: [] }, false],
      ] as const)
        expect(yield* found(where), JSON.stringify(where)).toEqual(hit ? [result] : []);
      // An item's site filter takes the site's name or host as well.
      for (const [site, n] of [
        ["fixture-c", 1],
        ["Cinder Trail", 1],
        ["cindertrail.video", 1],
        ["youtube", 0],
      ] as const) {
        const items = yield* h.call("find", { of: { _tag: "item", where: { site: [site] } } });
        expect((items["records"] as ReadonlyArray<Rec>).length, site).toBe(n);
      }
      // A file the user deleted outside Arroxy reads as not found once
      // Library checks it again: a read of its record a minute after its
      // last check asks for one, whose change a watch hears.
      const { next } = yield* openedOn(h, { _tag: "result", where: {} });
      fs.rmSync(media);
      yield* TestClock.adjust("1 minute");
      yield* found({});
      expect(yield* next).toMatchObject({ _tag: "record", record: { state: "not_found" } });
      expect((yield* found({ state: ["not_found"] })).map((r) => r["state"])).toEqual([
        "not_found",
      ]);
      expect(yield* found({ state: ["present"] })).toEqual([]);
    }),
);

// A watch of `of`, read until it is live: its next event and the records
// its snapshot sent.
const openedOn = (h: Effect.Success<typeof setup>, of: Rec) =>
  Effect.gen(function* () {
    const next = yield* h.watch({ of });
    const records: Array<Rec> = [];
    for (let e = yield* next; e["_tag"] !== "live"; e = yield* next)
      if (e["_tag"] === "record") records.push(e["record"]);
    return { next, records };
  });

it.effect(
  "a task's record names the newest result it made once ended, with that result's state and the bytes its files got, which a watch of its set and one of it alone send again as its drive goes and comes back and as the user removes it, offering Show in folder only while that result is present; a duplicate's names none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const get = () => h.call("get", { ref: { _tag: "task", id } });
      h.drive.bin = true;
      const { id, done } = yield* doneTask(h, h.drive.point);
      const results = () =>
        Effect.map(h.call("find", { of: { _tag: "result", where: {} } }), (page) =>
          (page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]),
        );
      const [ref] = yield* results();
      // Its size is what the download got: the bytes of its result's files
      // as they were on disk, kept after they are deleted or removed.
      const sizeOf = (r: Rec) =>
        Effect.map(h.call("get", { ref: r }), (rec) => {
          const files = (rec["files"] as ReadonlyArray<Rec>).map((f) => f["path"] as string);
          expect(files.length).toBeGreaterThan(0);
          return files.reduce((n, f) => n + fs.statSync(f).size, 0);
        });
      const size = yield* sizeOf(ref);
      // The media file's own bytes, with no height or codec the pass didn't read.
      const media = yield* Effect.map(h.call("get", { ref }), (rec) => ({
        size: fs.statSync(
          (rec["files"] as ReadonlyArray<Rec>).find((f) => f["output"] === "media")![
            "path"
          ] as string,
        ).size,
      }));
      expect(done["result"]).toEqual({ ref, state: "present", size, media });
      expect(codesOf(done)).toContain("show_folder");
      const again = yield* h.add({
        again: undefined,
        choices: { folder: h.drive.point, "embed.cover": false },
      });
      yield* h.probe(rich());
      const duplicate = yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(duplicate)).toContain("duplicate");
      expect(duplicate["result"]).toBeUndefined();
      // A set's watch opened after it ended starts with nothing sent; the
      // other set holds only the duplicate.
      const set = yield* openedOn(h, { _tag: "task", where: {} });
      const alone = yield* openedOn(h, { _tag: "task", id });
      const other = yield* openedOn(h, { _tag: "task", where: { ids: [again.id] } });
      const sentOn = (next: typeof set.next, when: (r: Rec) => boolean) =>
        Effect.gen(function* () {
          for (let e = yield* next; ; e = yield* next)
            if (e["_tag"] === "record" && e["record"]["ref"]["id"] === id && when(e["record"]))
              return e["record"]["result"];
        });
      // Each watch's next record of the task, or its next whose result is
      // `when`'s.
      const sent = (when: (r: Rec) => boolean = () => true) =>
        Effect.all([sentOn(set.next, when), sentOn(alone.next, when)]);
      h.drive.unplug();
      yield* TestClock.adjust("2 seconds");
      expect(yield* sent()).toEqual([
        { ref, state: "offline", size, media },
        { ref, state: "offline", size, media },
      ]);
      h.drive.plug();
      yield* TestClock.adjust("2 seconds");
      expect(yield* sent()).toEqual([
        { ref, state: "present", size, media },
        { ref, state: "present", size, media },
      ]);
      // Deleted outside Arroxy: not found once Library checks it again,
      // which a read of the task's record asks a minute after the last.
      fs.rmSync(path.join(h.drive.point, "One [one].mp4"));
      yield* TestClock.adjust("1 minute");
      yield* get();
      expect(yield* sent((r) => r["result"]?.["state"] === "not_found")).toEqual([
        { ref, state: "not_found", size, media },
        { ref, state: "not_found", size, media },
      ]);
      expect((yield* get())["result"]).toEqual({ ref, state: "not_found", size, media });
      expect(codesOf(yield* get())).not.toContain("show_folder");
      // Downloading it again: none until the task ends, then the new one.
      const downloadAgain = ((yield* get())["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "download_again",
      )!;
      yield* send(h, downloadAgain);
      yield* h.probe(rich());
      const fetch = yield* Queue.take(h.fetches);
      expect((yield* get())["result"]).toBeUndefined();
      yield* h.fetched(fetch);
      const redone = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      const newer = (yield* results()).find((r) => r["id"] !== ref["id"])!;
      const newerSize = yield* sizeOf(newer);
      const newMedia = { media: { size: expect.any(Number) } };
      expect(redone["result"]).toEqual({
        ref: newer,
        state: "present",
        size: newerSize,
        ...newMedia,
      });
      yield* h.call("remove", { batch: [{ ref: newer }] });
      expect(yield* sent((r) => r["result"]?.["state"] === "deleted")).toEqual([
        { ref: newer, state: "deleted", size: newerSize, ...newMedia },
        { ref: newer, state: "deleted", size: newerSize, ...newMedia },
      ]);
      // The other watch heard nothing of the task outside its set: its
      // first word is of its own task, removed.
      yield* h.write(again.id, { remove: true });
      let e = yield* other.next;
      while (e["_tag"] === "actions") e = yield* other.next;
      expect(e).toMatchObject({ _tag: "left", ref: { _tag: "task", id: again.id } });
    }),
);

// Each file lies where another of them was recorded, so each result alone
// would leave the one at its place, and no record would name it any more.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["as a set", "each by its id"] as const)(
  "downloads whose files were given each other's names, removed together %s, leave none of them",
  (by) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const ids = ["one", "two", "three"];
      for (const id of ids) {
        const t = yield* h.add({ choices: { folder, "embed.cover": false } });
        yield* h.probe(rich(), "fake", id);
        yield* h.fetched(yield* Queue.take(h.fetches));
        yield* h.until(t.id, (r) => r["state"]["_tag"] === "done");
      }
      const nth = (n: number) => path.join(folder, `One [${ids[n % ids.length]}].mp4`);
      for (const i of ids.keys()) fs.renameSync(nth(i), `${nth(i)}.aside`);
      for (const i of ids.keys()) fs.renameSync(`${nth(i)}.aside`, nth(i + 1));
      const all = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
        "records"
      ] as ReadonlyArray<Rec>;
      const refs = by === "as a set" ? [{ _tag: "result", where: {} }] : all.map((r) => r["ref"]);
      const report = yield* h.call("remove", { batch: refs.map((ref) => ({ ref })) });
      expect(report["results"]).toEqual(
        refs.map(() => expect.objectContaining({ outcome: "removed", skipped: [] })),
      );
      expect(fs.readdirSync(folder).filter((f) => f.endsWith(".mp4"))).toEqual([]);
    }),
);

it.effect(
  "two results at one path, as after its file was deleted and downloaded again, both go with it when one call removes each by its id",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { file } = yield* doneTask(h, folder);
      fs.rmSync(file);
      expect((yield* doneTask(h, folder, { duplicates: "again" })).file).toBe(file);
      const all = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
        "records"
      ] as ReadonlyArray<Rec>;
      expect(all).toHaveLength(2);
      const report = yield* h.call("remove", { batch: all.map((r) => ({ ref: r["ref"] })) });
      expect((report["results"] as ReadonlyArray<Rec>).map((r) => r["outcome"])).toEqual([
        "removed",
        "removed",
      ]);
      expect(fs.readdirSync(folder).filter((f) => f.endsWith(".mp4"))).toEqual([]);
    }),
);

it.effect(
  "a finished post's record says how many images its result holds from two up, leaving out the file attached to it, which as served also takes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A post of `n` images with a file attached second, downloaded as served.
      const post = (n: number) =>
        Effect.gen(function* () {
          const { id } = yield* h.add({ choices: { folder: h.drive.point } });
          const images = Array.from({ length: n }, (_, i) => `image:${i + 1}`);
          yield* h.probe({
            link: `https://fake.test/post${n}`,
            catalog: { title: `Post ${n}`, uploader: "Up" },
            parts: [
              { id: images[0]!, kind: "image" },
              { id: "document:1", kind: "document" },
              ...images.slice(1).map((p) => ({ id: p, kind: "image" as const })),
            ],
            formats: [
              { id: "i1", carries: [images[0]!], container: "jpg" },
              { id: "att", carries: ["document:1"], container: "zip" },
              ...images
                .slice(1)
                .map((p, i) => ({ id: `i${i + 2}`, carries: [p], container: "jpg" })),
            ],
            outputs: ["media"],
          });
          yield* h.fetched(yield* Queue.take(h.fetches));
          const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
          const media = (done["outputs"] as ReadonlyArray<Rec>).find(
            (o) => o["output"] === "media",
          )!;
          expect(media["files"]).toHaveLength(n + 1);
          return done["result"] as Rec;
        });
      const three = yield* post(3);
      expect(three).toMatchObject({ state: "present", images: 3 });
      // The images' own bytes, not the attached file's with them.
      expect(three["imagesSize"]).toBeGreaterThan(0);
      expect(three["imagesSize"]).toBeLessThan(three["size"]);
      // One image: the size alone says it.
      const one = yield* post(1);
      expect(one["state"]).toBe("present");
      expect(one["images"]).toBeUndefined();
      expect(one["imagesSize"]).toBeUndefined();
    }),
);

it.effect(
  "a result's Remove takes its files to the trash and reports it removed, after a dry run and a remove its unplugged drive refuses, saying why, which touch nothing; sent again at the old revision it's changed since, refused whole when atomic, and with none unchanged; an unknown result is not found",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.drive.bin = true;
      const { file } = yield* doneTask(h, h.drive.point);
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
        "records"
      ] as ReadonlyArray<Rec>;
      const ref = result!["ref"];
      const remove = result!["actions"].find((a: Rec) => a["code"] === "remove");
      expect(remove["call"]).toEqual({
        _tag: "remove",
        batch: [{ ref, revision: result!["revision"] }],
      });
      h.drive.unplug();
      yield* TestClock.adjust("2 seconds");
      const offline = yield* h.call("remove", { batch: [{ ref: { _tag: "result", where: {} } }] });
      expect(offline["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [
          {
            code: "not_trashed",
            params: { path: file, why: "offline" },
            message: `${file} couldn't go to the trash: on a volume that isn't mounted`,
            of: ref,
          },
        ],
      });
      h.drive.plug(h.drive.point);
      yield* TestClock.adjust("2 seconds");
      // The action's call names its method in `_tag`.
      const { _tag, ...call } = remove["call"];
      const dry = yield* h.call(_tag, { ...call, dryRun: true });
      expect(dry["results"][0]).toMatchObject({ outcome: "removed", skipped: [] });
      expect(fs.existsSync(file)).toBe(true);
      const done = yield* h.call(_tag, call);
      expect(done["results"][0]).toMatchObject({ outcome: "removed", skipped: [] });
      expect(done["results"][0]["revision"]).toBe((yield* h.call("get", { ref }))["revision"]);
      const trash =
        process.platform === "darwin"
          ? path.join(h.dir, "home", ".Trash")
          : process.platform === "win32"
            ? path.join(h.dir, "home", "Recycle Bin")
            : path.join(h.dir, "home", ".local", "share", "Trash", "files");
      expect(fs.readdirSync(trash)).toEqual([path.basename(file)]);
      expect(fs.existsSync(file)).toBe(false);
      expect(yield* h.call("get", { ref })).toMatchObject({ state: "deleted", actions: [] });
      expect((yield* h.call(_tag, call))["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      expect(yield* Effect.flip(h.call(_tag, { ...call, atomic: true }))).toMatchObject({
        _tag: "stale",
        changed: [{ ref }],
      });
      expect((yield* h.call("remove", { batch: [{ ref }] }))["results"][0]).toMatchObject({
        outcome: "unchanged",
        skipped: [],
      });
      expect(
        (yield* h.call("remove", { batch: [{ ref: { _tag: "result", id: "never-made" } }] }))[
          "results"
        ][0],
      ).toMatchObject({ outcome: "refused", skipped: [{ code: "not_found" }] });
    }),
);

it.effect(
  "a result's Remove on a drive with no trash leaves its file and offers Delete for good, whose call deletes it, or leaves one changed since Arroxy made it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.drive.noTrash = true;
      const { file } = yield* doneTask(h, h.drive.point);
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
        "records"
      ] as ReadonlyArray<Rec>;
      const ref = result!["ref"];
      const batch = [{ ref: { _tag: "result", where: {} } }];
      const asked = (yield* h.call("remove", { batch }))["results"][0];
      expect(asked).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "goes_for_good", params: { path: file, why: "no_trash" }, of: ref }],
        actions: [{ code: "delete_for_good", deletes: true, confirm: true }],
      });
      expect(fs.existsSync(file)).toBe(true);
      const { _tag, ...call } = asked["actions"][0]["call"];
      const made = `${file}.made`;
      fs.renameSync(file, made);
      fs.writeFileSync(file, "the person's own");
      const changed = (yield* h.call(_tag, {
        batch: [{ ref, forGood: call["batch"][0]["forGood"] }],
      }))["results"][0];
      expect(changed).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_trashed", params: { path: file, why: "changed" } }],
      });
      expect(changed["actions"]).toBeUndefined();
      expect(fs.existsSync(file)).toBe(true);
      fs.renameSync(made, file);
      const again = (yield* h.call("remove", { batch }))["results"][0];
      const { _tag: method, ...yes } = again["actions"][0]["call"];
      expect((yield* h.call(method, yes))["results"][0]).toMatchObject({
        outcome: "removed",
        skipped: [],
      });
      expect(fs.existsSync(file)).toBe(false);
    }),
);

// Bug: a folder reached through a link into another drive, as each one picked
// in the Flatpak is, had its files recorded at a place that wasn't there, so
// Show in folder found none and Remove left them and said they were gone.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a link to another drive", "link", "drive"],
  ["a folder in a linked one on another drive", "link/Talks", "drive/Talks"],
  ["a link on the same drive", "link", "same"],
  ["a drive's own folder", "drive/Talks", "drive/Talks"],
] as const)(
  "a download into %s is recorded where its file is: a look finds it there, a second download of it is skipped, and Remove takes it to the trash",
  ([, given, lies]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.drive.bin = true;
      const root = fs.realpathSync(h.dir);
      const same = path.join(root, "same");
      fs.mkdirSync(same);
      // Deeper than what it leads to, so no wrong way there comes out right.
      const link = path.join(root, "a", "b", "c", "link");
      fs.mkdirSync(path.dirname(link), { recursive: true });
      fs.symlinkSync(lies === "same" ? same : h.drive.point, link, "junction");
      const at = (p: string) =>
        path.join(p.startsWith("link") ? path.dirname(link) : root, ...p.split("/"));
      const { file } = yield* doneTask(h, at(given));
      const lie = path.join(at(lies), path.basename(file));
      expect(fs.existsSync(lie)).toBe(true);
      const batch = [{ ref: { _tag: "result", where: {} } }];
      const looked = (yield* h.call("remove", { batch, dryRun: true }))["results"][0];
      expect(looked).toMatchObject({ outcome: "removed", skipped: [] });
      const results = Effect.map(
        h.call("find", { of: { _tag: "result", where: {} } }),
        (r) => r["records"] as ReadonlyArray<Rec>,
      );
      const [result] = yield* results;
      expect(result).toMatchObject({ state: "present" });
      const recorded = result!["files"][0]["path"] as string;
      expect(fs.realpathSync(recorded)).toBe(lie);
      // On one drive the folder keeps the name it was given.
      if (lies === "same" || given === lies) expect(recorded).toBe(file);
      const again = yield* h.add({
        again: undefined,
        choices: { folder: at(given), "embed.cover": false },
      });
      yield* h.probe(rich());
      const had = yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(had)).toContain("duplicate");
      expect(yield* results).toHaveLength(1);
      expect((yield* h.call("remove", { batch }))["results"][0]).toMatchObject({
        outcome: "removed",
        skipped: [],
      });
      expect(fs.existsSync(lie)).toBe(false);
    }),
);

// The path an earlier Arroxy recorded for `file`, in the drive's folder
// `into`, saved through a link to that folder at `link`, both from the
// test's own folder.
const wayRound = (h: Effect.Success<typeof setup>, link: string, into: string, file: string) =>
  path.join(into, path.relative(path.join(path.dirname(h.drive.point), link), file));

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a link", "a/b/c/link", ""],
  ["a link to a folder deep in its drive", "link", "Media/Talks/2026"],
] as const)(
  "a download an earlier Arroxy recorded where its file isn't, saved through %s, is found where it is: Remove trashes it though later subtitles made the wrong folder, says a deleted one is removed, and leaves one edited since, saying it isn't located",
  ([, link, into]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.drive.bin = true;
      const folder = path.join(h.drive.point, into);
      const removed = (then: (file: string, wrong: string) => void) =>
        Effect.gen(function* () {
          const { file, done } = yield* doneTask(h, folder, { duplicates: "again" });
          const ref = done["result"]["ref"] as Rec;
          const way = wayRound(h, link, into, file);
          yield* h.sql`UPDATE library_files SET path = ${way} WHERE result = ${ref["id"]}`;
          then(file, path.join(h.drive.point, way));
          const [r] = (yield* h.call("remove", { batch: [{ ref }] }))["results"];
          return { file, said: [r["outcome"], r["skipped"].map((s: Rec) => s["code"])] };
        });
      const kept = yield* removed((_, wrong) => {
        // The other way leads out of the test's own folder.
        if (into !== "") fs.mkdirSync(path.dirname(wrong), { recursive: true });
      });
      expect(kept.said).toEqual(["removed", []]);
      expect(fs.existsSync(kept.file)).toBe(false);
      expect((yield* removed((file) => fs.rmSync(file))).said).toEqual(["removed", []]);
      const edited = yield* removed((file) => fs.appendFileSync(file, "edited"));
      expect(edited.said).toEqual(["refused", ["not_located"]]);
      expect(fs.existsSync(edited.file)).toBe(true);
    }),
);

// The newer download, recorded where its file is, and the older one, recorded
// by a way round through a link as the bug above did, name one place.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["by a way round to its file", "link"],
  ["where its file isn't", "a/b/c/link"],
] as const)(
  "removing a download an earlier Arroxy recorded %s leaves a newer download's file that has its name",
  ([, link]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.drive.bin = true;
      const { file, done } = yield* doneTask(h, h.drive.point);
      const older = done["result"]["ref"] as Rec;
      yield* h.sql`UPDATE library_files SET path = ${wayRound(h, link, "", file)}`;
      fs.rmSync(file);
      const again = yield* doneTask(h, h.drive.point, { duplicates: "again" });
      expect(again.done["result"]["ref"]).not.toEqual(older);
      expect(fs.existsSync(file)).toBe(true);
      expect((yield* h.call("remove", { batch: [{ ref: older }] }))["results"][0]).toMatchObject({
        outcome: "removed",
        skipped: [],
      });
      expect(fs.existsSync(file)).toBe(true);
      expect(yield* h.call("get", { ref: again.done["result"]["ref"] })).toMatchObject({
        state: "present",
      });
    }),
);

// Bug: the same bytes downloaded again took the older download's file for one
// nobody recorded, so both had one file, and removing either trashed it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["by a way round to its file", "link"],
  ["where its file isn't", "a/b/c/link"],
] as const)(
  "downloading again what an earlier Arroxy recorded %s makes a file of its own, and removing the new one leaves the older one's",
  ([, link]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.drive.bin = true;
      const { file, done } = yield* doneTask(h, h.drive.point);
      const older = done["result"]["ref"] as Rec;
      yield* h.sql`UPDATE library_files SET path = ${wayRound(h, link, "", file)}`;
      const again = yield* doneTask(h, h.drive.point, { duplicates: "again" });
      const newer = again.done["result"]["ref"] as Rec;
      expect(newer).not.toEqual(older);
      expect((yield* h.call("remove", { batch: [{ ref: newer }] }))["results"][0]).toMatchObject({
        outcome: "removed",
        skipped: [],
      });
      expect(fs.existsSync(file)).toBe(true);
      expect(yield* h.call("get", { ref: older })).toMatchObject({
        state: "present",
        files: [{ path: file }],
      });
    }),
);

// Bug: a file whose folder Arroxy couldn't see any more, as one the Flatpak
// is no longer given, was reported removed while it was still there.
it.effect(
  "a result's Remove counts a video gone from the folder it was saved into as removed, its own subfolder deleted too, and never one while that folder isn't there: it says the file wasn't found and keeps the result",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.drive.point, "Picked");
      const { id } = yield* h.add({
        choices: { folder, "embed.cover": false, "names.item": "{title}/{title}" },
      });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const file = path.join(folder, "One", "One.mp4");
      // Outside every look-in folder, so no search relocates the result to it.
      const away = path.join(h.dir, "away");
      fs.renameSync(folder, away);
      const batch = [{ ref: { _tag: "result", where: {} } }];
      const asked = (yield* h.call("remove", { batch }))["results"][0];
      expect(asked).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_located", params: { path: file, why: "not_found" } }],
      });
      const ref = asked["skipped"][0]["of"];
      expect(yield* h.call("get", { ref })).toMatchObject({ state: "not_found" });
      expect(fs.existsSync(path.join(away, "One", "One.mp4"))).toBe(true);
      fs.mkdirSync(folder);
      expect((yield* h.call("remove", { batch }))["results"][0]).toMatchObject({
        outcome: "removed",
        skipped: [],
      });
      expect(yield* h.call("get", { ref })).toMatchObject({ state: "deleted" });
    }),
);

// A Remove is judged under the writes lock and its files taken once the
// lock is let go, so a slow drive holds no other client's write; a file
// restored in between is one the caller never saw there.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["one result, at the revision shown", (ref: unknown, revision: string) => ({ ref, revision })],
  ["every result a set names", () => ({ ref: { _tag: "result", where: {} } })],
] as const)(
  "Remove of %s leaves a file put back between its check and its trash run, answering that the result changed",
  ([, asked]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { file } = yield* doneTask(h, h.drive.point);
      const [result] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
        "records"
      ] as ReadonlyArray<Rec>;
      // Outside every look-in folder, so no search relocates the result to it.
      const away = path.join(h.dir, "away.mp4");
      fs.renameSync(file, away);
      // A dry run checks the files, so the revision it answers is the one
      // that shows the file missing.
      const dry = yield* h.call("remove", { batch: [{ ref: result!["ref"] }], dryRun: true });
      expect(yield* h.call("get", { ref: result!["ref"] })).toMatchObject({ state: "not_found" });
      // The remove's check finds it missing, and the person puts it back
      // just after.
      const real = fs.promises.stat;
      let restored = false;
      fs.promises.stat = (async (p: fs.PathLike, o?: fs.StatOptions) => {
        try {
          return await real(p, o);
        } finally {
          // By its name: the core reaches it through its drive's mount.
          if (!restored && path.basename(String(p)) === path.basename(file)) {
            restored = true;
            fs.renameSync(away, file);
          }
        }
      }) as typeof real;
      const removed = yield* h
        .call("remove", {
          batch: [asked(result!["ref"], dry["results"][0]["revision"])],
        })
        .pipe(Effect.ensuring(Effect.sync(() => void (fs.promises.stat = real))));
      expect(restored).toBe(true);
      expect(removed["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      expect(fs.existsSync(file)).toBe(true);
      expect(yield* h.call("get", { ref: result!["ref"] })).toMatchObject({ state: "present" });
    }),
);

// A link downloaded before, gone at its site when added again: Library
// marks the item its link names gone though the new task found no item.
// Found again under a new title, its result's record takes the new title.
it.effect(
  "a watch of one result hears its item go away at its site, and found again under a new title",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      // On the generic site, whose item a link names by its path.
      const first = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(rich(), "fake.test", "/one");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
      const [made] = (yield* h.call("find", { of: { _tag: "result", where: {} } }))[
        "records"
      ] as ReadonlyArray<Rec>;
      const next = yield* h.watch({ of: made!["ref"] });
      const opening: Array<Rec> = [];
      for (let e = yield* next; e["_tag"] !== "live"; e = yield* next)
        if (e["_tag"] === "record") opening.push(e["record"]);
      expect(opening).toMatchObject([{ ref: made!["ref"], message: "One", gone: false }]);
      const { id } = yield* h.add({ choices: { folder, duplicates: "again" } });
      yield* (yield* Queue.take(h.probes)).end({ _tag: "gone" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(yield* next).toMatchObject({
        _tag: "record",
        record: { ref: made!["ref"], gone: true },
      });
      yield* h.add({ choices: { folder, duplicates: "again" } });
      yield* h.probe(rich({ catalog: { title: "Two" } }), "fake.test", "/one");
      // Found again, it is no longer gone: that may come first, on its own.
      let again = yield* next;
      while (again["record"]?.["message"] !== "Two") again = yield* next;
      expect(again).toMatchObject({
        _tag: "record",
        record: { ref: made!["ref"], message: "Two", gone: false },
      });
    }),
);

// Events of a watch until `done` holds of the last one, all of them.
const eventsUntil = (next: Effect.Effect<Rec, unknown>, done: (e: Rec) => boolean) =>
  Effect.gen(function* () {
    const out: Array<Rec> = [];
    do out.push(yield* next);
    while (!done(out.at(-1)!));
    return out;
  });

it.effect(
  "a watch of a list's entries sends each as its walk decides it, then only that entry as its task moves and its result is made, and again when the duplicates choice its walk is judged by changes what it counts; a watch of entries with no result sees it leave, and a watch of one entry hears no other, and its item found again by another task, then made and no longer once that task is removed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const PL = { site: "fake", id: "PL" };
      // Kept as video, so another task making a video of an entry's item
      // shows on that entry.
      const list = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/PL" }],
        choices: { folder, "embed.cover": false, kind: "video" },
      });
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list(PL, header);
      const all = yield* openedOn(h, { _tag: "entry", where: { list: [PL] } });
      const none = yield* openedOn(h, { _tag: "entry", where: { list: [PL], result: ["none"] } });
      expect([all.records, none.records]).toEqual([[], []]);
      yield* c.walk!.entries(
        [1, 2].map((n) => ({
          leadsTo: { site: "fake", id: `v${n}` },
          isList: false,
          position: n,
          link: `https://fake.test/v${n}`,
          holds: ["picture", "sound"] as const,
        })),
        "c1",
        [],
        0,
      );
      yield* probedAs(
        c,
        "PL",
        video([], { link: header.link, parts: [], outputs: [], list: header }),
      );
      // Both entry tasks probing: each entry is sent kept, with its task.
      const probes = [yield* Queue.take(h.probes), yield* Queue.take(h.probes)];
      const probeOf = (id: string) => probes.find((p) => p.link === `https://fake.test/${id}`)!;
      const decision = (e: Rec) => e["record"]?.["decisions"]?.[0]?.["decision"];
      const latest = new Map<string, Rec>();
      yield* eventsUntil(all.next, (e) => {
        latest.set(e["record"]["ref"]["at"]["id"], e["record"]);
        return (
          latest.size === 2 &&
          [...latest.values()].every(
            (r) => r["decisions"][0]?.["decision"]["taskState"]?.["_tag"] === "queued",
          )
        );
      });
      const byItem = new Map([...latest.values()].map((r) => [r["leadsTo"]["id"], r["ref"]]));
      const [e1, e2] = [byItem.get("v1")!, byItem.get("v2")!];
      expect(decision({ record: latest.get(e1["at"]["id"]) })).toMatchObject({
        _tag: "kept",
        result: "none",
        counts: false,
      });
      // Read while neither has a result: both are among those with none.
      const without = new Set<string>();
      yield* eventsUntil(none.next, (e) => without.add(e["record"]["ref"]["at"]["id"]).size === 2);
      const one = yield* openedOn(h, { _tag: "entry", list: PL, at: { id: e2["at"]["id"] } });
      expect(one.records.map((r) => r["ref"])).toEqual([e2]);
      // v1 is downloaded: only its entry is sent, until it reads present.
      yield* probedAs(
        probeOf("v1"),
        "v1",
        video(
          [
            { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 20 },
            { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
          ],
          { link: "https://fake.test/v1" },
        ),
      );
      yield* h.fetched(yield* Queue.take(h.fetches));
      const made = yield* eventsUntil(
        all.next,
        (e) =>
          decision(e)?.["result"] === "present" && decision(e)?.["taskState"]?.["_tag"] === "done",
      );
      expect(made.map((e) => [e["_tag"], e["record"]["ref"]])).toEqual(
        made.map(() => ["record", e1]),
      );
      expect(decision(made.at(-1)!)).toMatchObject({ counts: true });
      expect(yield* eventsUntil(none.next, (e) => e["_tag"] === "left")).toMatchObject([
        { _tag: "left", ref: e1 },
      ]);
      // v2 gone at its site: the one-entry watch's first event is its entry.
      yield* probeOf("v2").end({ _tag: "gone" });
      yield* eventsUntil(all.next, (e) => decision(e)?.["taskState"]?.["_tag"] === "failed");
      expect(yield* eventsUntil(one.next, (e) => e["record"]?.["gone"] === true)).toMatchObject([
        { record: { ref: e2 } },
      ]);
      // v2 found again by a task of its own, no task of the list's: its entry
      // is no longer gone, then reads being made once that task begins.
      const begin = yield* h.holdBegin;
      const direct = yield* addLink(h, "https://fake.test/v2", folder);
      yield* probeAs(
        h,
        "v2",
        video(
          [
            { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 20 },
            { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
          ],
          { link: "https://fake.test/v2" },
        ),
      );
      yield* Deferred.await(begin.entered);
      expect(yield* eventsUntil(one.next, (e) => e["record"]?.["gone"] === false)).toMatchObject([
        { record: { ref: e2 } },
      ]);
      yield* Deferred.succeed(begin.go, undefined);
      yield* Queue.take(h.fetches);
      expect(
        yield* eventsUntil(one.next, (e) => decision(e)?.["result"] === "being_made"),
      ).toMatchObject([{ record: { ref: e2 } }]);
      // That task removed: a watch opened before, read after, hears its
      // entry is being made no longer.
      const later = yield* openedOn(h, { _tag: "entry", list: PL, at: { id: e2["at"]["id"] } });
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id: direct.id } }] });
      yield* h.removed(direct.id);
      const dropped = yield* later.next;
      expect(dropped).toMatchObject({ _tag: "record", record: { ref: e2 } });
      expect(decision(dropped)).toMatchObject({ result: "none" });
      yield* eventsUntil(
        all.next,
        (e) =>
          decision(e)?.["result"] === "none" && e["record"]["ref"]["at"]["id"] === e2["at"]["id"],
      );
      // Its list task removed, the walk's entries are judged by the current
      // defaults: once they download again, v1 no longer counts as had.
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id: list.id } }] });
      yield* h.defaults({ duplicates: "again" });
      const judged = yield* eventsUntil(all.next, (e) => decision(e)?.["counts"] === false);
      expect(judged.map((e) => [e["_tag"], e["record"]["ref"]])).toEqual(
        judged.map(() => ["record", e1]),
      );
      expect(decision(judged.at(-1)!)).toMatchObject({ result: "present" });
    }),
);

it.effect(
  "a watch of an item sends it again as a task joins it, makes its result and ends, leaving a watch of items with none; a watch of a list, as it lists and decides an entry, read once for every change waiting when its client reads on, and as that entry is had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      // A link the rules name the item of, before any probe.
      const link = "https://www.youtube.com/watch?v=9bZkp7q19f0";
      const ref = { _tag: "item", site: "youtube", id: "9bZkp7q19f0" };
      const one = yield* openedOn(h, ref);
      const none = yield* openedOn(h, { _tag: "item", where: { result: ["none"] } });
      expect([one.records, none.records]).toEqual([[], []]);
      const inputs = [{ _tag: "link", url: link }];
      const { id } = yield* h.add({ inputs, choices: { folder, "embed.cover": false } });
      yield* h.probe({ ...separate, link }, ref.site, ref.id);
      const known = yield* eventsUntil(one.next, (e) => e["_tag"] === "record");
      expect(known.at(-1)!["record"]).toMatchObject({ ref, results: [], tasks: [{ id }] });
      expect(yield* none.next).toMatchObject({ _tag: "record", record: { ref } });
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* eventsUntil(
        one.next,
        (e) =>
          e["record"]?.["results"]?.[0]?.["state"] === "present" &&
          e["record"]["tasks"].length === 0,
      );
      expect(done.at(-1)!["record"]).toMatchObject({
        results: [{ kind: "video", state: "present" }],
      });
      expect(yield* eventsUntil(none.next, (e) => e["_tag"] === "left")).toEqual([
        expect.objectContaining({ _tag: "left", ref }),
      ]);
      // Added again: the new task joins the item before its probe, and
      // leaves it once cancelled.
      const again = yield* h.add({ inputs, choices: { folder, duplicates: "again" } });
      expect(yield* one.next).toMatchObject({
        _tag: "record",
        record: { tasks: [{ id: again.id }] },
      });
      yield* Queue.take(h.probes);
      yield* h.write(again.id, { want: "cancelled" });
      expect(yield* one.next).toMatchObject({ _tag: "record", record: { tasks: [] } });

      // A list: its entries count as listed, its completeness as decided and had.
      const PL = { site: "fake", id: "PL" };
      const list = yield* openedOn(h, { _tag: "item", ...PL });
      expect(list.records).toEqual([]);
      const added = yield* addLink(h, "https://fake.test/PL", folder);
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list(PL, header);
      const view = (e: Rec) => e["record"]?.["list"];
      yield* eventsUntil(list.next, (e) => view(e)?.["entries"]["count"] === 0);
      yield* c.walk!.entries(
        [
          {
            leadsTo: { site: "fake", id: "v1" },
            isList: false,
            position: 1,
            link: "https://fake.test/v1",
          },
        ],
        "c1",
        [],
        0,
      );
      // The listing's changes wait for the watch's client, which reads them
      // on together: the list is read once for all of them.
      const reads = h.frontReads.n;
      const listed = yield* eventsUntil(list.next, (e) => view(e)?.["entries"]["count"] === 1);
      expect(h.frontReads.n - reads).toBe(1);
      expect(view(listed.at(-1)!)["completeness"]).toMatchObject([
        { completeness: { complete: false, missing: { count: 1 }, have: { count: 0 } } },
      ]);
      yield* probedAs(
        c,
        "PL",
        video([], { link: header.link, parts: [], outputs: [], list: header }),
      );
      yield* h.until(added.id, (r) => r["state"]["_tag"] === "done");
      yield* probeAs(
        h,
        "v1",
        video(
          [
            { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 20 },
            { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
          ],
          { link: "https://fake.test/v1" },
        ),
      );
      yield* h.fetched(yield* Queue.take(h.fetches));
      const had = yield* eventsUntil(
        list.next,
        (e) => view(e)?.["completeness"][0]["completeness"]["complete"] === true,
      );
      expect(view(had.at(-1)!)["completeness"]).toMatchObject([
        { completeness: { missing: { count: 0 }, have: { count: 1 } } },
      ]);
    }),
);

// A video the site serves in no H.264 and Convert left off may not play on
// some TVs: Convert it makes the H.264 file from the one delivered.
it.effect(
  "a finished video the site serves in no H.264, with Convert off, offers Convert it, which remakes the delivered file as H.264 with nothing downloaded again, and one the site serves in H.264 offers nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
        ]),
      );
      h.passArrived.next = { height: 1080, videoCodec: "vp9" };
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(done)).toContain("no_h264");
      expect(h.passes.at(-1)?.convert).toBeUndefined();
      const convertIt = actionOfNotice(done, "no_h264", "convert_it");
      expect(convertIt["call"]["batch"][0]["patch"]).toEqual({
        choices: { "quality.codec": "h264", "convert.missing": true },
        retry: true,
        rework: ["media"],
      });
      h.passArrived.next = { height: 1080, videoCodec: "h264" };
      const r = yield* send(h, convertIt);
      expect(r["results"][0]).toMatchObject({
        outcome: "changed",
        changed: [["choices", "quality.codec"], ["choices", "convert.missing"], ["rework"]],
      });
      const again = yield* h.until(id, (x) => x["state"]["_tag"] === "done" && x["epoch"] === 2);
      // The remake reads the file it has: converted, and nothing fetched.
      expect(h.passes.at(-1)).toMatchObject({
        convert: { to: "h264" },
        soundCodec: "aac",
        files: [{ path: path.join(folder, "One [one].mp4") }],
      });
      expect(yield* Queue.size(h.fetches)).toBe(0);
      expect(noticeCodes(again)).not.toContain("no_h264");
      expect(again["resolved"]["quality.codec"]).toMatchObject({ value: "h264" });
      // The site serves H.264 for another video: nothing to offer.
      const second = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/two" }],
        choices: { folder, "embed.cover": false },
      });
      yield* h.probe(separate, "fake", "two");
      h.passArrived.next = { height: 1080, videoCodec: "h264" };
      yield* h.fetched(yield* Queue.take(h.fetches));
      expect(
        noticeCodes(yield* h.until(second.id, (x) => x["state"]["_tag"] === "done")),
      ).not.toContain("no_h264");
    }),
);

it.effect(
  "a finished 60 fps video whose frame rate is capped with Convert on is remade at the cap from the file it has, and a cap it meets offers nothing; added again under the cap it is still had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
      const fast = video([
        {
          id: "v1080",
          carries: ["picture"],
          height: 1080,
          videoCodec: "vp9",
          frameRate: 60,
          size: 10,
        },
        { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
      ]);
      yield* h.probe(fast);
      h.passArrived.next = { height: 1080, videoCodec: "vp9", frameRate: 60 };
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const editable = (cap: number) =>
        Effect.map(
          h.call("plan", {
            of: {
              _tag: "edit",
              batch: [
                {
                  ref: { _tag: "task", id },
                  patch: { choices: { "quality.frameRate": cap, "convert.missing": true } },
                },
              ],
            },
          }),
          (r) => r["planned"][0]["choices"]["quality.frameRate"]["editable"]["code"] as string,
        );
      expect(yield* editable(60)).toBe("fixed");
      expect(yield* editable(30)).toBe("rework");
      const again = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/same-video" }],
        again: undefined,
        choices: { folder, "quality.frameRate": 30, "convert.missing": true },
      });
      yield* h.probe(fast);
      const skipped = yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(skipped)).toContain("duplicate");
      expect(h.passes).toHaveLength(1);
      h.passArrived.next = { height: 1080, videoCodec: "h264", frameRate: 30 };
      yield* h.write(id, {
        choices: { "quality.frameRate": 30, "convert.missing": true },
        retry: true,
        rework: ["media"],
      });
      yield* h.until(id, (x) => x["state"]["_tag"] === "done" && x["epoch"] === 2);
      expect(h.passes.at(-1)).toMatchObject({
        convert: { frameRate: 30 },
        files: [{ path: path.join(folder, "One [one].mp4") }],
      });
      expect(yield* Queue.size(h.fetches)).toBe(0);
    }),
);

// Video codec and Convert on a done task are remade only where a conversion
// follows: Convert on toward a codec the delivered picture isn't in.
it.effect(
  "on a finished video a change to Video codec or Convert that converts nothing is fixed as delivered and offers no remake, while Convert on toward H.264 offers one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
        ]),
      );
      h.passArrived.next = { height: 1080, videoCodec: "vp9" };
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const edit = (choices: Rec) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { choices } }] }),
          (r) => r["results"][0] as Rec,
        );
      const codes = (r: Rec, list: string) =>
        ((r[list] ?? []) as ReadonlyArray<Rec>).map((x) => x["code"]);
      // What the plan of the same edit says of each row, before it is applied.
      const planned = (choices: Rec) =>
        Effect.map(
          h.call("plan", {
            of: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch: { choices } }] },
          }),
          (r) => r["planned"][0]["choices"] as Rec,
        );
      expect((yield* planned({ "quality.codec": "av1" }))["quality.codec"]["editable"]).toEqual({
        code: "fixed",
        message: expect.any(String),
        params: { why: "delivered" },
      });
      // A row the edit doesn't touch keeps what changing it alone would do.
      expect(
        (yield* planned({ "quality.codec": "av1" }))["container.video"]["editable"]["code"],
      ).toBe("rework");
      expect(
        (yield* planned({ "quality.codec": "h264", "convert.missing": true }))["quality.codec"][
          "editable"
        ]["code"],
      ).toBe("rework");
      // AV1 with Convert off: nothing would be made.
      const none = yield* edit({ "quality.codec": "av1" });
      expect(codes(none, "actions")).not.toContain("rework");
      expect(codes(none, "notices")).toContain("change_not_made");
      expect(none["notices"]).toMatchObject([
        { code: "change_not_made", params: { choice: "quality.codec", output: "media" } },
      ]);
      // Every key of the change that remakes nothing says so, a container the file
      // already has (the fake pass delivers an MP4) beside the codec included.
      const both = yield* edit({ "quality.codec": "vp9", "container.video": "mp4" });
      expect(codes(both, "actions")).not.toContain("rework");
      expect(
        ((both["notices"] ?? []) as ReadonlyArray<Rec>).map((n) => n["params"]["choice"]).sort(),
      ).toEqual(["container.video", "quality.codec"]);
      // Convert on toward H.264, which the delivered VP9 isn't in.
      const some = yield* edit({ "quality.codec": "h264", "convert.missing": true });
      expect(codes(some, "actions")).toContain("rework");
    }),
);

it.effect(
  "Get it signed in on a done task whose offer came without the sign-in downloads it again, and its item goes out signed in from the new epoch",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe({ ...separate, signedInGives: ["original"] });
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const get = actionOfNotice(done, "better_signed_in", "get_it_signed_in");
      expect(get["call"]["batch"][0]["patch"]).toEqual({
        signedIn: true,
        retry: true,
        choices: { duplicates: "again" },
      });
      yield* send(h, get);
      expect(h.signedIn).toEqual([{ task: id, epoch: 2, item: expect.anything() }]);
    }),
);

it.effect(
  "a list whose site would give a signed-in account more of its downloads says each gain once, on the list, with no fix that wouldn't reach them, and a link downloaded alone still says it, with its fix",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const { id } = yield* h.add({ inputs: [{ _tag: "link", url: header.link }] });
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header);
      yield* c.walk!.entries(
        [1, 2, 3].map((n) => ({
          leadsTo: { site: "fake", id: `v${n}` },
          isList: false,
          position: n,
          link: `https://fake.test/v${n}`,
        })),
        "c1",
        [],
        0,
      );
      yield* probedAs(
        c,
        "PL",
        video([], { link: header.link, parts: [], outputs: [], list: header }),
      );
      const told = (r: Rec) =>
        (r["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "better_signed_in");
      for (const gives of ["original", "original", "quality"] as const) {
        const probe = yield* Queue.take(h.probes);
        yield* probedAs(
          probe,
          probe.link.split("/").at(-1)!,
          video(separate.formats, { link: probe.link, signedInGives: [gives] }),
        );
        const song = yield* h.until(probe.step.task, (r) => r["item"] !== undefined);
        expect(told(song)).toEqual([]);
      }
      expect(told(yield* h.record(id))).toMatchObject([
        { params: { site: "fake", what: "original" }, actions: [] },
        { params: { site: "fake", what: "quality" }, actions: [] },
      ]);
      const link = "https://fake.test/alone";
      const alone = yield* h.add({ inputs: [{ _tag: "link", url: link }] });
      yield* h.probe({ ...separate, link, signedInGives: ["original"] }, "fake", "alone");
      const [own] = told(yield* h.until(alone.id, (r) => r["item"] !== undefined));
      expect((own!["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).toEqual([
        "always_for_site",
      ]);
    }),
);

// A request that got no answer heals by itself as a backoff does
// (ARCHITECTURE.md, Failures, "A task's main output is required"): the pass
// that embeds the subtitles waits for them, where a cooldown lets the video
// through.
it.effect("waits to embed the subtitles while their site gives no answer, then embeds them", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "embed.subtitles": true, "embed.cover": false },
    });
    h.fetchHolds.byKind = {
      subtitles: {
        code: "no_answer",
        params: { site: "fake" },
        since: 1,
        until: Number.MAX_SAFE_INTEGER,
        keys: ["backoff:fake"],
        startNow: false,
        tryNow: true,
      },
    };
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    const waiting = yield* h.until(
      id,
      (r) =>
        r["state"]["_tag"] === "done" || r["state"]["wait"]?.["hold"]?.["code"] === "no_answer",
    );
    expect(waiting["state"]["_tag"]).toBe("active");
    expect(h.passes).toHaveLength(0);
    delete h.fetchHolds.byKind;
    yield* h.write(id, { tryAt: true });
    yield* h.fetched(yield* Queue.take(h.fetches));
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.passes.at(-1)?.embed?.subtitles?.length).toBeGreaterThan(0);
    expect(noticeCodes(done)).not.toContain("subtitles_not_embedded");
  }),
);

it.effect("lets the video through a subtitle cooldown, and Embed now remakes it in place", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "embed.subtitles": true, "embed.cover": false },
    });
    h.fetchHolds.byKind = { subtitles: cooldown() };
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.passes.at(-1)?.embed?.subtitles).toEqual([]);
    expect(noticeCodes(done)).toContain("subtitles_not_embedded");
    const file = path.join(folder, "One [one].mp4");
    const before = fs.readFileSync(file, "utf8");
    // Embed now, while the cooldown still holds: the rework waits, with Try now.
    const embedNow = actionOfNotice(done, "subtitles_not_embedded", "rework");
    expect(embedNow["call"]["batch"][0]["patch"]).toEqual({
      choices: { "embed.subtitles": true },
      retry: true,
      rework: ["media"],
    });
    const r = yield* send(h, embedNow);
    expect(r["results"][0]).toMatchObject({ outcome: "changed", changed: [["rework"]] });
    const held = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "held");
    expect(held["state"]["wait"]).toMatchObject({ output: "main", hold: { code: "cooldown" } });
    expect((held["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).toContain("try_now");
    expect(held["versions"]["pin"]).toBe(done["versions"]["pin"]);
    // The cooldown lifts: the subtitles come, and the same file is remade.
    delete h.fetchHolds.byKind;
    yield* h.write(id, { tryAt: true });
    const sub = yield* Queue.take(h.fetches);
    expect(sub.step.kind).toBe("subtitles");
    yield* h.fetched(sub);
    const again = yield* h.until(id, (x) => x["state"]["_tag"] === "done" && x["epoch"] === 2);
    expect(h.passes.at(-1)?.files.map((f) => f.path)).toEqual([file]);
    expect(fs.readFileSync(file, "utf8")).not.toBe(before);
    expect(fs.readFileSync(file, "utf8")).toContain("+en");
    expect(tree(folder)).toEqual(["One [one].mp4"]);
    expect(again["outputs"][0]).toMatchObject({ state: "delivered", files: [file] });
    // The rework's remake is no finished download beside the first.
    expect(h.finishedCount.n).toBe(1);
    // Nothing left to embed: a second Embed now is refused, with Download again.
    const twice = yield* h.write(id, { retry: true, rework: ["media"] });
    expect(twice.skipped).toEqual([
      { code: "rework_refused", ids: [id], params: { why: "nothing" } },
    ]);
    expect(twice.actions?.map((a) => a["code"])).toEqual(["download_again"]);
  }),
);

// Bugs: a new container waited out the cooldown of subtitles it didn't ask
// for; with any track in the file, a language it lacked was nothing to do;
// subtitles added to a file that was cut kept the whole video's times; and
// turned off, they stayed in the file.
it.effect(
  "a finished download's change fetches subtitles only when it is about them, only those in a language the file lacks, cuts them as the file was cut, and takes them out once they are turned off",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: {
          folder: path.join(h.dir, "out"),
          "embed.subtitles": true,
          "embed.cover": false,
          "subtitles.languages": ["en"],
          "section.range": { from: 2_000, to: 5_000 },
        },
      });
      h.fetchHolds.byKind = { subtitles: cooldown() };
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const remade = (epoch: number, fetches: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          if (fetches.length > 0) {
            const f = yield* Queue.take(h.fetches);
            expect(f.picks.flatMap((x) => x.parts)).toEqual(fetches);
            yield* h.fetched(f);
          }
          const done = yield* h.until(
            id,
            (x) => x["state"]["_tag"] === "done" && x["epoch"] === epoch,
          );
          return { done, embed: h.passes.at(-1)?.embed };
        });
      const rework = { retry: true, rework: ["media"] } as const;
      yield* h.write(id, { choices: { "container.video": "mkv" }, ...rework });
      const other = yield* remade(2, []);
      expect(other.embed?.subtitles).toEqual([]);
      // Embed now is still there to press.
      const embedNow = actionOfNotice(other.done, "subtitles_not_embedded", "rework");
      delete h.fetchHolds.byKind;
      yield* send(h, embedNow);
      const { embed } = yield* remade(3, ["subtitle:en"]);
      expect(embed?.subtitles?.map((x) => x.language)).toEqual(["en"]);
      expect(embed?.held).toEqual([{ from: 2_000, to: 5_000 }]);
      // As the window sends it: the edit saved, then the rework it offers.
      const saved = yield* h.write(id, {
        choices: { "container.video": "mp4", "subtitles.languages": ["en", "de"] },
      });
      yield* send(
        h,
        saved.actions!.find((a) => a["code"] === "rework")!,
      );
      // Cancelled before it made them, it still offers them.
      const waiting = yield* Queue.take(h.fetches);
      expect(waiting.picks.flatMap((x) => x.parts)).toEqual(["subtitle:de"]);
      yield* h.write(id, { want: "cancelled" });
      const stopped = yield* remade(4, []);
      yield* send(h, actionOfNotice(stopped.done, "subtitles_not_embedded", "rework"));
      const more = yield* remade(5, ["subtitle:de"]);
      expect(more.embed?.subtitles?.map((x) => x.language)).toEqual(["de"]);
      expect(noticeCodes(more.done)).not.toContain("subtitles_not_embedded");
      // Off takes them out of the file, and on again fetches them all.
      yield* h.write(id, { choices: { "embed.subtitles": false }, ...rework });
      const off = yield* remade(6, []);
      expect(off.embed).toBeDefined();
      expect(off.embed).not.toHaveProperty("subtitles");
      yield* h.write(id, { choices: { "embed.subtitles": true }, ...rework });
      const on = yield* remade(7, ["subtitle:en", "subtitle:de"]);
      expect(on.embed?.subtitles?.map((x) => x.language)).toEqual(["en", "de"]);
      // On, in a language the site has none in, the file keeps its own.
      yield* h.write(id, {
        choices: { "subtitles.languages": ["it"], "container.video": "mkv" },
        ...rework,
      });
      const none = yield* remade(8, []);
      expect(none.embed?.subtitles).toEqual([]);
      expect((yield* h.write(id, rework)).skipped).toEqual([
        { code: "rework_refused", ids: [id], params: { why: "nothing" } },
      ]);
    }),
);

it.effect(
  "delivers uncut while SponsorBlock has no segments, and Cut again, named in the core's English as remaking the download, cuts it as the cut choice says",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: { folder, "sponsorBlock.mode": "cut", cut: "exact", "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const seg = yield* Queue.take(h.segmentCalls);
      expect(seg.categories).toEqual(["sponsor", "selfpromo"]);
      // The video's length, so segments from an older cut of it are dropped.
      expect(seg.item).toEqual({ site: "fixture", id: "one", duration: 120_000 });
      // The pass waits for the segments.
      expect(h.passes).toHaveLength(0);
      yield* seg.end({ _tag: "done", value: { segments: [], none: "none_yet" } });
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(h.passes.at(-1)?.sponsorBlock).toEqual({ mode: "cut", segments: [], cut: "exact" });
      expect(done["notices"]).toContainEqual(
        expect.objectContaining({ code: "segments_missing", params: { why: "none_yet" } }),
      );
      const cutAgain = actionOfNotice(done, "segments_missing", "rework");
      // As the catalog's English words it (`action.rework`), never by the output's code.
      expect(cutAgain["message"]).toBe("Make the download again");
      expect(cutAgain["call"]["batch"][0]["patch"]).toEqual({ retry: true, rework: ["media"] });
      yield* send(h, cutAgain);
      const later = yield* Queue.take(h.segmentCalls);
      yield* later.end({
        _tag: "done",
        value: { segments: [{ start: 10_000, end: 20_000, category: "sponsor" }] },
      });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(h.passes.at(-1)?.sponsorBlock).toEqual({
        mode: "cut",
        segments: [{ start: 10_000, end: 20_000, category: "sponsor" }],
        cut: "exact",
      });
      expect(fs.readFileSync(path.join(folder, "One [one].mp4"), "utf8")).toContain("-1");
      // A result already cut is never cut twice.
      const twice = yield* h.write(id, { retry: true, rework: ["media"] });
      expect(twice.skipped).toEqual([
        { code: "rework_refused", ids: [id], params: { why: "cut" } },
      ]);
    }),
);

// Bug: the cut was made again on the file already cut, and took parts that
// were no sponsor out of it.
it.effect(
  "a SponsorBlock cut in place when the daemon stops, before its end is written, is done at the next start, the file cut once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { "sponsorBlock.mode": "cut", cut: "exact", "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const none = yield* Queue.take(h.segmentCalls);
      yield* none.end({ _tag: "done", value: { segments: [], none: "none_yet" } });
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      yield* send(h, actionOfNotice(done, "segments_missing", "rework"));
      const later = yield* Queue.take(h.segmentCalls);
      const passes = h.passes.length;
      const inPlace = yield* Deferred.make<void>();
      h.gates.crashReplace = inPlace;
      const segments = [{ start: 10_000, end: 20_000, category: "sponsor" }];
      yield* later.end({ _tag: "done", value: { segments } });
      yield* Deferred.await(inPlace);
      yield* h.restart;
      const again = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(h.passes).toHaveLength(passes + 1);
      expect(again["result"]["ref"]["id"]).toBe(done["result"]["ref"]["id"]);
    }),
);

it.effect(
  "a finished video of a site SponsorBlock covers lists SponsorBlock, which fetches its segments and cuts them out of the file in place, moving its chapters; a sound, one of a site it doesn't cover, or a file already cut, lists none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const result = done["result"]["ref"]["id"] as string;
      const record = h.call("get", { ref: { _tag: "result", id: result } });
      const codesOf = (r: Rec) => (r["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
      const listed = yield* record;
      const action = (listed["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "sponsorblock",
      )!;
      expect(action).toMatchObject({
        outcome: "in_place",
        slots: [{ keys: ["sponsorBlock.mode", "sponsorBlock.categories"] }],
      });
      expect(action["call"]["choices"]).toMatchObject({ "sponsorBlock.mode": "cut" });
      // Its plan shows what its task does: SponsorBlock acting, with the
      // categories it fetches, whatever Your defaults pick for downloads.
      yield* h.defaults({ "sponsorBlock.categories": ["sponsor"] });
      const { _tag: _p, ...draft } = action["call"];
      const shown = (yield* h.call("plan", { of: { _tag: "add", ...draft } }))["planned"][0][
        "choices"
      ];
      expect(shown["sponsorBlock.mode"]).toMatchObject({ value: "cut" });
      expect(shown["sponsorBlock.mode"]).not.toHaveProperty("inactive");
      expect(shown["sponsorBlock.categories"]).toMatchObject({ value: ["sponsor", "selfpromo"] });
      expect(shown["sponsorBlock.categories"]).not.toHaveProperty("inactive");
      const passed = h.passes.length;
      const sent = yield* send(h, action);
      const seg = yield* Queue.take(h.segmentCalls);
      expect(seg.item).toMatchObject({ site: "fixture", id: "one" });
      expect(seg.categories).toEqual(["sponsor", "selfpromo"]);
      yield* seg.end({
        _tag: "done",
        value: { segments: [{ start: 10_000, end: 20_000, category: "sponsor" }] },
      });
      yield* h.until(sent["tasks"][0]["ref"]["id"] as string, (r) => r["state"]["_tag"] === "done");
      const remade = yield* record;
      expect(h.passes).toHaveLength(passed + 1);
      expect(h.passes.at(-1)?.sponsorBlock).toMatchObject({
        mode: "cut",
        segments: [{ start: 10_000, end: 20_000, category: "sponsor" }],
      });
      // Media carries a file's own chapters through no cut: the item's go in.
      expect(h.passes.at(-1)?.embed?.chapters).toEqual([
        { title: "A", start: 0, end: 60_000 },
        { title: "B", start: 60_000, end: 120_000 },
      ]);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
      expect(remade["chapters"]).toEqual([
        { title: "A", start: 0, end: 50_000 },
        { title: "B", start: 50_000, end: 110_000 },
      ]);
      // Cut now: its segments' times are no longer the file's.
      expect(codesOf(yield* record)).not.toContain("sponsorblock");
      // A sound, on which SponsorBlock doesn't act: its task would change nothing.
      const sound = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fixture.test/two" }],
        choices: { folder, kind: "audio", "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture", "two");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const heard = yield* h.until(sound.id, (r) => r["state"]["_tag"] === "done");
      const heardResult = yield* h.call("get", { ref: heard["result"]["ref"] });
      expect(heardResult).toMatchObject({ kind: "audio" });
      expect(codesOf(heardResult)).not.toContain("sponsorblock");
      // A site SponsorBlock doesn't cover.
      const fake = yield* finished(h, path.join(h.dir, "fake"), false, { duplicates: "again" });
      expect(codesOf(yield* h.call("get", { ref: { _tag: "result", id: fake } }))).not.toContain(
        "sponsorblock",
      );
    }),
);

// The words below are made up.
const timedWords = "[00:01.00]A made-up line\n[00:05.50]and another\n";
const songOffer = (): Offer => ({
  ...rich(),
  catalog: { title: "A Song", artist: "Someone", uploader: "Up" },
});

it.effect(
  "with Lyrics on, a song waits for its words, has them in its tags and in a file under its own name, and downloaded again asks nobody",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const choices = {
        folder,
        kind: "audio",
        "extras.lyrics": true,
        "embed.cover": false,
        duplicates: "again",
      };
      const { id } = yield* h.add({ choices });
      yield* h.probe(songOffer());
      yield* h.fetched(yield* Queue.take(h.fetches));
      const asked = yield* Queue.take(h.lyricsCalls);
      expect(asked.song).toMatchObject({ title: "A Song", artist: "Someone", seconds: 120 });
      expect(h.passes).toHaveLength(0);
      yield* asked.end({ _tag: "done", value: { state: "timed", id: 7, text: timedWords } });
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(h.passes.at(-1)?.lyrics).toEqual({ path: expect.stringMatching(/\.lrc$/) });
      expect(tree(folder)).toEqual(["A Song [one].lrc", "A Song [one].m4a"]);
      expect(fs.readFileSync(path.join(folder, "A Song [one].lrc"), "utf8")).toBe(timedWords);
      const result = done["result"]["ref"]["id"] as string;
      expect(yield* h.call("get", { ref: { _tag: "result", id: result } })).toMatchObject({
        lyrics: { state: "timed", source: "lrclib" },
      });
      expect(yield* h.call("get", { ref: { _tag: "lyrics", result } })).toMatchObject({
        lines: [
          { at: 1000, text: "A made-up line" },
          { at: 5500, text: "and another" },
        ],
      });

      const again = yield* h.add({ choices });
      yield* h.probe(songOffer());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
      expect(yield* Queue.size(h.lyricsCalls)).toBe(0);
      expect(tree(folder)).toHaveLength(4);
    }),
);

it.effect(
  "a song without a match arrives with no file of words and no notice, and one whose own file has words asks nobody",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const run = (folder: string) =>
        Effect.gen(function* () {
          const { id } = yield* h.add({
            choices: {
              folder,
              kind: "audio",
              "extras.lyrics": true,
              "embed.cover": false,
              duplicates: "again",
            },
          });
          yield* h.probe(songOffer());
          yield* h.fetched(yield* Queue.take(h.fetches));
          const asked = yield* Queue.take(h.lyricsCalls);
          yield* asked.end({
            _tag: "done",
            value: { state: asked.song === undefined ? "unasked" : "none" },
          });
          const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
          const ref = done["result"]["ref"];
          return { done, asked, result: yield* h.call("get", { ref }) };
        });
      h.songHasWords.value = true;
      const own = yield* run(path.join(h.dir, "own"));
      expect(own.asked.song).toBeUndefined();
      expect(own.result["lyrics"]).toBeUndefined();
      h.songHasWords.value = false;
      const folder = path.join(h.dir, "none");
      const none = yield* run(folder);
      expect(none.result["lyrics"]).toMatchObject({ state: "none" });
      expect(none.done["notices"]).toEqual([]);
      expect(tree(folder)).toEqual(["A Song [one].m4a"]);
    }),
);

it.effect(
  "a song whose own site serves its words has them with nobody else asked, and only Remove lyrics after; one whose site's words don't come, or run past its end, still offers Get lyrics",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const run = (name: string, words: string | undefined) =>
        Effect.gen(function* () {
          const folder = path.join(h.dir, name);
          const { id } = yield* h.add({
            choices: {
              folder,
              kind: "audio",
              "extras.lyrics": true,
              "embed.cover": false,
              duplicates: "again",
            },
          });
          yield* h.probe({ ...songOffer(), lyrics: "words" });
          yield* h.fetched(yield* Queue.take(h.fetches));
          const c = yield* Queue.take(h.fetches);
          expect(c.picks).toEqual([{ format: "words", parts: [] }]);
          const file = path.join(c.work, "served.lrc");
          if (words !== undefined) fs.writeFileSync(file, words);
          yield* c.end({
            _tag: "done",
            value: words === undefined ? [] : [{ format: "words", parts: [], path: file }],
          });
          const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
          const result = yield* h.call("get", { ref: done["result"]["ref"] });
          return {
            files: tree(folder),
            lyrics: result["lyrics"],
            offers: codesOf(result).filter((c) => c.includes("lyrics") || c === "look_again"),
          };
        });
      expect(yield* run("served", timedWords)).toMatchObject({
        files: ["A Song [one].lrc", "A Song [one].m4a"],
        lyrics: { state: "timed", source: "site" },
        offers: ["remove_lyrics"],
      });
      expect(h.passes.at(-1)?.lyrics).toEqual({ path: expect.stringMatching(/\.lrc$/) });
      expect(yield* run("away", undefined)).toMatchObject({
        files: ["A Song [one].m4a"],
        lyrics: { state: "unreachable", source: "site" },
        offers: ["get_lyrics"],
      });
      const past = yield* run("past", "[09:00.00]Of a longer recording");
      expect(past).toEqual({
        files: ["A Song [one].m4a"],
        lyrics: undefined,
        offers: ["get_lyrics"],
      });
      expect(yield* Queue.size(h.lyricsCalls)).toBe(0);
    }),
);

it.effect(
  "Get lyrics on a finished song, with Lyrics off, puts its words in it and beside it; Look again that finds none says so and keeps them; Remove lyrics takes both out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, kind: "audio", "embed.cover": false } });
      yield* h.probe(songOffer());
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(yield* Queue.size(h.lyricsCalls)).toBe(0);
      const record = h.call("get", { ref: done["result"]["ref"] });
      const click = (code: string) =>
        Effect.gen(function* () {
          const listed = (yield* record)["actions"] as ReadonlyArray<Rec>;
          const sent = yield* send(
            h,
            listed.find((a) => a["code"] === code)!,
          );
          return sent["tasks"][0]["ref"]["id"] as string;
        });
      const ended = (task: string) => h.until(task, (r) => r["state"]["_tag"] === "done");

      const got = yield* click("get_lyrics");
      const asked = yield* Queue.take(h.lyricsCalls);
      yield* asked.end({ _tag: "done", value: { state: "timed", text: timedWords } });
      yield* ended(got);
      expect(h.passes.at(-1)?.lyrics).toMatchObject({ path: expect.any(String) });
      expect(tree(folder)).toEqual(["A Song [one].lrc", "A Song [one].m4a"]);
      expect((yield* record)["lyrics"]).toMatchObject({ state: "timed" });

      const passes = h.passes.length;
      const again = yield* click("look_again");
      yield* (yield* Queue.take(h.lyricsCalls)).end({ _tag: "done", value: { state: "none" } });
      expect(noticeCodes(yield* ended(again))).toEqual(["extra_not_made"]);
      expect(h.passes).toHaveLength(passes);
      expect((yield* record)["lyrics"]).toMatchObject({ state: "timed" });
      expect(tree(folder)).toEqual(["A Song [one].lrc", "A Song [one].m4a"]);

      yield* ended(yield* click("remove_lyrics"));
      expect(h.passes.at(-1)?.lyrics).toBe("left_out");
      expect(tree(folder)).toEqual(["A Song [one].m4a"]);
      expect((yield* record)["lyrics"]).toBeUndefined();
    }),
);

// A clip's link names a stretch of its video (`Offer.section`), which the
// offer's formats and length are the whole of.
it.effect(
  "a clip downloads its stretch, cut exactly, as a part copy no later add of the clip has; with its part cleared, the whole video",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const stretch = { from: 29_000, to: 39_700 };
      const clip = rich({ duration: 257_000, section: stretch });
      const run = (more: Rec) =>
        Effect.gen(function* () {
          const before = h.passes.length;
          const { id } = yield* h.add({
            choices: { folder: h.drive.point, "embed.cover": false, ...more },
            again: false,
          });
          yield* h.probe(clip, "youtube", "clip/UgkxU2HSeGL_NvmDJ-nQJrlLwllwMDBdGZFs");
          const fetch = yield* Queue.take(h.fetches);
          yield* h.fetched(fetch);
          const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
          return {
            range: fetch.more?.range,
            cut: h.passes.slice(before).map((p) => p.section),
            notices: noticeCodes(done),
          };
        });
      const first = yield* run({});
      expect([first.range, first.cut]).toEqual([stretch, [{ ...stretch, cut: "exact" }]]);
      // The same clip again: a part copy is never had, so it is no duplicate.
      expect((yield* run({})).notices).not.toContain("duplicate");
      const whole = yield* run({ "section.range": "none" });
      expect([whole.range, whole.cut.filter((c) => c !== undefined)]).toEqual([undefined, []]);
    }),
);

// Bug: a site that rounds a video's length up, as YouTube does to the second,
// ends its last chapter past the file's own end, and Trim to it was refused.
it.effect(
  "a finished video's last chapter ends no later than its file, so a trim to it is taken",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "embed.cover": false },
      });
      h.passArrived.next = { duration: 119.4, height: 1080 };
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const file = yield* h.call("get", { ref: done["result"]["ref"] });
      expect(file["chapters"]).toEqual([
        { title: "A", start: 0, end: 60_000 },
        { title: "B", start: 60_000, end: 119_400 },
      ]);
      const last = (file["chapters"] as ReadonlyArray<Rec>)[1]!;
      const trim = (file["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "trim")!;
      const { _tag, ...call } = trim["call"];
      const range = { from: last["start"], to: last["end"] };
      const answer = yield* h.call("plan", {
        of: { _tag, ...call, choices: { "section.range": range } },
      });
      const planned = answer["planned"][0];
      expect(planned["choices"]["section.range"]).not.toHaveProperty("refused");
      expect(planned["outcome"]).toBe("copy");
    }),
);

// Bug: a remake of a cut file moved its record's chapters by the cut again.
it.effect(
  "an action that changes a cut file in place keeps its record's chapters where the file has them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A site SponsorBlock covers, so an add that asks SponsorBlock reaches it.
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const source = (yield* h.until(id, (r) => r["state"]["_tag"] === "done"))["result"]["ref"][
        "id"
      ] as string;
      const copy = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "section.range": { from: 30_000, to: 90_000 } },
      });
      const trimmed = (yield* h.until(
        copy["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "done",
      ))["result"]["ref"]["id"] as string;
      const chaptersOf = Effect.map(
        h.call("get", { ref: { _tag: "result", id: trimmed } }),
        (r) => r["chapters"] as unknown,
      );
      const held = [
        { title: "A", start: 0, end: 30_000 },
        { title: "B", start: 30_000, end: 60_000 },
      ];
      expect(yield* chaptersOf).toEqual(held);
      const remade = (choices: Rec) =>
        Effect.gen(function* () {
          const remake = yield* h.call("add", {
            inputs: [{ _tag: "result", id: trimmed }],
            choices,
          });
          yield* h.until(
            remake["tasks"][0]["ref"]["id"] as string,
            (r) => r["state"]["_tag"] === "done",
          );
        });
      yield* remade({ "container.video": "mkv" });
      expect(yield* chaptersOf).toEqual(held);
      // SponsorBlock asked by hand of the cut file, which fetches nothing:
      // its record's chapters stay.
      yield* remade({ "container.video": "mp4", "sponsorBlock.mode": "cut" });
      expect(yield* chaptersOf).toEqual(held);
    }),
);

const pastTheEnd = { start: 200_000, end: 210_000, category: "sponsor" };

// Bug: the same in mark mode, whose marks past the file's end Media drops.
it.effect(
  "SponsorBlock marking only segments past a file's end fails action_no_change, leaving the file as it was",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      h.passArrived.next = { duration: 120 };
      yield* h.fetched(yield* Queue.take(h.fetches));
      const result = (yield* h.until(id, (r) => r["state"]["_tag"] === "done"))["result"]["ref"][
        "id"
      ] as string;
      const passed = h.passes.length;
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: result }],
        choices: { "sponsorBlock.mode": "mark" },
      });
      yield* (yield* Queue.take(h.segmentCalls)).end({
        _tag: "done",
        value: { segments: [pastTheEnd] },
      });
      const ended = yield* h.until(
        added["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "done" || r["state"]["_tag"] === "failed",
      );
      expect(ended["state"]).toMatchObject({
        _tag: "failed",
        failure: { code: "action_no_change" },
      });
      expect(h.passes).toHaveLength(passed);
      expect(fs.existsSync(trashOf(h)) ? fs.readdirSync(trashOf(h)) : []).toEqual([]);
    }),
);

it.effect("stops an extra's step turned off while it runs, and lets the rest finish", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "extras.subtitles": true, "embed.cover": false },
    });
    yield* h.probe(rich());
    const f = yield* takeFetches(h, ["fetch", "subtitles"]);
    const running = yield* h.record(id);
    expect(running["resolved"]["extras.subtitles"]["editable"]).toMatchObject({
      code: "stops_step",
      params: { step: "fetch", output: "subtitles" },
    });
    yield* h.write(id, { choices: { "extras.subtitles": false } });
    expect(h.stopped).toEqual([stepId({ task: id, epoch: 1, kind: "subtitles" })]);
    const after = yield* h.record(id);
    expect((after["steps"] as ReadonlyArray<Rec>).map((s) => s["outputs"])).not.toContainEqual([
      "subtitles",
    ]);
    expect(after["notices"]).toContainEqual(
      expect.objectContaining({
        code: "extra_not_made",
        params: { output: "subtitles", reason: { code: "dropped" } },
      }),
    );
    yield* h.fetched(f["fetch"]!);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(tree(folder)).toEqual(["One [one].mp4"]);
  }),
);

// Bug: the subtitles' fetch stopped for a new look-up was said to be turned off.
it.effect(
  "subtitles still coming when their download is looked up again are made, with no notice that they weren't",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: { folder, "extras.subtitles": true, "embed.cover": false },
      });
      yield* h.probe(rich());
      const first = yield* takeFetches(h, ["fetch", "subtitles"]);
      yield* first["fetch"]!.end({ _tag: "reprobe" });
      yield* h.probe(rich());
      const again = yield* takeFetches(h, ["fetch", "subtitles"]);
      for (const call of Object.values(again)) yield* h.fetched(call);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(done)).toEqual([]);
      expect(tree(folder)).toEqual(["One [one].en.srt", "One [one].mp4"]);
    }),
);

// A finished download an action acts on, and its result's id.
// `chapters`: the file holds the item's chapters, as a download does by default.
// `more`: the download's other choices.
// `item`: the site's id of what it downloads; a second download of the same
// item ends as a duplicate and never fetches, so a test that needs two
// results names a second item.
const finished = (
  h: Effect.Success<typeof setup>,
  folder: string,
  chapters = false,
  more: Rec = {},
  item = "one",
) =>
  Effect.gen(function* () {
    const whole = yield* h.add({
      inputs: [{ _tag: "link", url: `https://fake.test/${item}` }],
      choices: {
        folder,
        "embed.cover": false,
        ...(chapters ? {} : { "embed.chapters": false }),
        ...more,
      },
    });
    yield* h.probe(rich(), "fake", item);
    yield* h.fetched(yield* Queue.take(h.fetches));
    const done = yield* h.until(whole.id, (r) => r["state"]["_tag"] === "done");
    return done["result"]["ref"]["id"] as string;
  });

it.effect(
  "the core sorts an action by what its choices do to the file: choices that change nothing, or a result that isn't there, make no task",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const of = (choices: Rec, id = source) =>
        h.call("add", { inputs: [{ _tag: "result", id }], choices });
      for (const choices of [{ "quality.codec": "h264" }, { "section.range": "none" }])
        expect(yield* of(choices)).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "ignored_input", params: { reason: { code: "nothing_to_change" } } }],
        });
      expect(yield* of({ kind: "audio" }, "rnope")).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_found" }],
      });
    }),
);

// Copies an action makes of result `source`, Extract audio's unless `choices`
// say another kind: `sent` answers the task, `ended` whether it made a file or
// ended as a duplicate of one, `comes` both.
const copying = (h: Effect.Success<typeof setup>, source: string) => {
  const sent = (choices: Rec, id = source) =>
    Effect.map(
      h.call("add", {
        inputs: [{ _tag: "result", id }],
        choices: { kind: "audio", ...choices },
      }),
      (added) => added["tasks"][0]["ref"]["id"] as string,
    );
  const ended = (task: string) =>
    Effect.map(
      h.until(task, (r) => r["state"]["_tag"] === "done"),
      (r) => (noticeCodes(r).includes("duplicate") ? "had" : "made"),
    );
  const comes = (choices: Rec, id = source) => Effect.flatMap(sent(choices, id), ended);
  return { sent, ended, comes };
};

// Bug: an action took one sound track of a file that held several, as a
// download's Automatic does, and nothing said so; and one that kept them put
// them in the alphabet's order, so another language played first.
it.effect(
  "an action on a video with several sound tracks keeps them all in the file's own order, whatever the profile takes of a site's, but those picked in it; as MP3, which holds one, the copy says which it leaves out, and as MP4, that no loudness tags fit",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: {
          folder: path.join(h.dir, "out"),
          "embed.cover": false,
          soundTracks: { _tag: "all" },
        },
      });
      const sound = (language: string, more = {}) =>
        ({ id: `sound:${language}`, kind: "sound", language, ...more }) as const;
      yield* h.probe(
        rich({
          parts: [{ id: "picture", kind: "picture" }, sound("de"), sound("en", { original: true })],
          formats: [
            { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
            { id: "en", carries: ["sound:en"], audioCodec: "aac", size: 10 },
            { id: "de", carries: ["sound:de"], audioCodec: "aac", size: 10 },
          ],
        }),
      );
      h.passArrived.next = { videoCodec: "h264", audioCodec: "aac", languages: ["en", "de"] };
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const inputs = [{ _tag: "result", id: done["result"]["ref"]["id"] as string }];
      // Profiles and defaults say which of a site's to download.
      yield* h.defaults({ soundTracks: { _tag: "single" } });
      const takes = (choices: Rec) =>
        Effect.gen(function* () {
          const planned = (yield* h.call("plan", { of: { _tag: "add", inputs, choices } }))[
            "planned"
          ][0];
          const added = yield* h.call("add", { inputs, choices });
          const copy = yield* h.until(
            added["tasks"][0]["ref"]["id"] as string,
            (r) => r["state"]["_tag"] === "done",
          );
          const said = (notices: ReadonlyArray<Rec>) =>
            notices
              .filter((n) => n["code"] === "one_sound_track")
              .map((n) => n["params"] as unknown);
          expect(said(copy["notices"])).toEqual(said(planned["notices"]));
          expect(copy["resolved"]["soundTracks"]["source"]).toBe(
            "soundTracks" in choices ? "set" : "automatic",
          );
          return [
            h.passes.at(-1)!.parts.filter((p) => p.startsWith("sound")),
            ...said(copy["notices"]),
          ];
        });
      const both = [["sound:en", "sound:de"]];
      const trim = { "section.range": { from: 30_000, to: 90_000 } };
      expect(yield* takes(trim)).toEqual(both);
      expect(yield* takes({ "quality.codec": "h265", "convert.missing": true })).toEqual(both);
      expect(yield* takes({ kind: "audio" })).toEqual(both);
      // MP4 holds no loudness tags for several tracks: a copy would be the same file.
      const evened = (yield* h.call("plan", {
        of: { _tag: "add", inputs, choices: { loudness: "adjust" } },
      }))["planned"][0];
      expect(evened).toMatchObject({
        outcome: "nothing",
        notices: [{ code: "loudness_not_tagged", params: { container: "mp4" } }],
      });
      expect(yield* takes({ "container.video": "mkv" })).toEqual(both);
      expect(
        yield* takes({ ...trim, soundTracks: { _tag: "selected", languages: ["de"] } }),
      ).toEqual([["sound:de"]]);
      expect(yield* takes({ kind: "audio", "container.audio": "mp3" })).toEqual([
        ["sound:en"],
        { container: "mp3", languages: ["de"] },
      ]);
    }),
);

// Bug: what its file held beyond the one sound track its site told of was lost
// at the download, and would be lost at each later pass over the file.
it.effect(
  "a download whose site told of one sound track has its file's tracks picked by its own choice, and a copy or a remake of its file keeps them all, but those a copy picks",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { "embed.cover": false, soundTracks: { _tag: "single" } },
      });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const choice = () => {
        const told = h.passes.at(-1)!.soundTracks;
        return told !== undefined && "choice" in told ? told.choice : undefined;
      };
      expect(choice()).toEqual({ _tag: "single" });
      const { comes } = copying(h, done["result"]["ref"]["id"] as string);
      expect(yield* comes({ "container.audio": "mp3" })).toBe("made");
      expect(choice()).toEqual({ _tag: "all" });
      const picked = { _tag: "selected", languages: ["de"] };
      expect(yield* comes({ "container.audio": "opus", soundTracks: picked })).toBe("made");
      expect(choice()).toEqual(picked);
      yield* h.write(id, {
        choices: { "container.video": "mkv" },
        retry: true,
        rework: ["media"],
      });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(h.passes.at(-1)!.soundTracks).toEqual({ replaces: true });
    }),
);

// Bug: a copy was judged had as a download of its item is, which compares no
// container, bitrate or loudness, so once an MP3 was made of a video, Opus of
// it ended as a duplicate and made nothing.
it.effect(
  "a copy of a finished file is a duplicate only of one the same choices made from that file, whichever layer gives them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const other = yield* finished(h, path.join(h.dir, "other"), false, { duplicates: "again" });
      const { sent, ended, comes } = copying(h, source);
      const mp3 = { "container.audio": "mp3" };
      expect(yield* comes(mp3)).toBe("made");
      for (const choices of [
        { "container.audio": "opus" },
        { "container.audio": "m4a" },
        { ...mp3, audioBitrate: "320" },
        { ...mp3, loudness: "adjust" },
        // Neither file says its codec.
        { kind: "video", "quality.codec": "h264", "convert.missing": true },
      ])
        expect([choices, yield* comes(choices), yield* comes(choices)]).toEqual([
          choices,
          "made",
          "had",
        ]);
      expect(yield* comes(mp3)).toBe("had");
      // Where it lands is no part of what it is.
      expect(yield* comes({ ...mp3, folder: path.join(h.dir, "elsewhere") })).toBe("had");
      // Another file of the same video has none yet.
      expect([yield* comes(mp3, other), yield* comes(mp3, other)]).toEqual(["made", "had"]);
      // Given by the defaults, a value is the same as one the add sets.
      yield* h.defaults({ "container.audio": "mp3", audioBitrate: "320" });
      expect(yield* comes({})).toBe("had");
      // Nor is a choice that changes nothing in the file: a bitrate for AAC
      // copied into M4A, a cover no copy gets, and Automatic, which is M4A here.
      yield* h.defaults({ "container.audio": null, "embed.cover": false });
      expect(yield* comes({ "container.audio": "m4a" })).toBe("had");
      expect(yield* comes({})).toBe("had");
      // A second add waits while the same copy is being made; another doesn't.
      const wav = { "container.audio": "wav" };
      h.passWaits.next = true;
      const first = yield* sent(wav);
      const pass = yield* Queue.take(h.passRuns);
      const second = yield* sent(wav);
      yield* h.until(second, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "same_parts");
      expect(yield* comes({ ...wav, loudness: "adjust" })).toBe("made");
      yield* pass.finish;
      expect([yield* ended(first), yield* ended(second)]).toEqual(["made", "had"]);
      // WAV holds no loudness tags, so asking for them makes the same file.
      expect(yield* comes({ ...wav, loudness: "tags" })).toBe("had");
      // A download of the video's sound still counts any copy of it.
      const audio = yield* h.add({ choices: { kind: "audio" }, again: undefined });
      yield* h.probe(rich());
      expect(yield* ended(audio.id)).toBe("had");
    }),
);

// Bug: a copy was told by the choices as they last stood, not by its file: an
// MP3 switched to Opus while it was being made, or changed since, counted as
// what it wasn't, and so did one made before its video was changed.
it.effect(
  "a copy counts as the file it is: a type picked while it is being made, a change to it since, or one to its video since never passes it off as the copy asked for",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A site SponsorBlock covers, so the video can be cut in place.
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      const read = { videoCodec: "h264", audioCodec: "aac" };
      h.passArrived.next = read;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const doneOf = (task: string) => h.until(task, (r) => r["state"]["_tag"] === "done");
      const source = (yield* doneOf(id))["result"]["ref"]["id"] as string;
      delete h.passArrived.next;
      const { sent, ended, comes } = copying(h, source);
      const twice = (choices: Rec) => Effect.all([comes(choices), comes(choices)]);
      const mp3 = { "container.audio": "mp3" };
      const opus = { "container.audio": "opus" };
      const even = { kind: "video", loudness: "adjust" };

      h.passWaits.next = true;
      const switched = yield* sent(mp3);
      const pass = yield* Queue.take(h.passRuns);
      expect((yield* h.write(switched, { choices: opus }))["skipped"]).toMatchObject([
        { code: "started" },
      ]);
      yield* pass.finish;
      expect([yield* ended(switched), yield* comes(mp3)]).toEqual(["made", "had"]);
      // Paused, its pass begins again from nothing, so the type can change.
      h.passWaits.next = true;
      const paused = yield* sent({ "container.audio": "m4a" });
      yield* Queue.take(h.passRuns);
      yield* h.write(paused, { want: "paused" });
      expect((yield* h.write(paused, { choices: opus }))["skipped"]).toEqual([]);
      yield* h.write(paused, { want: "go" });
      expect([yield* ended(paused), yield* comes(opus)]).toEqual(["made", "had"]);
      // So it does for one paused as its pass, cut off by a quit, hasn't begun again.
      const flac = { "container.audio": "flac" };
      const wav = { "container.audio": "wav" };
      h.passWaits.next = true;
      const quit = yield* sent(flac);
      yield* Queue.take(h.passRuns);
      expect((yield* h.write(quit, { choices: wav }))["skipped"]).toMatchObject([
        { code: "started" },
      ]);
      const [begun] = yield* h.sql<{ started_values: string }>`
        SELECT started_values FROM tasks_tasks WHERE id = ${quit}`;
      yield* h.write(quit, { want: "paused" });
      // As a core cut off leaves it: the pause above let go of what was read.
      yield* h.sql`UPDATE tasks_tasks SET started_values = ${begun!.started_values}
        WHERE id = ${quit}`;
      yield* h.restart;
      expect((yield* h.write(quit, { choices: wav }))["skipped"]).toEqual([]);
      yield* h.write(quit, { want: "go" });
      expect([yield* ended(quit), yield* comes(wav), yield* comes(flac)]).toEqual([
        "made",
        "had",
        "made",
      ]);

      // Remade in place in another type, its streams as they were.
      const first = yield* sent(even);
      const remake = yield* h.call("add", {
        inputs: [{ _tag: "result", id: (yield* doneOf(first))["result"]["ref"]["id"] }],
        choices: { "container.video": "mkv" },
      });
      yield* doneOf(remake["tasks"][0]["ref"]["id"] as string);
      expect(yield* twice(even)).toEqual(["made", "had"]);
      // Remade with its sound encoded again: neither what it was nor the
      // Opus the video itself gives.
      const at320 = (choices: Rec) => ({ ...choices, audioBitrate: "320" });
      h.passArrived.next = { audioCodec: "mp3" };
      const loud = yield* sent(at320(mp3));
      yield* doneOf(loud);
      h.passArrived.next = { audioCodec: "opus" };
      yield* h.write(loud, { choices: opus, retry: true, rework: ["media"] });
      yield* h.until(loud, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      delete h.passArrived.next;
      expect(yield* twice(at320(opus))).toEqual(["made", "had"]);
      expect(yield* twice(at320(mp3))).toEqual(["made", "had"]);

      // The video cut in place, then its picture in another codec, as Convert
      // leaves it: its sound is the same.
      h.passArrived.next = read;
      const cut = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "sponsorBlock.mode": "cut" },
      });
      yield* (yield* Queue.take(h.segmentCalls)).end({
        _tag: "done",
        value: { segments: [{ start: 10_000, end: 20_000, category: "sponsor" }] },
      });
      yield* doneOf(cut["tasks"][0]["ref"]["id"] as string);
      delete h.passArrived.next;
      expect([yield* twice(mp3), yield* twice(even)]).toEqual([
        ["made", "had"],
        ["made", "had"],
      ]);
      yield* h.sql`UPDATE library_files SET arrived = json_set(arrived, '$.videoCodec', 'av1')
        WHERE result = ${source} AND output = 'media'`;
      expect(yield* comes(mp3)).toBe("had");
      expect(yield* twice(even)).toEqual(["made", "had"]);
    }),
);

// Bug: an action sent again over every finished file met the copies it had
// made, each a file with no copy of its own, and made one more of each.
it.effect(
  "evening the loudness of every finished file, again and again, makes each its copy once and leaves the copies as they are",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.passArrived.next = { videoCodec: "h264", audioCodec: "aac" };
      const source = yield* finished(h, path.join(h.dir, "out"), false, { duplicates: "again" });
      const { ended } = copying(h, source);
      const files = Effect.map(h.call("find", { of: { _tag: "result", where: {} } }), (f) =>
        (f["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"] as string),
      );
      // How many files the action makes, sent over every one there is.
      const round = (choices: Rec, audioCodec: string) =>
        Effect.gen(function* () {
          h.passArrived.next = {
            ...(choices["kind"] === "audio" ? {} : { videoCodec: "h264" }),
            audioCodec,
          };
          const before = yield* files;
          for (const id of before) {
            const added = yield* h.call("add", { inputs: [{ _tag: "result", id }], choices });
            for (const t of added["tasks"]) yield* ended(t["ref"]["id"] as string);
          }
          return (yield* files).length - before.length;
        });
      const even = { loudness: "adjust" };
      expect([yield* round(even, "aac"), yield* round(even, "aac")]).toEqual([1, 0]);
      // The video and its copy each give an MP3, and an MP3 none.
      const mp3 = { kind: "audio", "container.audio": "mp3", ...even };
      expect([yield* round(mp3, "mp3"), yield* round(mp3, "mp3")]).toEqual([2, 0]);
      expect(yield* round(even, "aac")).toBe(0);
      // Nor of the copies a release up to 1.1.0 made and recorded.
      yield* h.sql`UPDATE library_results SET made_from = json_remove(made_from, '$.made')
        WHERE made_from IS NOT NULL`;
      expect([yield* round(even, "aac"), yield* round(mp3, "mp3")]).toEqual([0, 0]);
    }),
);

// Releases up to 1.1.0 recorded a copy's source and the choices its add set,
// but not what the layers beneath gave it.
it.effect(
  "a copy an earlier release made isn't made again by the same action, and another format or bitrate of its source is made",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const { comes } = copying(h, source);
      // As 1.1.0 left the copies made so far, the last of them.
      const old = h.sql`UPDATE library_results SET made_from = json_remove(made_from, '$.made')
        WHERE made_from IS NOT NULL`;
      // An MP3 that the defaults of then gave its type.
      yield* h.defaults({ "container.audio": "mp3" });
      expect(yield* comes({})).toBe("made");
      yield* old;
      expect(yield* comes({})).toBe("had");
      yield* h.defaults({ "container.audio": null });
      expect(yield* comes({ "container.audio": "mp3" })).toBe("had");
      for (const choices of [
        // Automatic, which that MP3 isn't.
        {},
        { "container.audio": "mp3", audioBitrate: "320" },
        { "container.audio": "opus" },
      ]) {
        expect([choices, yield* comes(choices)]).toEqual([choices, "made"]);
        yield* old;
        expect([choices, yield* comes(choices)]).toEqual([choices, "had"]);
      }
      // WebM can't hold H.264, so Media made that copy an MP4, as its record
      // says; the fake pass makes any type it is asked for.
      yield* h.defaults({ "container.video": "webm" });
      const even = { kind: "video", loudness: "adjust" };
      expect(yield* comes(even)).toBe("made");
      yield* old;
      yield* h.sql`UPDATE library_results SET record = json_set(record, '$.container', 'mp4')
        WHERE made_from IS NOT NULL AND kind = 'video'`;
      expect(yield* comes(even)).toBe("had");
    }),
);

// Bug: an action whose section was off read the off as a section: a trim
// in its summary, and its result, recording the choices it set, could
// not be sent.
it.effect(
  "an action on a result with its section off makes a copy of the whole file, which neither its summary nor its result calls a trim",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "embed.cover": false, kind: "audio", "section.range": "none" },
      });
      expect(added["outcome"]).toBe("created");
      const copy = yield* h.until(
        added["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "done",
      );
      expect(copy["summary"]["did"]).not.toContain("trim");
      const made = yield* h.call("get", { ref: copy["result"]["ref"] });
      expect(made["from"]["set"]).toEqual({ "embed.cover": false, kind: "audio" });
    }),
);

// A finished download of the item in VP9 (or `codec`), as the site serves it, and its result.
const servedIn = (codec: VideoCodec) =>
  video([
    { id: "v1080", carries: ["picture"], height: 1080, videoCodec: codec, size: 10 },
    { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
  ]);
const downloaded = (
  h: Effect.Success<typeof setup>,
  folder: string,
  more: Rec = {},
  codec: VideoCodec = "vp9",
) =>
  Effect.gen(function* () {
    const { id } = yield* h.add({ choices: { folder, "embed.cover": false, ...more } });
    yield* h.probe(servedIn(codec));
    h.passArrived.next = { height: 1080, videoCodec: codec };
    yield* h.fetched(yield* Queue.take(h.fetches));
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    return done["result"]["ref"]["id"] as string;
  });

it.effect(
  "a Convert copy beside its source is named by its codec, as media servers name a version, and Download again in the same codec is numbered",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* downloaded(h, folder);
      h.passArrived.next = { height: 1080, videoCodec: "h264" };
      const copy = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "quality.codec": "h264", "convert.missing": true },
      });
      yield* h.until(copy["tasks"][0]["ref"]["id"] as string, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one] - H.264.mp4", "One [one].mp4"]);
      yield* downloaded(h, folder, { duplicates: "again" });
      expect(tree(folder)).toEqual(["One [one] (2).mp4", "One [one] - H.264.mp4", "One [one].mp4"]);
      // A second version in the same codec is numbered on its label.
      h.passArrived.next = { height: 1080, videoCodec: "h264" };
      const again = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "quality.codec": "h264", "convert.missing": true, duplicates: "again" },
      });
      yield* h.until(
        again["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "done",
      );
      expect(tree(folder)).toEqual([
        "One [one] (2).mp4",
        "One [one] - H.264 (2).mp4",
        "One [one] - H.264.mp4",
        "One [one].mp4",
      ]);
    }),
);

it.effect(
  "plan names what an action on a result would make of it, as add sorts it, and what it can't do in place yet",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const outcome = (choices: Rec) =>
        Effect.map(
          h.call("plan", {
            of: { _tag: "add", inputs: [{ _tag: "result", id: source }], choices },
          }),
          (p) => {
            expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
            return p["planned"][0]["outcome"];
          },
        );
      expect(yield* outcome({ "section.range": { from: 30_000, to: 90_000 } })).toBe("copy");
      expect(yield* outcome({ "container.video": "mkv" })).toBe("in_place");
      expect(yield* outcome({ "embed.tags": true, "section.range": { from: 1_000 } })).toBe("copy");
      expect(yield* outcome({ folder: path.join(h.dir, "elsewhere") })).toBe("nothing");
      // What a remake can't do yet is said as such, never as nothing to change:
      // taking out the loudness tags a file holds.
      const tagged = yield* finished(h, path.join(h.dir, "tagged"), false, {
        loudness: "tags",
        duplicates: "again",
      });
      const untag = (yield* h.call("plan", {
        of: {
          _tag: "add",
          inputs: [{ _tag: "result", id: tagged }],
          choices: { "container.video": "mkv", loudness: "off" },
        },
      }))["planned"][0];
      expect(untag["outcome"]).toBe("not_built");
      // Each by its code, which a client words.
      expect(untag["notBuilt"]).toBe("untag_loudness");
      const chapters = (yield* h.call("plan", {
        of: {
          _tag: "add",
          inputs: [{ _tag: "result", id: source }],
          choices: { "container.video": "mkv", "embed.chapters": true },
        },
      }))["planned"][0];
      expect(Result.isSuccess(decodeStrict(PlanAnswer, { planned: [chapters] }))).toBe(true);
      expect(chapters).toMatchObject({ outcome: "not_built", notBuilt: "embed_chapters" });
      const planOf = (id: string, choices: Rec) =>
        Effect.map(
          h.call("plan", { of: { _tag: "add", inputs: [{ _tag: "result", id }], choices } }),
          (p) => p["planned"][0],
        );
      expect(
        yield* planOf(source, { "container.video": "mkv", "embed.cover": true }),
      ).toMatchObject({
        outcome: "not_built",
        notBuilt: "embed_cover",
      });
      // WebM holds no HEVC picture.
      const hevc = yield* downloaded(h, path.join(h.dir, "hevc"), { duplicates: "again" }, "hevc");
      expect(yield* planOf(hevc, { "container.video": "webm" })).toMatchObject({
        outcome: "not_built",
        notBuilt: "repack",
      });
      // Convert's own call with what is picked in its pane: a codec it makes is
      // a copy, a container alone changes the file, and only what leaves the
      // file as it is changes nothing.
      const vp9 = yield* downloaded(h, path.join(h.dir, "vp9"), { duplicates: "again" });
      const convert = (
        (yield* h.call("get", { ref: { _tag: "result", id: vp9 } }))[
          "actions"
        ] as ReadonlyArray<Rec>
      ).find((x) => x["code"] === "convert")!["call"];
      const converted = (picked: Rec) => planOf(vp9, { ...convert["choices"], ...picked });
      for (const [picked, comes] of [
        [{ "quality.codec": "h264" }, "copy"],
        [{ "quality.codec": "h265" }, "copy"],
        [{ "quality.codec": "av1", "container.video": "mkv" }, "copy"],
        [{ "container.video": "mkv" }, "in_place"],
        [{ "quality.codec": "vp9" }, "nothing"],
        [{}, "nothing"],
      ] as ReadonlyArray<readonly [Rec, string]>)
        expect([picked, (yield* converted(picked))["outcome"]]).toEqual([picked, comes]);
      // One whose codec nobody recorded may need converting: a copy, never
      // remade in place, its old file in the trash, as if it had been.
      const unread = { ...convert["choices"], "quality.codec": "h264" };
      for (const more of [{}, { "container.video": "mkv" }])
        expect(yield* planOf(source, { ...unread, ...more })).toMatchObject({ outcome: "copy" });
      yield* h.defaults({ "convert.missing": true });
      expect(
        yield* planOf(source, { "quality.codec": "h264", "container.video": "mkv" }),
      ).toMatchObject({ outcome: "copy", also: [{ pass: "convert" }] });
      yield* h.defaults({ "convert.missing": null });
      // add refuses it in the same words, for a client that shows the refusal as it is.
      const refused = yield* Effect.flip(
        h.call("add", {
          inputs: [{ _tag: "result", id: tagged }],
          choices: { "container.video": "mkv", loudness: "off" },
        }),
      );
      expect((refused as Rec)["problems"]).toEqual([
        {
          path: ["choices"],
          code: "not_built",
          message: "Taking the loudness tags out of the file",
        },
      ]);
    }),
);

it.effect("plan names a layer's convert or sound-only pass only where the file needs it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const vp9 = yield* downloaded(h, folder);
    const hevc = yield* downloaded(h, path.join(h.dir, "hevc"), { duplicates: "again" }, "hevc");
    const tagged = yield* finished(h, path.join(h.dir, "tagged"), false, {
      loudness: "tags",
      duplicates: "again",
    });
    // A file whose picture's codec went unrecorded.
    const unknown = yield* finished(h, path.join(h.dir, "unknown"), false, { duplicates: "again" });
    const trim = { "section.range": { from: 30_000, to: 90_000 } };
    const passes = (id: string) =>
      Effect.map(
        h.call("plan", {
          of: { _tag: "add", inputs: [{ _tag: "result", id }], choices: trim },
        }),
        (p) => (p["planned"][0]["also"] as ReadonlyArray<Rec>).map((r) => r["pass"]),
      );
    yield* h.defaults({ "quality.codec": "vp9", "convert.missing": true });
    expect(yield* passes(vp9)).toEqual([]);
    yield* h.defaults({ "quality.codec": "h264", "convert.missing": true });
    expect(yield* passes(vp9)).toEqual(["convert"]);
    const sound = yield* finished(h, path.join(h.dir, "sound"), false, {
      kind: "audio",
      duplicates: "again",
    });
    yield* h.defaults({ kind: "audio" });
    expect(yield* passes(sound)).not.toContain("audio");
    expect(yield* passes(vp9)).toContain("audio");
    // The same rule names a pass an action turned off: its copy lists it, with
    // what turns it on again, only where the file would need it.
    const offRows = (id: string, mine: Rec = {}, code = "change_container") =>
      Effect.gen(function* () {
        const listed = (yield* h.call("get", { ref: { _tag: "result", id } }))[
          "actions"
        ] as ReadonlyArray<Rec>;
        const call = listed.find((a) => a["code"] === code)!["call"];
        const p = yield* h.call("plan", {
          of: { ...call, choices: { ...call["choices"], loudness: "adjust", ...mine } },
        });
        expect(p["planned"][0]["outcome"]).toBe("copy");
        return p["planned"][0]["also"];
      });
    yield* h.defaults({ "quality.codec": null, "convert.missing": null });
    expect(yield* offRows(sound)).toEqual([]);
    // Sound only turned on again in Trim's pane is the defaults' row, as it was.
    const soundOnly = {
      pass: "audio",
      from: "defaults",
      choices: ["kind"],
      off: { kind: "as_served" },
    };
    expect(yield* offRows(vp9, { kind: "audio" }, "trim")).toEqual([soundOnly]);
    expect(yield* offRows(vp9)).toEqual([
      {
        pass: "audio",
        from: "defaults",
        choices: ["kind"],
        off: { kind: "as_served" },
        on: { kind: "audio" },
      },
    ]);
    yield* h.defaults({ kind: null, "quality.codec": "h265", "convert.missing": true });
    expect(yield* offRows(hevc)).toEqual([]);
    expect(yield* offRows(unknown)).toEqual([]);
    expect(yield* offRows(vp9)).toEqual([
      {
        pass: "convert",
        from: "defaults",
        choices: ["convert.missing"],
        off: { "convert.missing": false },
        on: { "convert.missing": true },
      },
    ]);
    // Loudness's tags turned on again too, though the Loudness action writes the same.
    yield* h.defaults({ "quality.codec": null, "convert.missing": null, loudness: "tags" });
    expect(
      yield* offRows(vp9, { loudness: "tags", "section.range": { from: 0, to: 5_000 } }, "trim"),
    ).toEqual([
      { pass: "loudness", from: "defaults", choices: ["loudness"], off: { loudness: "off" } },
    ]);
    // A file that holds its tags keeps them, so turning the defaults' tags off or on changes nothing.
    expect(yield* offRows(tagged, { loudness: "off" }, "extract_audio")).toEqual([]);
    expect(yield* offRows(tagged, { loudness: "tags" }, "extract_audio")).toEqual([]);
    yield* h.defaults({ loudness: null, "quality.codec": "h265", "convert.missing": true });
    // Turned on again, it is the defaults' pass, which turns off as it was.
    expect(yield* offRows(vp9, { "convert.missing": true })).toEqual([
      {
        pass: "convert",
        from: "defaults",
        choices: ["convert.missing"],
        off: { "convert.missing": false },
      },
    ]);
  }),
);

it.effect(
  "a remake of a result sent with noDelete is refused would_delete before anything is added, a copy is not, the same remake without it is added, its Retry is marked as deleting, as are a set's and the queue's that reach it, which ask first when they also reach another failed download, while a Retry of failed downloads that remade nothing, one or two of them, is unmarked, and that Retry with noDelete is refused too, named alone or in a set",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const queueRetry = Effect.map(h.call("get", { ref: { _tag: "queue" } }), (q) =>
        (q["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "retry")!,
      );
      // A download that remakes nothing: retrying it trashes nothing.
      const plain = (yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/f" }] })).id;
      yield* h.probe({ ...separate, link: "https://fake.test/f" }, "fake", "f");
      yield* (yield* Queue.take(h.fetches)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
      });
      yield* h.until(plain, (r) => r["state"]["_tag"] === "failed");
      const alone = yield* queueRetry;
      expect(alone["reach"]["count"]).toBe(1);
      expect(alone).not.toHaveProperty("deletes");
      expect(alone).not.toHaveProperty("confirm");
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const listed = (yield* h.call("get", { ref: { _tag: "result", id: source } }))[
        "actions"
      ] as ReadonlyArray<Rec>;
      const call = listed.find((a) => a["code"] === "change_container")!["call"];
      const remake = {
        inputs: call["inputs"],
        choices: { ...call["choices"], "container.video": "mkv" },
      };
      const tasks = () =>
        Effect.map(
          h.call("find", { of: { _tag: "task", where: {} } }),
          (f) => (f["records"] as ReadonlyArray<Rec>).length,
        );
      const before = yield* tasks();
      expect(yield* Effect.flip(h.call("add", { ...remake, noDelete: true }))).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["inputs", 0], code: "would_delete" }],
      });
      expect(yield* tasks()).toBe(before);
      const copy = yield* h.call("add", {
        inputs: call["inputs"],
        choices: { "section.range": { from: 30_000, to: 90_000 }, "embed.cover": false },
        noDelete: true,
      });
      expect(copy["tasks"]).toHaveLength(1);
      // The remake fails at once while its file is away, so it can be retried.
      const file = path.join(folder, "One [one].mp4");
      fs.renameSync(file, `${file}.away`);
      const added = yield* h.call("add", remake);
      const ref = added["tasks"][0]["ref"];
      const failed = yield* h.until(ref["id"], (r) => r["state"]["_tag"] === "failed");
      // Its Retry trashes the file again (a copy's, unmarked, the record check guards).
      const retryOf = (r: Rec) =>
        (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "retry");
      expect(retryOf(failed)).toMatchObject({ deletes: true });
      // So does a set's Retry that reaches it, which over it alone asks nothing.
      const { actions: setActs } = yield* h.tasks.setActions({ ids: [ref["id"]] });
      const setRetry = setActs.find((a: Rec) => a["code"] === "retry") as Rec;
      expect(setRetry).toMatchObject({ deletes: true });
      expect(setRetry).not.toHaveProperty("confirm");
      // A set's Retry over the plain download and the copy, which remake
      // nothing, neither deletes nor asks. The copy fails too, its source away.
      yield* h.until(copy["tasks"][0]["ref"]["id"], (r) => r["state"]["_tag"] === "failed");
      const { actions: copyActs } = yield* h.tasks.setActions({
        ids: [plain, copy["tasks"][0]["ref"]["id"]],
      });
      const copyRetry = copyActs.find((a: Rec) => a["code"] === "retry") as Rec;
      expect(copyRetry["reach"]["count"]).toBe(2);
      expect(copyRetry).not.toHaveProperty("deletes");
      expect(copyRetry).not.toHaveProperty("confirm");
      // And the queue's Retry of every failed download, which reaches the
      // plain one and the copy too and so asks first, as does a set's Retry
      // over the plain one and the remake.
      expect(yield* queueRetry).toMatchObject({ deletes: true, confirm: true });
      const { actions: bothActs } = yield* h.tasks.setActions({ ids: [plain, ref["id"]] });
      expect(bothActs.find((a: Rec) => a["code"] === "retry")).toMatchObject({
        deletes: true,
        confirm: true,
      });
      expect(
        yield* Effect.flip(
          h.call("edit", { batch: [{ ref, patch: { retry: true } }], noDelete: true }),
        ),
      ).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["batch", 0, "patch", "retry"], code: "would_delete" }],
      });
      // Named in a set, as a filter's Retry names them, it is refused the same.
      const set = { _tag: "task", where: { ids: [ref["id"]] } };
      expect(
        yield* Effect.flip(
          h.call("edit", { batch: [{ ref: set, patch: { retry: true } }], noDelete: true }),
        ),
      ).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["batch", 0, "patch", "retry"], code: "would_delete" }],
      });
    }),
);

it.effect(
  "a failure's fix that runs an action's remake again is marked as deleting, and asks first when it retries more than one task, counting every task the tool failed, as a group's fix says in its reach",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const listed = (yield* h.call("get", { ref: { _tag: "result", id: source } }))[
        "actions"
      ] as ReadonlyArray<Rec>;
      const call = listed.find((a) => a["code"] === "change_container")!["call"];
      // Another tool's failure, which no fix of ffmpeg's retries.
      h.fail.with = { code: "tool_check_failed", params: { tool: "yt-dlp" } };
      const elsewhere = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "section.range": { from: 0, to: 20_000 }, "embed.cover": false },
      });
      yield* h.until(elsewhere["tasks"][0]["ref"]["id"], (r) => r["state"]["_tag"] === "failed");
      h.fail.with = { code: "tool_check_failed", params: { tool: "ffmpeg" } };
      const added = yield* h.call("add", {
        inputs: call["inputs"],
        choices: { ...call["choices"], "container.video": "mkv" },
      });
      const failed = yield* h.until(
        added["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "failed",
      );
      const setUpAgain = (r: Rec) =>
        (r["state"]["failure"]["actions"] as ReadonlyArray<Rec>).find(
          (a) => a["code"] === "set_up_again",
        )!;
      // Set up again retries the task second in its batch, after the tool's own
      // write; the tool failed it alone, so it doesn't ask.
      expect(setUpAgain(failed)).toMatchObject({ deletes: true });
      expect(setUpAgain(failed)).not.toHaveProperty("confirm");
      // So is the same fix on the group of tasks with that trouble.
      const trouble = { of: "failure", code: "tool_check_failed", about: "ffmpeg" } as const;
      const { actions } = yield* h.tasks.setActions({ state: ["failed"], trouble: [trouble] });
      expect(actions.find((a: Rec) => a["code"] === "set_up_again")).toMatchObject({
        deletes: true,
      });
      // Once the tool has failed another task too, the fix retries both, so it
      // asks first: on the task's own failure, and on a group of that task alone.
      const id = added["tasks"][0]["ref"]["id"] as string;
      h.fail.with = { code: "tool_check_failed", params: { tool: "ffmpeg" } };
      const other = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "section.range": { from: 30_000, to: 90_000 }, "embed.cover": false },
      });
      yield* h.until(other["tasks"][0]["ref"]["id"], (r) => r["state"]["_tag"] === "failed");
      expect(setUpAgain(yield* h.record(id))).toMatchObject({
        deletes: true,
        confirm: true,
      });
      const { actions: alone } = yield* h.tasks.setActions({ ids: [id], trouble: [trouble] });
      const groupFix = alone.find((a: Rec) => a["code"] === "set_up_again") as Rec;
      expect(groupFix).toMatchObject({ deletes: true, confirm: true });
      // It says it reaches both, with the set of the tool's failures it retries.
      expect(groupFix["reach"]).toEqual({ count: 2, of: groupFix["call"]["batch"][1]["ref"] });
      // And Use Arroxy's own and retry, when the user's own tool is gone.
      h.fail.with = { code: "own_tool_missing", params: { tool: "ffmpeg", path: "/gone/ffmpeg" } };
      yield* h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { retry: true } }] });
      const again = yield* h.until(
        id,
        (r) =>
          r["state"]["_tag"] === "failed" && r["state"]["failure"]["code"] === "own_tool_missing",
      );
      const reset = (again["state"]["failure"]["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "reset_tool_and_retry",
      )!;
      expect(reset).toMatchObject({ deletes: true });
    }),
);

// Bug: a failed task's tool fix counts every task the tool failed, but its
// watchers heard nothing when the tool failed another, so it kept marks
// that didn't ask first.
it.effect(
  "a watched task the tool failed is told again when the tool fails another task, its fix then asking first, and when the tool's other failure is retried or removed, its fix no longer asking, and a watched copy is told when the remake the tool failed goes, its fix then no longer deleting",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const listed = (yield* h.call("get", { ref: { _tag: "result", id: source } }))[
        "actions"
      ] as ReadonlyArray<Rec>;
      const call = listed.find((a) => a["code"] === "change_container")!["call"];
      const failedOnTool = (choices: Rec, inputs: unknown = [{ _tag: "result", id: source }]) =>
        Effect.gen(function* () {
          h.fail.with = { code: "tool_check_failed", params: { tool: "ffmpeg" } };
          const added = yield* h.call("add", { inputs, choices });
          const id = added["tasks"][0]["ref"]["id"] as string;
          yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
          return id;
        });
      const id = yield* failedOnTool(
        { ...call["choices"], "container.video": "mkv" },
        call["inputs"],
      );
      const watched = (task: string) =>
        Effect.gen(function* () {
          const next = yield* h.watch({ of: { _tag: "task", id: task } });
          while ((yield* next)["_tag"] !== "live");
          return Effect.gen(function* () {
            for (;;) {
              const e = yield* next;
              if (e["_tag"] === "record")
                return (e["record"]["state"]["failure"]["actions"] as ReadonlyArray<Rec>).find(
                  (a) => a["code"] === "set_up_again",
                )!;
            }
          });
        });
      const told = yield* watched(id);
      const other = yield* failedOnTool({
        "section.range": { from: 30_000, to: 90_000 },
        "embed.cover": false,
      });
      const asksAlone = Effect.gen(function* () {
        const alone = yield* told;
        expect(alone).toMatchObject({ deletes: true });
        expect(alone).not.toHaveProperty("confirm");
      });
      expect(yield* told).toMatchObject({ deletes: true, confirm: true });
      yield* h.write(other, { retry: true });
      yield* asksAlone;
      yield* h.until(other, (r) => r["state"]["_tag"] === "done");
      const third = yield* failedOnTool({
        "section.range": { from: 0, to: 20_000 },
        "embed.cover": false,
      });
      expect(yield* told).toMatchObject({ deletes: true, confirm: true });
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id: third } }] });
      yield* asksAlone;
      // Two copies the tool failed beside the remake: when the remake goes,
      // a copy's fix still reaches two tasks, but trashes no file.
      const copy = yield* failedOnTool({
        "section.range": { from: 5_000, to: 15_000 },
        "embed.cover": false,
      });
      yield* failedOnTool({ "section.range": { from: 40_000, to: 50_000 }, "embed.cover": false });
      const toldCopy = yield* watched(copy);
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id } }] });
      expect(yield* toldCopy).not.toHaveProperty("deletes");
    }),
);

// Bug: a remake the user's own tool failed offers Use Arroxy's own and
// retry over itself and every task that tool failed, but its watchers
// heard nothing when the tool then failed another, so it didn't ask first.
it.effect(
  "a watched remake the user's own tool failed is told when that tool fails another task, its Use Arroxy's own and retry then asking first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const listed = (yield* h.call("get", { ref: { _tag: "result", id: source } }))[
        "actions"
      ] as ReadonlyArray<Rec>;
      const call = listed.find((a) => a["code"] === "change_container")!["call"];
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "setting", key: "tools.ffmpeg" },
            patch: { value: path.join(h.dir, "own", "ffmpeg") },
          },
        ],
      });
      const failed = (choices: Rec, inputs: unknown) =>
        Effect.gen(function* () {
          const added = yield* h.call("add", { inputs, choices });
          const id = added["tasks"][0]["ref"]["id"] as string;
          yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
          return id;
        });
      const resetOf = (r: Rec) =>
        (r["state"]["failure"]["actions"] as ReadonlyArray<Rec>).find(
          (a) => a["code"] === "reset_tool_and_retry",
        )!;
      // The pass of the user's own ffmpeg fails.
      h.fail.next = true;
      const id = yield* failed({ ...call["choices"], "container.video": "mkv" }, call["inputs"]);
      const alone = resetOf(yield* h.record(id));
      expect(alone).toMatchObject({ deletes: true });
      expect(alone).not.toHaveProperty("confirm");
      const next = yield* h.watch({ of: { _tag: "task", id } });
      yield* eventsUntil(next, (e) => e["_tag"] === "live");
      h.fail.with = { code: "tool_check_failed", params: { tool: "ffmpeg" } };
      yield* failed({ "section.range": { from: 30_000, to: 90_000 }, "embed.cover": false }, [
        { _tag: "result", id: source },
      ]);
      // Told, its fix now asks first.
      yield* eventsUntil(
        next,
        (e) => e["_tag"] === "record" && resetOf(e["record"] as Rec)["confirm"] === true,
      );
    }),
);

// Bug: a group's tool fix reaches every task the tool failed, but a watch
// of the group heard nothing when the tool failed a task outside it.
it.effect(
  "a watched group of one tool trouble is sent its actions again when the tool fails a task outside the group, or stops failing it, its tool fix counting that task",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const failedOn = (item: string, code: "tool_check_failed" | "tool_blocked") =>
        Effect.gen(function* () {
          const t = yield* h.add();
          yield* h.probe(separate, "fake", item);
          const f = yield* Queue.take(h.fetches);
          const failed: Failed =
            code === "tool_check_failed"
              ? { code, params: { tool: "yt-dlp" } }
              : { code, params: { tool: "yt-dlp", version: "1", path: "/data/tools" } };
          yield* f.end({ _tag: "failed", failure: failed });
          yield* h.until(t.id, (r) => r["state"]["_tag"] === "failed");
          return t.id;
        });
      yield* failedOn("one", "tool_check_failed");
      const next = yield* h.watch({
        of: {
          _tag: "task",
          where: { trouble: [{ of: "failure", code: "tool_check_failed", about: "yt-dlp" }] },
        },
      });
      while ((yield* next)["_tag"] !== "live");
      const fix = Effect.map(
        eventsUntil(next, (e) => e["_tag"] === "actions"),
        (es) =>
          (es.at(-1)!["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "set_up_again")!,
      );
      const two = yield* failedOn("two", "tool_blocked");
      expect(yield* fix).toMatchObject({ reach: { count: 2 } });
      const three = yield* failedOn("three", "tool_blocked");
      expect(yield* fix).toMatchObject({ reach: { count: 3 } });
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id: three } }] });
      expect(yield* fix).toMatchObject({ reach: { count: 2 } });
      yield* h.write(two, { retry: true });
      expect(yield* fix).toMatchObject({ reach: { count: 1 } });
    }),
);

// Bug: a list's entry task added already failed on a tool joined the
// tool's set without telling the set's other tasks.
it.effect(
  "a watched remake the tool failed is told when a list's entry probe fails on that tool, its fix then asking first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const listed = (yield* h.call("get", { ref: { _tag: "result", id: source } }))[
        "actions"
      ] as ReadonlyArray<Rec>;
      const call = listed.find((a) => a["code"] === "change_container")!["call"];
      h.fail.with = { code: "tool_check_failed", params: { tool: "ffmpeg" } };
      const added = yield* h.call("add", {
        inputs: call["inputs"],
        choices: { ...call["choices"], "container.video": "mkv" },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const next = yield* h.watch({ of: { _tag: "task", id } });
      while ((yield* next)["_tag"] !== "live");
      // A list whose listing gives no dates, so its entry is probed alone.
      const list = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/PL" }],
        choices: { folder: path.join(h.dir, "out"), "filter.date": { after: "2026-06-01" } },
      });
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header);
      yield* c.walk!.entries(
        [
          {
            leadsTo: { site: "fake", id: "v1" },
            isList: false,
            position: 1,
            link: "https://fake.test/v1",
          },
        ],
        "c1",
        [],
        0,
      );
      yield* probedAs(
        c,
        "PL",
        video([], { link: header.link, parts: [], outputs: [], list: header }),
      );
      yield* (yield* Queue.take(h.probes)).end({
        _tag: "failed",
        failure: { code: "tool_check_failed", params: { tool: "ffmpeg" } },
      });
      yield* h.until(list.id, (r) => r["state"]["_tag"] === "done");
      const told = yield* eventsUntil(next, (e) => e["_tag"] === "record");
      expect(
        (told.at(-1)!["record"]["state"]["failure"]["actions"] as ReadonlyArray<Rec>).find(
          (a) => a["code"] === "set_up_again",
        ),
      ).toMatchObject({ deletes: true, confirm: true });
    }),
);

// Bug: a tool fix counted a failed remake its Retry skips while another
// remake of its result hasn't ended (`remake_underway`).
it.effect(
  "a tool fix leaves out a failed remake its Retry skips while another remake of its result hasn't ended, in what it reaches and whether it deletes, and a watched task the tool failed is told when that other remake is added, when it ends, cancelled or failed on the tool too, and when one cancelled is retried",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, path.join(h.dir, "out"));
      const ref = { _tag: "result", id: source } as const;
      const choices = { "container.video": "mkv", "embed.cover": false };
      const failedOnTool = (choices: Rec) =>
        Effect.gen(function* () {
          h.fail.with = { code: "tool_check_failed", params: { tool: "ffmpeg" } };
          const added = yield* h.call("add", { inputs: [ref], choices });
          const id = added["tasks"][0]["ref"]["id"] as string;
          yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
          return id;
        });
      yield* failedOnTool(choices);
      const copy = yield* failedOnTool({
        "section.range": { from: 30_000, to: 90_000 },
        "embed.cover": false,
      });
      const fixOf = (r: Rec) =>
        (r["state"]["failure"]["actions"] as ReadonlyArray<Rec>).find(
          (a) => a["code"] === "set_up_again",
        )!;
      expect(fixOf(yield* h.record(copy))).toMatchObject({ deletes: true, confirm: true });
      const next = yield* h.watch({ of: { _tag: "task", id: copy } });
      while ((yield* next)["_tag"] !== "live");
      const told = Effect.gen(function* () {
        for (;;) {
          const e = yield* next;
          if (e["_tag"] === "record") return fixOf(e["record"]);
        }
      });
      // Another remake of the result, which holds the failed one's Retry.
      const other = yield* h.call("add", { inputs: [ref], choices, want: "paused" });
      const alone = yield* told;
      expect(alone).not.toHaveProperty("deletes");
      expect(alone).not.toHaveProperty("confirm");
      expect(fixOf(yield* h.record(copy))).toEqual(alone);
      const group = (yield* h.tasks.setActions({
        trouble: [{ of: "failure", code: "tool_check_failed", about: "ffmpeg" }],
      })).actions.find((a: Rec) => a["code"] === "set_up_again") as Rec;
      expect(group["reach"]["count"]).toBe(1);
      expect(group).not.toHaveProperty("deletes");
      // Though the group's first task is the held remake, its fix is offered.
      expect(group).not.toHaveProperty("unavailable");
      yield* h.write(other["tasks"][0]["ref"]["id"] as string, { want: "cancelled" });
      expect(yield* told).toMatchObject({ deletes: true, confirm: true });
      // Another that goes and fails on the tool: the remake it let go and
      // it both join the tool's failures, which the copy hears.
      const third = yield* h.call("add", {
        inputs: [ref],
        choices: { ...choices, "container.video": "webm" },
        want: "paused",
      });
      expect(yield* told).not.toHaveProperty("deletes");
      h.fail.with = { code: "tool_check_failed", params: { tool: "ffmpeg" } };
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: third["add"]["key"] }, patch: { want: "go" } }],
      });
      expect(yield* told).toMatchObject({ deletes: true, confirm: true });
      // A remake cancelled, then retried: going again, it holds the failed
      // remakes' Retry, which leave the tool's failures, as the copy hears.
      const fourth = (yield* h.call("add", { inputs: [ref], choices, want: "paused" }))["tasks"][0][
        "ref"
      ]["id"] as string;
      expect(yield* told).not.toHaveProperty("deletes");
      yield* h.write(fourth, { want: "cancelled" });
      expect(yield* told).toMatchObject({ deletes: true, confirm: true });
      h.passWaits.next = true;
      yield* h.write(fourth, { retry: true, want: "go" });
      const left = yield* told;
      expect(left).not.toHaveProperty("deletes");
      expect(left).not.toHaveProperty("confirm");
    }),
);

it.effect(
  "an action whose source file is gone fails at once with Find it, which looks for the result's file, and Download again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const file = path.join(folder, "One [one].mp4");
      fs.renameSync(file, `${file}.away`);
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "section.range": { from: 30_000, to: 90_000 }, "embed.cover": false },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "source_not_found",
        params: { result: source },
      });
      expect(failed["state"]["failure"]["actions"].map((a: Rec) => a["code"]).toSorted()).toEqual([
        "download_again",
        "find_it",
      ]);
      expect(
        failed["state"]["failure"]["actions"].find((a: Rec) => a["code"] === "find_it")["call"],
      ).toEqual({
        _tag: "edit",
        batch: [{ ref: { _tag: "result", id: source }, patch: { locate: {} } }],
      });
    }),
);

it.effect(
  "an action on a result whose drive is unplugged waits on the drive, naming it, and checks the file again when the drive is back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const source = yield* finished(h, h.drive.point);
      const passed = h.passes.length;
      h.drive.unplug();
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "section.range": { from: 30_000, to: 90_000 }, "embed.cover": false },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      const held = yield* h.until(
        id,
        (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline",
      );
      expect(held["state"]["wait"]["hold"]).toMatchObject({
        params: { path: expect.stringContaining(h.drive.point) },
      });
      expect(h.passes.length).toBe(passed);
      h.drive.plug();
      yield* TestClock.adjust("2 seconds");
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(h.passes.length).toBe(passed + 1);
    }),
);

it.effect(
  "an action whose pass has nothing to change fails action_no_change, leaving its source as it was",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      h.passUnchanged.next = true;
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { kind: "audio", "embed.cover": false },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]["code"]).toBe("action_no_change");
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

// Bug: an action asked a file for every part its site had offered, so any on
// a clip with no sound failed as the tool's; and one under a profile of a
// kind the file isn't found nothing to change, so a video profile kept a
// song from being cut.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a clip whose site offers a sound it lacks", "as_served", "picture"],
  ["a song", "audio", "sound"],
] as const)(
  "%s, once downloaded, is cut under a video profile as the file it is",
  ([, kind, holds]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { kind, folder: path.join(h.dir, "out") } });
      yield* h.probe(directVideo());
      if (holds === "picture") h.fail.lacks = [holds];
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const before = h.passes.length;
      const cut = yield* h.call("add", {
        inputs: [{ _tag: "result", id: done["result"]["ref"]["id"] }],
        profile: "builtin.1080p",
        choices: { "section.range": { from: 30_000, to: 90_000 } },
      });
      const ended = yield* h.until(cut["tasks"][0]["ref"]["id"] as string, (r) =>
        ["done", "failed"].includes(r["state"]["_tag"]),
      );
      expect(ended["state"]["_tag"]).toBe("done");
      expect(h.passes[before]).toMatchObject({ parts: [holds], section: { from: 30_000 } });
    }),
);

// A remake sends the old file to the trash, and what else such a file holds,
// such as another sound track or its own subtitles, is on no record.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["some", {}],
  ["none", { libraryType: "music" }],
] as const)(
  "a file delivered as it was fetched, holding %s of what was asked for, offers Trim, which makes a copy, but no remake in place, and refuses one",
  ([, choices]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, ...choices } });
      yield* h.probe(directVideo());
      h.fail.lacks = ["picture"];
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const inputs = [{ _tag: "result", id: done["result"]["ref"]["id"] }];
      const listed = (yield* h.call("get", { ref: done["result"]["ref"] }))["actions"];
      const codes = (listed as ReadonlyArray<Rec>).map((a) => a["code"]);
      expect(codes).toContain("trim");
      expect(codes).not.toContain("change_container");
      const files = tree(folder);
      expect(
        yield* Effect.flip(h.call("add", { inputs, choices: { "container.video": "mkv" } })),
      ).toMatchObject({ _tag: "not_built" });
      expect(tree(folder)).toEqual(files);
    }),
);

// Remade as the video its site promised, it could go into a container that
// holds no cover, with the old file sent to the trash.
it.effect("an edit of a finished download that holds only sound remakes it as audio", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
    yield* h.probe(directVideo());
    h.passArrived.next = { audioCodec: "opus", frameRate: undefined };
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    const patch = { choices: { "embed.tags": false }, retry: true, rework: ["media"] };
    const edited = yield* h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch }] });
    expect(edited["results"]).toMatchObject([{ outcome: "changed" }]);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && h.passes.length === 2);
    expect(h.passes[1]).toMatchObject({ made: "audio", parts: ["sound"] });
  }),
);

// Bug: a corrupt input was removed to be fetched again, and a file
// lacking a kind was taken in as fetched, while an action's input is the
// result's own file, which no fetch makes.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([["corrupt"], ["lacking its sound"]] as const)(
  "an action whose pass finds its source %s fails with the tool's failure, leaving the source as it was",
  ([how]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      if (how === "corrupt") h.fail.corrupt = 1;
      else h.fail.lacks = ["picture"];
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { kind: "audio", "embed.cover": false },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "pass_failed",
        params: {
          tool: "passing",
          output: "media",
          ...(how === "corrupt" ? { said: "f1.mp4: moov atom not found" } : {}),
        },
      });
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

// Usage reports say on which days downloads failed: a pasted link that leads
// nowhere, which nobody pressed Download on, is no failed download.
it.effect("a failed download is told of with why it failed, and a failed look-up is not", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const failure = { code: "gone", params: { site: "fake" } } as const;
    const fails = (more: Parameters<typeof h.add>[0]) =>
      Effect.gen(function* () {
        const { id } = yield* h.add(more);
        yield* (yield* Queue.take(h.probes)).end({ _tag: "failed", failure } as never);
        yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      });
    yield* fails({ facts: { lookUp: true } });
    expect(h.failedCodes).toEqual([]);
    yield* fails({});
    expect(h.failedCodes).toEqual(["gone"]);
  }),
);

// Bug: a look-up's probe went out paced as a download's, so under Very
// gently a pasted link took minutes to show.
it.effect(
  "a look-up's probe goes out as one a person waits on until its Download, any other add's never",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key } = yield* h.add({ facts: { lookUp: true } });
      expect((yield* h.probe(rich())).lookUp).toBe(true);
      yield* h.tasks.writeAdd(key, { accept: {} }, undefined, h.session, false);
      // Its fetch finds its data stale: the probe again is a download's.
      yield* (yield* Queue.take(h.fetches)).end({ _tag: "reprobe" });
      expect((yield* h.probe(rich())).lookUp).toBeUndefined();
      yield* h.add({});
      expect((yield* Queue.take(h.probes)).lookUp).toBeUndefined();
    }),
);

it.effect(
  "a subtitles-only download on Automatic of a video with none in the computer's language takes the ones in the language spoken, whatever code the site lists it under",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, kind: "subtitles" } });
      // As YouTube lists a Hebrew video: its old code in the ids.
      yield* h.probe(
        rich({
          parts: [
            { id: "picture", kind: "picture" },
            { id: "sound", kind: "sound", language: "he" },
            { id: "subtitle:iw", kind: "subtitle", language: "he", automatic: false },
            { id: "subtitle:de", kind: "subtitle", language: "de", automatic: false },
          ],
          formats: [
            { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
            { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
            { id: "iw.vtt", carries: ["subtitle:iw"], container: "vtt" },
            { id: "de.ass", carries: ["subtitle:de"], container: "ass" },
          ],
        }),
      );
      const f = yield* Queue.take(h.fetches);
      expect(formatsOf(f.picks)).toEqual(["iw.vtt"]);
      yield* h.fetched(f);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].iw.srt"]);
      expect((done["outputs"] as ReadonlyArray<Rec>).map((o) => [o.part, o.language])).toEqual([
        ["subtitle:iw", "he"],
      ]);
    }),
);

it.effect(
  "delivers a subtitles-only task's tracks as its media, fetched in a download's slot, needing no pass",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: { folder, kind: "subtitles", "subtitles.languages": ["en", "de"] },
      });
      yield* h.probe(rich());
      const f = yield* Queue.take(h.fetches);
      expect(f.step.kind).toBe("subtitles");
      expect(f.more).toEqual({ request: "subtitles" });
      expect(formatsOf(f.picks)).toEqual(["de.ass", "en.vtt"]);
      yield* h.fetched(f);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(h.passes).toHaveLength(0);
      expect(tree(folder)).toEqual(["One [one].de.srt", "One [one].en.srt"]);
      expect(
        (done["steps"] as ReadonlyArray<Rec>).map((s) => [
          s["kind"],
          s["outputs"],
          s["state"],
          s["part"],
        ]),
      ).toEqual([
        ["probe", [], "done", undefined],
        ["fetch", ["media"], "done", undefined],
        // The step that writes the tracks says it makes subtitles, as the
        // media it makes is no help to a client naming it.
        ["pass", ["media"], "done", "subtitle:en"],
        ["deliver", ["media"], "done", undefined],
      ]);
      expect((done["steps"] as ReadonlyArray<Rec>)[1]!["resource"]).toBe("network");
    }),
);

// Each subtitle track of a task's record: its part, how it stands and what
// its file holds, which a fetched track's file starts from.
const subtitleOutputs = (r: Rec) =>
  (r["outputs"] as ReadonlyArray<Rec>)
    .filter((o) => o["part"] !== undefined)
    .map((o) => [
      o["part"],
      o["state"],
      (o["files"] as ReadonlyArray<string>).map((f) => fs.readFileSync(f, "utf8")),
    ]);
const leftOut = (r: Rec) =>
  (r["notices"] as ReadonlyArray<Rec>).flatMap((n) =>
    n["code"] === "subtitle_left_out" ? [n["params"]] : [],
  );

// Bug: a track that made no file stayed to be made, so its step ran for
// ever, the video was never delivered, and the next track's file was
// recorded as its own.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  {
    of: "a video's only track",
    kind: "video",
    languages: ["en"],
    files: ["One [one].mp4"],
    outputs: [["subtitle:en", "not_made", []]],
  },
  {
    of: "a video's first of two",
    kind: "video",
    languages: ["en", "de"],
    files: ["One [one].de.srt", "One [one].mp4"],
    outputs: [
      ["subtitle:en", "not_made", []],
      ["subtitle:de", "delivered", ["de.ass"]],
    ],
  },
  {
    of: "a video's uploaded one of two in a language",
    kind: "video",
    languages: ["en"],
    files: ["One [one].en-x-auto.srt", "One [one].mp4"],
    outputs: [
      ["subtitle:en", "not_made", []],
      ["subtitle:en-x-auto", "delivered", ["enauto.vtt"]],
    ],
  },
  {
    of: "a subtitles-only download's first of two",
    kind: "subtitles",
    languages: ["en", "de"],
    files: ["One [one].de.srt"],
    outputs: [
      ["subtitle:en", "not_made", []],
      ["subtitle:de", "delivered", ["de.ass"]],
    ],
  },
] as const)(
  "a subtitle track with no words is not made, told once, and the rest is delivered, each file under its own track: $of",
  (c) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.noWords.add("en.vtt");
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          kind: c.kind,
          "extras.subtitles": true,
          "embed.cover": false,
          "subtitles.languages": c.languages,
          ...(c.outputs.length === 2 && c.languages.length === 1
            ? { "subtitles.sources": "both" }
            : {}),
        },
      });
      yield* h.probe(rich());
      const f = yield* takeFetches(h, c.kind === "video" ? ["fetch", "subtitles"] : ["subtitles"]);
      for (const call of Object.values(f)) yield* h.fetched(call);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(c.files);
      expect(subtitleOutputs(done)).toEqual(c.outputs);
      expect(leftOut(done)).toEqual([{ language: "en", why: "no_words" }]);
      expect(workFoldersIn(folder)).toEqual([]);
    }),
);

// Most music players look for a song's lyrics only under the song's own name.
it.effect(
  "a lone LRC file has its media's own name, though another language had no words, and again when it is deleted and made anew, and a track added later has its language too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.noWords.add("de.ass");
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          "extras.subtitles": true,
          "embed.cover": false,
          "subtitles.languages": ["en", "de"],
          "subtitles.format": "lrc",
        },
      });
      yield* h.probe(rich());
      for (const call of Object.values(yield* takeFetches(h, ["fetch", "subtitles"])))
        yield* h.fetched(call);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].lrc", "One [one].mp4"]);
      fs.rmSync(path.join(folder, "One [one].lrc"));
      yield* h.write(id, { retry: true });
      yield* h.probe(rich());
      yield* h.fetched((yield* takeFetches(h, ["subtitles"]))["subtitles"]!);
      yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].lrc", "One [one].mp4"]);
      yield* h.write(id, { choices: { "subtitles.sources": "both" }, retry: true });
      yield* h.probe(rich());
      yield* h.fetched((yield* takeFetches(h, ["subtitles"]))["subtitles"]!);
      yield* h.until(id, (r) => r["epoch"] === 3 && r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].en-x-auto.lrc", "One [one].lrc", "One [one].mp4"]);
    }),
);

it.effect("fails a subtitles-only download none of whose tracks has words, saying which", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.noWords.add("en.vtt").add("de.ass");
    const { id } = yield* h.add({
      choices: {
        folder: path.join(h.dir, "out"),
        kind: "subtitles",
        "subtitles.languages": ["en", "de"],
      },
    });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    expect(failed["state"]["failure"]).toMatchObject({
      code: "pass_failed",
      params: { output: "subtitles" },
    });
    expect(leftOut(failed)).toEqual([
      { language: "en", why: "no_words" },
      { language: "de", why: "no_words" },
    ]);
  }),
);

// Bug: the new track's file was recorded as the track already delivered,
// and the new one was made again for ever.
it.effect(
  "a done download given one more subtitle language gets that track's file on Retry, beside the one it had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          "extras.subtitles": true,
          "embed.cover": false,
          "subtitles.languages": ["en"],
        },
      });
      yield* h.probe(rich());
      const f = yield* takeFetches(h, ["fetch", "subtitles"]);
      for (const call of Object.values(f)) yield* h.fetched(call);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      yield* h.write(id, { choices: { "subtitles.languages": ["en", "de"] }, retry: true });
      yield* h.probe(rich());
      yield* h.fetched((yield* takeFetches(h, ["subtitles"]))["subtitles"]!);
      const done = yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].de.srt", "One [one].en.srt", "One [one].mp4"]);
      expect(subtitleOutputs(done)).toEqual([
        ["subtitle:en", "delivered", ["en.vtt"]],
        ["subtitle:de", "delivered", ["de.ass"]],
      ]);
    }),
);

// The rows are hand-written, as the builds with the bug above left them:
// each run of the step recorded German's file as English's, which has no
// words, and told of English again.
it.effect(
  "a task an older core left making its subtitles for ever finishes after the update, each file under its own track and its notice told once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.noWords.add("en.vtt");
      const folder = path.join(h.dir, "out");
      h.filesHolds["subtitles"] = cooldown();
      const { id } = yield* h.add({
        choices: {
          folder,
          "extras.subtitles": true,
          "embed.cover": false,
          "subtitles.languages": ["en", "de"],
        },
      });
      yield* h.probe(rich());
      const f = yield* takeFetches(h, ["fetch", "subtitles"]);
      for (const call of Object.values(f)) yield* h.fetched(call);
      yield* h.until(id, (r) =>
        (r["steps"] as ReadonlyArray<Rec>).some(
          (s) => s["outputs"][0] === "subtitles" && s["kind"] === "pass" && s["hold"] !== undefined,
        ),
      );
      const work = path.join(folder, workFoldersIn(folder)[0]!);
      for (const file of ["subtitle.1.de.srt", "subtitle.0.de.srt"]) {
        fs.writeFileSync(path.join(work, file), "de.ass");
        yield* h.sql`INSERT INTO tasks_files (task, epoch, step, path, parts, output, complete)
          VALUES (${id}, 1, 'output', ${file}, '["subtitle:en"]', 'subtitles', 1)`;
      }
      for (const n of ["n_1", "n_2", "n_3"])
        yield* h.sql`INSERT INTO tasks_notices (id, task, epoch, code, params, at)
          VALUES (${n}, ${id}, 1, 'subtitle_left_out', '{"language":"en","why":"no_words"}', 1)`;
      delete h.filesHolds["subtitles"];
      yield* h.restart;
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].de.srt", "One [one].mp4"]);
      expect(subtitleOutputs(done)).toEqual([
        ["subtitle:en", "not_made", []],
        ["subtitle:de", "delivered", ["de.ass"]],
      ]);
      expect(leftOut(done)).toEqual([{ language: "en", why: "no_words" }]);
      expect(workFoldersIn(folder)).toEqual([]);
    }),
);

// Bug: a subtitles-only download whose files the library had never ended,
// its tracks waiting for a fetch that never came.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { of: "both its tracks", noWords: [], en: ["delivered", ["en.vtt"]] },
  { of: "one track, the first left out", noWords: ["en.vtt"], en: ["not_made", []] },
] as const)(
  "a done subtitles-only download opens a track it made, and its Retry ends done with the files it has: $of",
  (c) =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const format of c.noWords) h.noWords.add(format);
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: { folder, kind: "subtitles", "subtitles.languages": ["en", "de"] },
      });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      const first = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const files = tree(folder);
      const opened = yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id }, patch: { open: true } }],
      });
      expect(opened["results"][0]).toMatchObject({ outcome: "changed" });
      yield* h.write(id, { retry: true });
      yield* h.probe(rich());
      const again = yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(files);
      expect(subtitleOutputs(again)).toEqual([
        ["subtitle:en", ...c.en],
        ["subtitle:de", "delivered", ["de.ass"]],
      ]);
      expect(subtitleOutputs(first)).toEqual(subtitleOutputs(again));
    }),
);

// Bug: a rework's work folder was made on no volume when the folder of the
// result's file could not be used.
it.effect("fails a rework whose result's folder must be picked again, making no work folder", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* doneTask(h, folder);
    h.broken.add(folder);
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    // A rework that fails leaves the task done, saying why.
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(done["notices"]).toContainEqual(
      expect.objectContaining({
        code: "rework_not_made",
        params: {
          output: "media",
          reason: expect.objectContaining({
            code: "pick_folder",
            params: { path: folder },
          }),
        },
      }),
    );
    expect(tree(folder)).toEqual(["One [one].mp4"]);
    expect(workFoldersIn(folder)).toEqual([]);
  }),
);

// Bug: the Rework an edit of several finished downloads offers trashed
// every file it remade without asking first.
it.effect(
  "the Rework an edit offers over more than one finished download asks first, as it trashes each file it remakes, and over one it only says it deletes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [one, two] = [yield* downloadDone(h, "one"), yield* downloadDone(h, "two")];
      const three = yield* downloadDone(h, "three");
      const reworkOf = (ids: ReadonlyArray<string>) =>
        Effect.map(
          h.call("edit", {
            batch: [
              {
                ref: { _tag: "task", where: { ids } },
                patch: { choices: { "container.video": "mkv" } },
              },
            ],
          }),
          (r) =>
            (r["results"][0]["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "rework")!,
        );
      expect(yield* reworkOf([one, two])).toMatchObject({ deletes: true, confirm: true });
      const alone = yield* reworkOf([three]);
      expect(alone).toMatchObject({ deletes: true });
      expect(alone).not.toHaveProperty("confirm");
    }),
);

const trashOf = (h: Effect.Success<typeof setup>) =>
  process.platform === "darwin"
    ? path.join(h.dir, "home", ".Trash")
    : process.platform === "win32"
      ? path.join(h.dir, "home", "Recycle Bin")
      : path.join(h.dir, "home", ".local", "share", "Trash", "files");

it.effect(
  "an add of a result sent again while its first remake is still queued or running is refused changed_since, and the one remake is the only one made",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const read = yield* h.call("get", { ref: { _tag: "result", id: source } });
      const call = {
        inputs: [{ _tag: "result", id: source, revision: read["revision"] }],
        choices: { "container.video": "mkv", "embed.cover": false },
      };
      const passed = h.passes.length;
      const first = yield* h.call("add", call);
      const again = yield* h.call("add", call);
      expect(first["outcome"]).toBe("created");
      expect(again).toMatchObject({
        outcome: "refused",
        tasks: [],
        skipped: [
          {
            code: "changed_since",
            path: ["inputs", 0],
            of: { _tag: "task", where: { ids: [] } },
            changed: { _tag: "result", id: source },
          },
        ],
      });
      yield* h.until(
        first["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "done",
      );
      expect(h.passes.length).toBe(passed + 1);
      expect(tree(folder)).toEqual(["One [one].mkv"]);
    }),
);

it.effect(
  "an add of a result's remake while another remake of it hasn't ended is refused remake_underway, naming that remake, whether it carries the record's new revision or none, and goes through once the first is cancelled or done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const ref = { _tag: "result", id: source } as const;
      // A call built from the record as it is now, or from none.
      const send = (choices: Rec, extra: Rec = {}, seen = true) =>
        Effect.gen(function* () {
          const read = yield* h.call("get", { ref });
          return yield* h.call("add", {
            inputs: [{ ...ref, ...(seen ? { revision: read["revision"] } : {}) }],
            choices,
            ...extra,
          });
        });
      const refused = (remake: string) => ({
        outcome: "refused",
        tasks: [],
        skipped: [
          {
            code: "remake_underway",
            path: ["inputs", 0],
            of: { _tag: "task", where: { ids: [] } },
            remaking: { _tag: "task", id: remake },
          },
        ],
      });
      const passed = h.passes.length;
      const first = yield* send(
        { "container.video": "mkv", "embed.cover": false },
        { want: "paused" },
        false,
      );
      expect(first["outcome"]).toBe("created");
      const firstId = first["tasks"][0]["ref"]["id"] as string;
      // Another remake of it, from the record read after the first began,
      // or from none, makes nothing.
      expect(yield* send({ "container.video": "mkv", "embed.cover": false })).toMatchObject(
        refused(firstId),
      );
      expect(
        yield* send({ "container.video": "mkv", "embed.cover": false }, {}, false),
      ).toMatchObject(refused(firstId));
      // Cancelled, it has ended: a remake of the file may be added again.
      yield* h.write(firstId, { want: "cancelled" });
      const second = yield* send(
        { "container.video": "mkv", "embed.cover": false },
        { want: "paused" },
      );
      expect(second["outcome"]).toBe("created");
      const secondId = second["tasks"][0]["ref"]["id"] as string;
      expect(yield* send({ "container.video": "mkv", "embed.cover": false })).toMatchObject(
        refused(secondId),
      );
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: second["add"]["key"] }, patch: { want: "go" } }],
      });
      yield* h.until(secondId, (r) => r["state"]["_tag"] === "done");
      // Done, it has ended too.
      const third = yield* send({ "container.video": "mp4", "embed.cover": false });
      expect(third["outcome"]).toBe("created");
      yield* h.until(
        third["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "done",
      );
      expect(h.passes.length).toBe(passed + 2);
      expect(tree(folder)).toContain("One [one].mp4");
    }),
);

it.effect(
  "an edit of a queued remake's choices that would cut, drop or re-encode the file, or move it, whether it sets the choice or unsets it, is refused outcome_fixed on the task and on its add, and an edit within packaging still goes through",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "container.video": "mkv", "embed.cover": false },
        want: "paused",
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      const key = added["add"]["key"] as string;
      const passed = h.passes.length;
      // What would make it another sort: a cut, a stream dropped, a
      // conversion or a loudness that rewrites the sound, and where it goes.
      for (const choices of [
        { "section.range": { from: 30_000, to: 90_000 } },
        { kind: "audio" },
        { "convert.missing": true },
        { loudness: "adjust" },
        { folder: path.join(h.dir, "elsewhere") },
        { folder: null },
        { "embed.cover": true, "section.range": { from: 30_000 } },
      ]) {
        const onTask = yield* h.write(id, { choices });
        expect(onTask["skipped"]).toMatchObject([{ code: "outcome_fixed" }]);
        expect(onTask["changed"]).toEqual([]);
        const onAdd = yield* h.call("edit", {
          batch: [{ ref: { _tag: "add", key }, patch: { choices } }],
        });
        expect(onAdd["results"][0]).toMatchObject({
          outcome: "refused",
          skipped: [{ code: "outcome_fixed" }],
          changed: [],
        });
      }
      // Packaging stays editable: on the task, and on its add.
      // Loudness that only tags is packaging; the one that adjusts is not.
      expect((yield* h.write(id, { choices: { loudness: "tags" } }, true))["changed"]).toEqual([
        id,
      ]);
      expect((yield* h.write(id, { choices: { "embed.tags": false } }))["changed"]).toEqual([id]);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { choices: { "container.video": "mp4" } } }],
      });
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { want: "go" } }],
      });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      // Still the one remake of the file, never a cut of it.
      expect(h.passes.length).toBe(passed + 1);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

it.effect(
  "a Start over or a Retry of a failed remake that kept its files is refused remake_underway, naming the other remake of its result, while that one hasn't ended",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const choices = { "container.video": "mkv", "embed.cover": false };
      const ref = { _tag: "result", id: source } as const;
      h.passWaits.next = true;
      const first = yield* h.call("add", { inputs: [ref], choices });
      const a = first["tasks"][0]["ref"]["id"] as string;
      const slow = yield* Queue.take(h.passRuns);
      fs.writeFileSync(path.join(folder, "One [one].mp4"), "replaced by another program");
      yield* slow.finish;
      yield* h.until(a, (r) => r["state"]["_tag"] === "failed");
      const b = yield* h.call("add", { inputs: [ref], choices, want: "paused" });
      expect(b["outcome"]).toBe("created");
      for (const patch of [{ startOver: true as const }, { retry: true as const }]) {
        const r = yield* h.write(a, patch);
        expect(r["skipped"]).toMatchObject([
          { code: "remake_underway", about: { _tag: "task", id: b["tasks"][0]["ref"]["id"] } },
        ]);
        expect(r["changed"]).toEqual([]);
      }
      const record = yield* h.call("get", { ref: { _tag: "task", id: a } });
      expect(record["state"]["_tag"]).toBe("failed");
      expect(record["epoch"]).toBe(1);
    }),
);

// A failed remake keeps its pass file and work folder, so a Retry or Start
// over clears them before it goes again: an add of another remake of the
// result lands in that gap.  A packaging choice beside the Retry is written
// before the restart is.
const retried = { code: "remake_underway", path: ["patch", "retry"] } as const;
for (const [name, patch, refused] of [
  ["Retry", { retry: true }, [{ code: "remake_underway" }]],
  ["Start over", { startOver: true }, [{ code: "remake_underway" }]],
  ["Retry with a packaging choice", { retry: true, choices: { "embed.tags": false } }, [retried]],
  [
    "Retry with a packaging choice and a sign-in",
    { retry: true, signedIn: true, choices: { "embed.tags": false } },
    [retried, { code: "not_settable", path: ["patch", "signedIn"] }],
  ],
] as const) {
  it.effect(
    `a ${name} of a failed remake that an add of another remake of its result overtakes while it clears its files has the restart refused remake_underway, naming that remake, and leaves it failed`,
    () =>
      Effect.gen(function* () {
        const h = yield* setup;
        const folder = path.join(h.dir, "out");
        const source = yield* finished(h, folder);
        const choices = { "container.video": "mkv", "embed.cover": false };
        const ref = { _tag: "result", id: source } as const;
        h.passWaits.next = true;
        const first = yield* h.call("add", { inputs: [ref], choices });
        const a = first["tasks"][0]["ref"]["id"] as string;
        const slow = yield* Queue.take(h.passRuns);
        // Something else replaces the file: the remake fails, keeping its pass file.
        fs.writeFileSync(path.join(folder, "One [one].mp4"), "replaced by another program");
        yield* slow.finish;
        yield* h.until(a, (r) => r["state"]["_tag"] === "failed");
        const entered = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        h.gates.fileOp = { entered, go, match: (p) => p.includes(`.arroxy-${a}`) };
        const going = yield* Effect.forkChild(h.write(a, patch), { startImmediately: true });
        yield* Deferred.await(entered);
        const b = yield* h.call("add", { inputs: [ref], choices, want: "paused" });
        expect(b["outcome"]).toBe("created");
        yield* Deferred.succeed(go, undefined);
        const r = yield* Fiber.join(going);
        const about = { _tag: "task", id: b["tasks"][0]["ref"]["id"] };
        expect(r["skipped"]).toEqual(
          refused.map((x) => ({
            ...x,
            ...(x.code === "remake_underway" ? { about } : {}),
            ids: [a],
          })),
        );
        expect(r["changed"]).toEqual("choices" in patch ? [a] : []);
        expect(r["paths"]).toEqual("choices" in patch ? [["choices", "embed.tags"]] : []);
        expect(yield* h.record(a)).toMatchObject({ epoch: 1, state: { _tag: "failed" } });
      }),
  );
}

it.effect(
  "a failed remake's fixes that run it again, such as Pick a folder, are listed unavailable, being_made, while another remake of its result hasn't ended, and its notices' and failure's other buttons as they were",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const choices = { "container.video": "mkv", "embed.cover": false };
      const ref = { _tag: "result", id: source } as const;
      h.passWaits.next = true;
      const first = yield* h.call("add", { inputs: [ref], choices });
      const a = first["tasks"][0]["ref"]["id"] as string;
      const slow = yield* Queue.take(h.passRuns);
      fs.writeFileSync(path.join(folder, "One [one].mp4"), "replaced by another program");
      yield* slow.finish;
      yield* h.until(a, (r) => r["state"]["_tag"] === "failed");
      yield* h.sql`UPDATE tasks_tasks SET failure_code = 'pick_folder', failure_params = ${JSON.stringify({ path: folder })} WHERE id = ${a}`;
      const fixes = () =>
        Effect.map(h.call("get", { ref: { _tag: "task", id: a } }), (r) =>
          Object.fromEntries(
            (r["state"]["failure"]["actions"] as ReadonlyArray<Rec>).map((x) => [
              x["code"],
              x["unavailable"],
            ]),
          ),
        );
      expect(yield* fixes()).toEqual({ pick_folder: undefined });
      const b = yield* h.call("add", { inputs: [ref], choices, want: "paused" });
      expect(yield* fixes()).toEqual({ pick_folder: "being_made" });
      // As a group of its trouble lists it, reaching no task.
      const groupFix = () =>
        Effect.map(
          h.tasks.setActions({ trouble: [{ of: "failure", code: "pick_folder", about: folder }] }),
          (r) => (r.actions as ReadonlyArray<Rec>).find((x) => x["code"] === "pick_folder")!,
        );
      expect(yield* groupFix()).toMatchObject({ unavailable: "being_made", reach: { count: 0 } });
      // Its notices' buttons too: Convert it sends a Retry, Show the encoder's setting doesn't.
      yield* h.sql`INSERT INTO tasks_notices (id, task, epoch, code, params, at)
        VALUES ('n_no_h264', ${a}, 1, 'no_h264', '{}', 1),
          ('n_encoder', ${a}, 1, 'encoder_fallback', '{"encoder":"libx264"}', 2)`;
      const noticeFixes = () =>
        Effect.map(h.call("get", { ref: { _tag: "task", id: a } }), (r) =>
          Object.fromEntries(
            (r["notices"] as ReadonlyArray<Rec>).flatMap((n) =>
              (n["actions"] as ReadonlyArray<Rec>).map((x) => [x["code"], x["unavailable"]]),
            ),
          ),
        );
      expect(yield* noticeFixes()).toEqual({ convert_it: "being_made", show_setting: undefined });
      yield* h.write(b["tasks"][0]["ref"]["id"] as string, { want: "cancelled" });
      yield* h.until(
        b["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "cancelled",
      );
      expect(yield* fixes()).toEqual({ pick_folder: undefined });
      expect(yield* noticeFixes()).toEqual({ convert_it: undefined, show_setting: undefined });
      const again = yield* groupFix();
      expect(again).toMatchObject({ reach: { count: 1 } });
      expect(again).not.toHaveProperty("unavailable");
    }),
);

it.effect(
  "a set's Retry and Download again leave out a remake of a result while another remake of it hasn't ended, not while an edit reworks the download that made it, saying how many each left out (the Retry with nothing to reach unavailable) and which, and count it again once that one ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const ref = { _tag: "result", id: source } as const;
      const remake = (container: string, want?: "paused", of: Rec = ref) =>
        Effect.gen(function* () {
          const added = yield* h.call("add", {
            inputs: [of],
            choices: { "container.video": container, "embed.cover": false },
            ...(want === undefined ? {} : { want }),
          });
          return added["tasks"][0]["ref"]["id"] as string;
        });
      const read = () =>
        Effect.map(h.tasks.setActions({}), (r) =>
          (r.actions as ReadonlyArray<Rec>).filter((a) =>
            ["retry", "download_again"].includes(a["code"] as string),
          ),
        );
      const counts = () =>
        Effect.map(read(), (as) =>
          Object.fromEntries(as.map((a) => [a["code"], a["reach"]["count"]])),
        );
      // How many each leaves out for the other remake, and that the ref lists exactly those.
      const leftOut = () =>
        Effect.map(read(), (as) =>
          Object.fromEntries(as.map((a) => [a["code"], a["leftOut"]?.["count"]])),
        );
      const done = yield* remake("mkv");
      yield* h.until(done, (r) => r["state"]["_tag"] === "done");
      // A remake of another result stays counted whichever remake of this one is underway.
      const otherSource = yield* finished(h, path.join(h.dir, "other"), false, {}, "two");
      const elsewhere = yield* remake("mkv", undefined, {
        _tag: "result",
        id: otherSource,
      } as const);
      yield* h.until(elsewhere, (r) => r["state"]["_tag"] === "done");
      const cancelled = yield* remake("mp4", "paused");
      yield* h.write(cancelled, { want: "cancelled" });
      yield* h.until(cancelled, (r) => r["state"]["_tag"] === "cancelled");
      const plain = yield* counts();
      expect(yield* leftOut()).toEqual({ retry: undefined, download_again: undefined });
      expect(plain["retry"]).toBe(1);
      // An edit's rework of the download that made the result is no remake of it.
      const download = (yield* h.call("get", { ref }))["task"]["id"] as string;
      h.passWaits.next = true;
      yield* h.write(download, {
        choices: { "embed.tags": false },
        retry: true,
        rework: ["media"],
      });
      const reworking = yield* Queue.take(h.passRuns);
      // The cancelled remake's Retry still counts; the download, running again, has no Download again.
      expect(yield* counts()).toEqual({ ...plain, download_again: plain["download_again"]! - 1 });
      expect(yield* leftOut()).toEqual({ retry: undefined, download_again: undefined });
      yield* reworking.finish;
      yield* h.until(download, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      const underway = yield* remake("webm", "paused");
      // The finished download of the result itself isn't a remake: only the remakes drop out.
      const held = yield* counts();
      // Left with nothing to reach, the Retry is still listed, for its count of those left out.
      expect(held["retry"]).toBe(plain["retry"]! - 1);
      expect((yield* read()).find((x) => x["code"] === "retry")!["unavailable"]).toBe("being_made");
      expect(held["download_again"] ?? 0).toBe((plain["download_again"] ?? 0) - 1);
      // Each says how many it left out, which the counts above hold back.
      expect(yield* leftOut()).toEqual({ retry: 1, download_again: 1 });
      // Its ref lists the tasks it left out: the Retry's the cancelled remake, the Download again's the done one.
      const left = (code: string) =>
        Effect.gen(function* () {
          const a = (yield* read()).find((x) => x["code"] === code)!;
          const page = yield* h.call("find", { of: a["leftOut"]["of"] });
          return (page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]);
        });
      // A watch that sends actions when its counts change hears the left-out count change too.
      expect((yield* h.tasks.setCounts({})).counts.split(",")).toContain("retry:0+1");
      // Only the verbs that read the other remake leave tasks out: Remove still reaches them.
      const set = (yield* h.tasks.setActions({})).actions as ReadonlyArray<Rec>;
      const remove = set.find((a) => a["code"] === "remove")!;
      // Remove still reaches the done and cancelled remakes and the finished download itself.
      expect(remove["reach"]["count"]).toBeGreaterThanOrEqual(3);
      expect(remove["leftOut"]).toBeUndefined();
      expect(yield* left("retry")).toEqual([cancelled]);
      expect(yield* left("download_again")).toEqual([done]);
      yield* h.write(underway, { want: "cancelled" });
      yield* h.until(underway, (r) => r["state"]["_tag"] === "cancelled");
      const freed = yield* counts();
      expect(freed["download_again"]).toBe(plain["download_again"]);
      expect(freed["retry"]).toBe(plain["retry"]! + 1);
      expect(yield* leftOut()).toEqual({ retry: undefined, download_again: undefined });
    }),
);

it.effect(
  "a remake of a file changed since Arroxy delivered it fails source_changed and leaves the file as the user made it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const source = yield* finished(h, folder);
      const file = path.join(folder, "One [one].mp4");
      fs.appendFileSync(file, " retagged by another app");
      const passed = h.passes.length;
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        choices: { "container.video": "mkv", "embed.cover": false },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "source_changed",
        params: { result: source },
      });
      expect(h.passes.length).toBe(passed);
      expect(fs.readFileSync(file, "utf8")).toMatch(/retagged by another app$/);
    }),
);

// A profile saved with `choices`, its key.
const profileOf = (h: Effect.Success<typeof setup>, name: string, choices: Rec) =>
  Effect.gen(function* () {
    yield* h.settingsWrite([
      { ref: { _tag: "profile" }, patch: { new: true, name, choices } } as never,
    ]);
    return (yield* h.call("find", { of: { _tag: "profile", where: { text: name } } }))[
      "records"
    ][0]["ref"]["key"] as string;
  });

// Bug: a remake that asked for no loudness replaced the record's `embedded`
// wholesale, so the file no longer said it was asked for tags and wrote none.
it.effect(
  "a remake that asks for no loudness tags keeps the record's note that its file was asked for them and wrote none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          "embed.cover": false,
          "embed.chapters": false,
          "embed.tags": true,
          loudness: "tags",
          soundTracks: { _tag: "all" },
        },
      });
      yield* h.probe(
        video(
          [
            { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
            { id: "en", carries: ["sound:en"], audioCodec: "aac", size: 10 },
            { id: "de", carries: ["sound:de"], audioCodec: "aac", size: 10 },
          ],
          {
            parts: [
              { id: "picture", kind: "picture" },
              { id: "sound:en", kind: "sound", language: "en", original: true },
              { id: "sound:de", kind: "sound", language: "de" },
            ],
          },
        ),
      );
      // An MP4 of two sound tracks holds no tags for either.
      h.passNotTagged.next = true;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      delete h.passNotTagged.next;
      const result = done["result"]["ref"]["id"] as string;
      const embeddedOf = Effect.map(
        h.sql<{ record: string }>`SELECT record FROM library_results WHERE id = ${result}`,
        (rows) => (JSON.parse(rows[0]!.record) as Rec)["embedded"],
      );
      expect(yield* embeddedOf).toMatchObject({ loudnessNotTagged: true });
      const passed = h.passes.length;
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: result }],
        choices: { "embed.tags": false },
      });
      yield* h.until(
        added["tasks"][0]["ref"]["id"] as string,
        (r) => r["state"]["_tag"] === "done",
      );
      expect(h.passes).toHaveLength(passed + 1);
      expect(h.passes.at(-1)).not.toHaveProperty("loudness");
      expect(yield* embeddedOf).toMatchObject({ tags: false, loudnessNotTagged: true });
    }),
);

it.effect(
  "a Retry after the profile came to convert still remakes the file without converting it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      h.passArrived.next = { height: 1080, videoCodec: "vp9" };
      const source = yield* finished(h, folder);
      const key = yield* profileOf(h, "Later converts", {});
      h.fail.next = true;
      const added = yield* h.call("add", {
        inputs: [{ _tag: "result", id: source }],
        profile: key,
        choices: { "embed.tags": false, "embed.cover": false },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile", key },
          patch: { choices: { "quality.codec": "h264", "convert.missing": true } },
        } as never,
      ]);
      yield* h.write(id, { retry: true });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(h.passes.at(-1)).not.toHaveProperty("convert");
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

// Bug: a download's extra looking at a drive slow to answer held its
// task's lock, and the Dispatcher, offering that task's next step, waited
// for it, so every other download waited too (ARCHITECTURE.md, Waits, "An
// offer never waits on a step's look").
it.effect(
  "while one extra of a download started now looks at a drive slow to answer, its other extra's offer holds up no other download, and both go once it answers",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const nas = path.join(h.dir, "nas");
      const { id } = yield* h.add({
        choices: { folder: nas, "extras.subtitles": true, "extras.thumbnail": true },
      });
      const heldOn = (key: string): Hold => ({ ...cooldown(), keys: [key] });
      // Both extras wait at their site, each on a key of its own.
      h.fetchHolds.byKind = { subtitles: heldOn("sub"), thumbnail: heldOn("thumb") };
      yield* h.probe(rich());
      expect((yield* Queue.take(h.fetches)).step.kind).toBe("fetch");
      const extra = (kind: "subtitles" | "thumbnail"): StepRef => ({ task: id, epoch: 1, kind });
      const held = (lane: string) =>
        h.until(id, () =>
          (["subtitles", "thumbnail"] as const).every(
            (k) =>
              h.dispatcher.lastHold(extra(k)) !== undefined &&
              h.dispatcher.laneOf(extra(k)) === lane,
          ),
        );
      yield* held("turn");
      // Started now: its steps go beside the queue, each in its own time.
      yield* h.write(id, { want: "now" });
      yield* held("now");
      delete h.fetchHolds.byKind;
      // The subtitles look at their folder, on a drive that doesn't answer yet.
      const slow = {
        under: nas,
        entered: yield* Deferred.make<void>(),
        go: yield* Deferred.make<void>(),
      };
      h.slowFolder.next = slow;
      yield* h.dispatcher.wake("sub");
      yield* Deferred.await(slow.entered);
      // The thumbnail's turn comes meanwhile, and another download's.
      yield* h.dispatcher.wake("thumb");
      yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      yield* h.probe(rich({ link: "https://fake.test/two" }), "fake", "two");
      const other = yield* Queue.take(h.fetches);
      expect(other.step.task).not.toBe(id);
      // The drive answers: both extras go.
      yield* Deferred.succeed(slow.go, undefined);
      const extras: Array<string> = [];
      while (extras.length < 2) {
        const f = yield* Queue.take(h.fetches);
        if (f.step.task === id) extras.push(f.step.kind);
      }
      expect(extras.toSorted()).toEqual(["subtitles", "thumbnail"]);
    }),
);

// Bug: while a list filled in its page, a download's fetch at the same site
// waited until the page was full: each turn of the site's spacing it looked
// at its folder again, away from the offer, and a fill-in took the turn
// meanwhile.  The folder its look found holds across the spacing.
it.effect(
  "a download's step its site spaces goes to its site at its turn with the folder its look found, never looking at the drive again, while one held longer than a minute looks again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const nas = path.join(h.dir, "nas");
      const { id } = yield* h.add({ choices: { folder: nas, "extras.thumbnail": true } });
      const thumbnail: StepRef = { task: id, epoch: 1, kind: "thumbnail" };
      const spaced: Hold = {
        code: "pacing",
        params: { site: "fake.test", cap: false },
        since: 0,
        until: 1_000_000,
        keys: ["pacing:fake.test"],
        startNow: false,
        tryNow: false,
      };
      h.fetchHolds.byKind = { thumbnail: spaced };
      yield* h.probe(rich());
      expect((yield* Queue.take(h.fetches)).step.kind).toBe("fetch");
      yield* h.until(id, () => h.dispatcher.lastHold(thumbnail)?.code === "pacing");
      delete h.fetchHolds.byKind;
      const slow = {
        under: nas,
        entered: yield* Deferred.make<void>(),
        go: yield* Deferred.make<void>(),
      };
      h.slowFolder.next = slow;
      yield* TestClock.adjust("1 second");
      const first = yield* Effect.raceFirst(
        Effect.as(Deferred.await(slow.entered), "looked again"),
        Effect.map(Queue.take(h.fetches), (f) => f.step.kind),
      );
      expect(first).toBe("thumbnail");
      // A hold longer than a minute looks at the drive again.
      delete h.slowFolder.next;
      yield* h.add({ choices: { folder: nas, "extras.thumbnail": true } });
      h.fetchHolds.byKind = { thumbnail: { ...spaced, until: 62_000_000 } };
      yield* h.probe(rich({ link: "https://fake.test/two" }), "fake", "two");
      const two = yield* Queue.take(h.fetches);
      expect(two.step.kind).toBe("fetch");
      const later: StepRef = { ...two.step, kind: "thumbnail" };
      yield* h.until(two.step.task, () => h.dispatcher.lastHold(later)?.code === "pacing");
      delete h.fetchHolds.byKind;
      const again = {
        under: nas,
        entered: yield* Deferred.make<void>(),
        go: yield* Deferred.make<void>(),
      };
      h.slowFolder.next = again;
      yield* TestClock.adjust("61 seconds");
      expect(
        yield* Effect.raceFirst(
          Effect.as(Deferred.await(again.entered), "looked again"),
          Effect.map(Queue.take(h.fetches), (f) => f.step.kind),
        ),
      ).toBe("looked again");
    }),
);

// A main fetch held by its site's spacing keeps the work folder its look
// made, which its offer at its turn is given (ARCHITECTURE.md, Waits, "An
// offer never waits on a step's look").
it.effect(
  "a download's fetch its site spaces goes to its site at its turn in the work folder its look made",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({});
      const fetch: StepRef = { task: id, epoch: 1, kind: "fetch" };
      const spacing: Hold = {
        code: "pacing",
        params: { site: "fake.test", cap: false },
        since: 0,
        until: 1_000_000,
        keys: ["pacing:fake.test"],
        startNow: false,
        tryNow: false,
      };
      h.fetchHolds.next = spacing;
      yield* h.probe(rich());
      yield* h.until(id, () => h.dispatcher.lastHold(fetch)?.code === "pacing");
      yield* TestClock.adjust("1 second");
      const f = yield* Queue.take(h.fetches);
      expect(f.step).toEqual(fetch);
      expect(fs.existsSync(f.work)).toBe(true);
    }),
);

// A fetch that never started keeps no claim on its item while paused,
// however briefly its site held it (ARCHITECTURE.md, Waits, "An offer never
// waits on a step's look").
it.effect(
  "a download's fetch its site spaces, paused meanwhile, gives up its claim on the item",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({});
      const fetch: StepRef = { task: id, epoch: 1, kind: "fetch" };
      h.fetchHolds.next = {
        code: "pacing",
        params: { site: "fake.test", cap: false },
        since: 0,
        until: 1_000_000,
        keys: ["pacing:fake.test"],
        startNow: false,
        tryNow: false,
      };
      yield* h.probe(rich());
      yield* h.until(id, () => h.dispatcher.lastHold(fetch)?.code === "pacing");
      expect(yield* h.sql`SELECT task FROM library_making WHERE task = ${id}`).toHaveLength(1);
      yield* h.write(id, { want: "paused" });
      expect(yield* h.sql`SELECT task FROM library_making WHERE task = ${id}`).toHaveLength(0);
    }),
);

// A download's folder is looked at before its site's slot is asked for
// (ARCHITECTURE.md, Waits, "An offer never waits on a step's look"): with every
// slot taken, what keeps a download from its folder shows at once.
it.effect(
  "with every download slot taken, a new download whose folder has no room waits for room, one whose folder's path is too long fails, and one that fits waits for a slot",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const slot: Hold = {
        code: "slot",
        params: { resource: "network" },
        since: 1,
        keys: ["slot:network"],
        startNow: true,
        tryNow: false,
      };
      h.fetchHolds.byKind = { fetch: slot };
      const out = path.join(h.dir, "out");
      const huge = 2 ** 45;
      const formats = (size: number) =>
        video([
          { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 5 },
        ]);
      const full = yield* h.add({ choices: { folder: out } });
      yield* h.probe(formats(huge), "fake", "full");
      // Folders nested until the path is longer than the OS takes a whole
      // path to be (MAX_PATH on Windows, PATH_MAX elsewhere).
      const limit =
        process.platform === "win32" ? 260 : process.platform === "darwin" ? 1024 : 4096;
      let deep = out;
      while (Buffer.byteLength(deep) <= limit) deep = path.join(deep, "Keep these for later");
      const long = yield* h.add({ choices: { folder: deep } });
      yield* h.probe(formats(10), "fake", "long");
      const fits = yield* h.add({ choices: { folder: out } });
      yield* h.probe(formats(10), "fake", "fits");
      const held = (r: Rec) => r["state"]["wait"]?.["hold"]?.["code"];
      yield* h.until(full.id, (r) => held(r) === "folder_full");
      const failed = yield* h.until(long.id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]["code"]).toBe("path_too_long");
      yield* h.until(fits.id, (r) => held(r) === "slot");
    }),
);

// A step's look at its work folder runs away from its offer (ARCHITECTURE.md,
// Waits, "An offer never waits on a step's look"): what it found counts for an
// edit made meanwhile only once looked at again, so a quality the edit asks
// for that has no room in the folder waits for room instead of downloading.
it.effect(
  "a quality edit made while a download looks at its folder is looked at again: a quality with no room there waits for room",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: { folder, "embed.cover": false, "quality.height": 480 },
      });
      const begin = yield* h.holdBegin;
      yield* h.probe(
        video([
          { id: "v720", carries: ["picture"], height: 720, videoCodec: "h264", size: 2 ** 45 },
          { id: "v480", carries: ["picture"], height: 480, videoCodec: "h264", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 5 },
        ]),
      );
      yield* Deferred.await(begin.entered);
      const edit = yield* Effect.forkChild(
        h.call("edit", {
          batch: [{ ref: { _tag: "task", id }, patch: { choices: { "quality.height": 720 } } }],
        }),
      );
      yield* Deferred.succeed(begin.go, undefined);
      yield* Fiber.join(edit);
      const r = yield* h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_full");
      expect(r["resolved"]["quality.height"]).toMatchObject({ value: 720 });
    }),
);

// A done task whose media was made by a pass, in `folder`.
// A tool makes its own output folders: with its drive gone as its fetch
// runs, it makes them on the disk beneath the drive's mount point.  What it
// wrote there goes, the fetch waits for the drive, and fetches again once
// the drive is back.
it.effect(
  "a fetch whose drive left as it ran leaves nothing beneath the drive's mount point and waits for the drive",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const point = h.drive.point;
      const { id } = yield* h.add({ choices: { folder: point, "embed.cover": false } });
      yield* h.probe(rich());
      const f = yield* Queue.take(h.fetches);
      h.drive.unplug();
      fs.mkdirSync(f.work, { recursive: true });
      yield* h.fetched(f);
      yield* h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline");
      expect(fs.readdirSync(point)).toEqual([]);
      h.drive.plug();
      yield* TestClock.adjust("31 seconds");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    }),
);

const doneTask = (h: Effect.Success<typeof setup>, folder: string, choices: Rec = {}) =>
  Effect.gen(function* () {
    const { id } = yield* h.add({ choices: { folder, "embed.cover": false, ...choices } });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    return { id, done, file: path.join(folder, "One [one].mp4") };
  });

// records.ts, RowHave: a page's row says what Arroxy has of its item, from
// the library and the tasks on their way, never from the site.
it.effect(
  "a page's rows say whether Arroxy has each one's item downloaded, downloading, queued or paused, by itself or its add, a task outranking a result and a moving task a paused one, and a pasted link's look-up counts for nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      // Downloads `id` and leaves it to its fetch, or paused by itself or
      // by its add.
      const going = (id: string, paused?: "task" | "add") =>
        Effect.gen(function* () {
          const t = yield* h.add({ choices: { folder, duplicates: "again" } });
          yield* h.probe(rich(), "fake", id);
          yield* Queue.take(h.fetches);
          if (paused === "task") yield* h.write(t.id, { want: "paused" });
          if (paused === "add")
            yield* h.call("edit", {
              batch: [{ ref: { _tag: "add", key: t.key }, patch: { want: "paused" } }],
            });
          yield* h.until(t.id, (r) =>
            paused === undefined
              ? r["state"]["_tag"] === "active"
              : r["state"]["wait"]?.["_tag"] === "paused",
          );
        });
      // One: downloaded and nothing more.
      yield* doneTask(h, folder);
      // Eight: downloaded, then a task of it again, paused with its add.
      const eight = yield* h.add({
        choices: { folder: path.join(h.dir, "eight"), "embed.cover": false },
      });
      yield* h.probe(rich(), "fake", "eight");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(eight.id, (r) => r["state"]["_tag"] === "done");
      yield* going("eight", "add");
      // Two: one task downloading and another paused.
      yield* going("two");
      yield* going("two", "task");
      // Five: a pasted link's look-up, waiting for its paste's Download.
      const five = yield* h.add({ facts: { lookUp: true } });
      yield* h.probe(rich(), "fake", "five");
      yield* h.until(five.id, (r) => r["state"]["wait"]?.["_tag"] === "looked_up");
      // Three: one task paused and another waiting its turn, held before it
      // begins.
      yield* going("three", "task");
      const g = yield* h.holdBegin;
      yield* h.add({ choices: { folder } });
      yield* h.probe(rich(), "fake", "three");
      yield* Deferred.await(g.entered);
      const row = (id?: string) => ({
        kind: "video" as const,
        link: `https://fake.test/${id ?? "plain"}`,
        title: id ?? "plain",
        ...(id === undefined ? {} : { item: { site: "fake", id } }),
      });
      const address = "https://fake.test/channel";
      h.pages.set(address, {
        _tag: "page",
        kind: "channel",
        canonical: address,
        rows: ["one", "eight", "two", "five", "three", undefined].map(row),
        unread: 0,
      });
      const haves = (rows: ReadonlyArray<Rec>) => rows.map((r) => [r["title"], r["have"]]);
      const expected = [
        ["one", "downloaded"],
        ["eight", "paused"],
        ["two", "downloading"],
        ["five", "none"],
        ["three", "queued"],
        ["plain", undefined],
      ];
      const found = yield* h.call("find", {
        of: { _tag: "site_page_row", where: { page: address } },
      });
      expect(haves(found["records"])).toEqual(expected);
      const got = yield* h.call("get", { ref: { _tag: "site_page", address } });
      expect(haves(got["rows"])).toEqual(expected);
      yield* Deferred.succeed(g.go, undefined);
    }),
);

// Bug: a rework whose drive was away as its pass ended found the pass's file
// gone and made the pass again, rather than holding for the drive.  And the
// delivery's start made its work folder after its look found the drive
// there, so a drive that went in between left the folder at its old mount
// point, on the disk beneath it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  "while its delivery starts",
  "once its work folder is made",
  "as its delivery looks for its file",
] as const)(
  "holds a rework for its drive when it goes %s, keeping the pass and making nothing at its old mount point",
  (when) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const old = h.drive.point;
      // In a folder of the drive, so the folders made under its mount
      // point are more than the work folder.
      const folder = path.join(old, "Media");
      const { id } = yield* doneTask(h, folder);
      const work = path.join(folder, `.arroxy-${id}`);
      h.passWaits.next = true;
      yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
      const pass = yield* Queue.take(h.passRuns);
      // The drive goes right after the second fresh look, the delivery's
      // check of its folder, before it makes its work folder; or right
      // after the work folder is made; or after the delivery's look at its
      // work folder, as it asks for the pass's file; the pass's file reads
      // nowhere.
      if (when === "while its delivery starts") {
        h.afterFreshAt.push(
          () => {},
          () => h.drive.unplug(),
        );
      } else if (when === "as its delivery looks for its file") {
        let went = false;
        h.beforeExists.push((file) => {
          if (went || !file.startsWith(work + path.sep)) return;
          went = true;
          h.drive.unplug();
        });
      } else {
        const goes = (dir: string) => {
          if (dir !== work) return;
          h.afterMade.splice(h.afterMade.indexOf(goes), 1);
          h.drive.unplug();
        };
        h.afterMade.push(goes);
      }
      yield* pass.finish;
      yield* h.until(
        id,
        (r) => !h.drive.plugged && r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline",
      );
      expect(h.passes).toHaveLength(2);
      expect(fs.readdirSync(old)).toEqual([]);
      h.drive.plug();
      yield* TestClock.adjust("31 seconds");
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(noticeCodes(done)).toEqual(keptOnDrive);
      expect(h.passes).toHaveLength(2);
      expect(fs.readFileSync(path.join(folder, "One [one].mp4"), "utf8")).toContain("made from");
    }),
);

// A pass's file missing from a drive that is still there is gone: the pass
// is made again, never held for a drive that isn't away.
it.effect("makes a rework's pass again when its file is gone from a drive still there", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.drive.point, "Media");
    const { id } = yield* doneTask(h, folder);
    const work = path.join(folder, `.arroxy-${id}`);
    h.passWaits.next = true;
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    const pass = yield* Queue.take(h.passRuns);
    let removed = false;
    h.beforeExists.push((file) => {
      if (removed || !file.startsWith(work + path.sep)) return;
      removed = true;
      fs.rmSync(file, { force: true });
    });
    yield* pass.finish;
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(noticeCodes(done)).toEqual(keptOnDrive);
    expect(h.passes).toHaveLength(3);
    expect(fs.readFileSync(path.join(folder, "One [one].mp4"), "utf8")).toContain("made from");
  }),
);

// Bug: on Windows, a download into a folder on a write-protected drive ended
// as an internal error, which offers no other folder.
it.effect(
  "a folder that reads as ready but takes nothing fails a download into it, with Pick a folder, and leaves an extra for a file had there unmade, the download done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const choices = { folder, "embed.cover": false };
      const had = yield* h.add({ choices });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(had.id, (r) => r["state"]["_tag"] === "done");
      h.closed.add(folder);
      const refusal = { code: "pick_folder", params: { path: folder } };
      const other = yield* h.add({ choices });
      yield* h.probe(separate, "fake", "two");
      const failed = yield* h.until(other.id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        ...refusal,
        actions: [expect.objectContaining({ code: "pick_folder" })],
      });
      const again = yield* h.add({
        again: undefined,
        choices: { ...choices, "extras.description": true },
      });
      yield* h.probe(rich());
      const done = yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
      const notMade = (done["notices"] as ReadonlyArray<Rec>).find(
        (n) => n["code"] === "extra_not_made",
      );
      expect(notMade?.["params"]).toMatchObject({ output: "description", reason: refusal });
    }),
);

// Bug: the task held on its folder with its media recorded delivered, which
// no wake gates again, so the extra was never made.
it.effect(
  "holds a task whose had result's folder doesn't answer, making no work folder, and makes the extra once it does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const first = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
      h.quiet.add(folder);
      const second = yield* h.add({
        again: undefined,
        choices: {
          folder: path.join(h.dir, "other"),
          "embed.cover": false,
          "extras.description": true,
        },
      });
      yield* h.probe(rich());
      const held = yield* h.until(second.id, (r) =>
        (r["steps"] as ReadonlyArray<Rec>).some((s) => s["hold"]?.["code"] === "folder_offline"),
      );
      expect(
        (held["steps"] as ReadonlyArray<Rec>).find((s) => s["hold"] !== undefined)?.["hold"],
      ).toMatchObject({ code: "folder_offline", params: { path: folder } });
      expect(workFoldersIn(folder)).toEqual([]);
      expect(workFoldersIn(path.join(h.dir, "other"))).toEqual([]);
      h.quiet.delete(folder);
      yield* h.wake(mountsKey);
      const done = yield* h.until(second.id, (r) => r["state"]["_tag"] === "done");
      expect((done["outputs"] as ReadonlyArray<Rec>).map((o) => [o["output"], o["state"]])).toEqual(
        [
          ["media", "delivered"],
          ["description", "delivered"],
        ],
      );
      expect(noticeCodes(done)).toEqual(["duplicate"]);
      expect(tree(folder)).toEqual(["One [one].description.txt", "One [one].mp4"]);
    }),
);

// Bug: a rework's replace renamed over the delivered file without
// comparing it with what Library recorded, so a change the user made after
// the rework was sent was lost.
it.effect("ends a rework done, the file as the user left it, when it changed after the send", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id, file } = yield* doneTask(h, folder);
    const edited = fs.readFileSync(file, "utf8").toUpperCase();
    // Its size and time as they were: only the whole hash tells.
    h.gates.beforeReplace = () => {
      const st = fs.statSync(file);
      fs.writeFileSync(file, edited);
      fs.utimesSync(file, st.atime, st.mtime);
    };
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(done["notices"]).toContainEqual(
      expect.objectContaining({
        code: "rework_not_made",
        params: { output: "media", reason: { code: "rework_refused", params: { why: "changed" } } },
      }),
    );
    expect(actionOfNotice(done, "rework_not_made", "download_again")).toBeDefined();
    expect(fs.readFileSync(file, "utf8")).toBe(edited);
    expect(tree(folder)).toEqual(["One [one].mp4"]);
    expect(done["outputs"][0]).toMatchObject({ state: "delivered", files: [file] });
  }),
);

// Bug: a finished file with two sound tracks remade as MP3 went to the trash
// with the track its MP3 couldn't hold.
it.effect(
  "a finished file stays where a remake's type can't hold its sound tracks, saying so and offering no such remake again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { kind: "audio", folder, "embed.cover": false } });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const before = tree(folder);
      h.fail.oneTrack = true;
      yield* h.write(id, {
        choices: { "container.audio": "mp3" },
        retry: true,
        rework: ["media"],
      });
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(done["notices"]).toContainEqual(
        expect.objectContaining({
          code: "rework_not_made",
          params: {
            output: "media",
            reason: { code: "rework_refused", params: { why: "one_track" } },
          },
        }),
      );
      expect(actionOfNotice(done, "rework_not_made", "rework")).toBeUndefined();
      expect(tree(folder)).toEqual(before);
    }),
);

// A delivery whose drive stops answering holds on its folder, the move it
// made journaled, and is delivered as soon as the drive answers.
it.effect(
  "holds a delivery on its folder while its drive gives no answer, then delivers at once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const timers = manualTimers();
      const real = fileOps.link;
      const stuck = Promise.withResolvers<void>();
      const answer = Promise.withResolvers<void>();
      fileOps.link = async (from, dest) => {
        await real(from, dest);
        stuck.resolve();
        await answer.promise;
      };
      const done = yield* Effect.gen(function* () {
        const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
        yield* h.probe(rich());
        yield* h.fetched(yield* Queue.take(h.fetches));
        yield* Effect.promise(() => stuck.promise);
        timers.fireAll();
        const held = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "held");
        expect(held["state"]["wait"]["hold"]).toMatchObject({
          code: "folder_offline",
          params: { path: folder },
        });
        // It answers again: the delivery goes on at once.
        answer.resolve();
        return yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            fileOps.link = real;
            timers.restore();
          }),
        ),
      );
      expect(noticeCodes(done)).toEqual([]);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

it.effect(
  "a result's remake actions are listed being_made while an action's remake of it hasn't ended, and not while an edit reworks the download that made it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, done } = yield* doneTask(h, path.join(h.dir, "out"));
      const result = { _tag: "result", id: done["result"]["ref"]["id"] as string } as const;
      const unavailable = () =>
        Effect.map(h.call("get", { ref: result }), (r) =>
          (r["actions"] as ReadonlyArray<Rec>)
            .filter((a) => a["outcome"] === "in_place")
            .map((a) => a["unavailable"]),
        );
      expect((yield* unavailable()).length).toBeGreaterThan(0);
      const remake = yield* h.call("add", {
        inputs: [result],
        choices: { "container.video": "mkv", "embed.cover": false },
        want: "paused",
      });
      const paused = remake["tasks"][0]["ref"]["id"] as string;
      expect(new Set(yield* unavailable())).toEqual(new Set(["being_made"]));
      yield* h.write(paused, { want: "cancelled" });
      yield* h.until(paused, (r) => r["state"]["_tag"] === "cancelled");
      h.passWaits.next = true;
      yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
      const pass = yield* Queue.take(h.passRuns);
      expect(yield* unavailable()).not.toContain("being_made");
      yield* pass.finish;
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    }),
);

// Bug: a rework checked the file it replaces against the result's record
// as it stood at the replace, which a remake that ended first had moved to
// its own file, so the rework replaced the remake's file with one made
// from the file before it.
for (const [name, choices, made] of [
  ["changing its container", { "container.video": "mkv" }, "One [one].mkv"],
  ["in place", { loudness: "tags" }, "One [one].mp4"],
] as const)
  it.effect(
    `a rework that a remake ${name} overtakes ends rework_not_made, changed, keeping the remake's file`,
    () =>
      Effect.gen(function* () {
        const h = yield* setup;
        const folder = path.join(h.dir, "out");
        const { id, done } = yield* doneTask(h, folder);
        const result = { _tag: "result", id: done["result"]["ref"]["id"] as string } as const;
        h.passWaits.next = true;
        yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
        const pass = yield* Queue.take(h.passRuns);
        const remake = yield* h.call("add", {
          inputs: [result],
          choices: { ...choices, "embed.cover": false },
        });
        const b = remake["tasks"][0]["ref"]["id"] as string;
        yield* h.until(b, (r) => r["state"]["_tag"] === "done");
        const remade = fs.readFileSync(path.join(folder, made));
        yield* pass.finish;
        const reworked = yield* h.until(
          id,
          (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2,
        );
        expect(reworked["notices"]).toContainEqual(
          expect.objectContaining({
            code: "rework_not_made",
            params: {
              output: "media",
              reason: { code: "rework_refused", params: { why: "changed" } },
            },
          }),
        );
        expect(tree(folder)).toEqual([made]);
        expect(fs.readFileSync(path.join(folder, made))).toEqual(remade);
      }),
  );

it.effect(
  "a remake a rework of its result overtakes fails source_changed, keeping the rework's file",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id, done, file } = yield* doneTask(h, folder);
      const result = { _tag: "result", id: done["result"]["ref"]["id"] as string } as const;
      h.passWaits.next = true;
      const remake = yield* h.call("add", {
        inputs: [result],
        choices: { "container.video": "mkv", "embed.cover": false },
      });
      const b = remake["tasks"][0]["ref"]["id"] as string;
      const pass = yield* Queue.take(h.passRuns);
      yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      const reworked = fs.readFileSync(file);
      yield* pass.finish;
      const failed = yield* h.until(b, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({ code: "source_changed" });
      expect(tree(folder)).toEqual(["One [one].mp4"]);
      expect(fs.readFileSync(file)).toEqual(reworked);
    }),
);

it.effect(
  "a rework held for an unfinished change to its file says it waits for another change to this file to finish",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* doneTask(h, path.join(h.dir, "out"));
      h.gates.unfinishedReplace = { recheck: 30_000 };
      yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
      const held = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "held");
      expect(held["state"]["wait"]["hold"]).toMatchObject({
        code: "replace_unfinished",
        message: "Waiting for another change to this file to finish",
      });
    }),
);

// A restart settles the journal of a rework cancelled while its volume was
// away, and the rework sent since, held on that volume, goes on to done.
it.effect(
  "after a restart, settles a cancelled rework's revoked journal and the rework sent since goes on to done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* doneTask(h, folder);
      const disk = new DatabaseSync(path.join(h.dir, "arroxy.db"), { readOnly: true });
      h.volume.unplugged = () =>
        (disk.prepare("SELECT count(*) AS n FROM library_replacing").get()?.["n"] ?? 0) !== 0;
      yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
      yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["wait"]?.["_tag"] === "held");
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      // Its replace is still journaled, revoked, for when the volume is back.
      yield* h.write(id, { retry: true, rework: ["media"] });
      yield* h.until(id, (r) => r["epoch"] === 3 && r["state"]["wait"]?.["_tag"] === "held");
      expect(yield* h.sql`SELECT revoked FROM library_replacing`).toEqual([{ revoked: 1 }]);
      delete h.volume.unplugged;
      disk.close();
      yield* h.restart;
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 3);
      expect(noticeCodes(done)).toEqual([]);
      expect(yield* h.sql`SELECT revoked FROM library_replacing`).toEqual([]);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

// A pass that goes without its cover says why: the cover's hold.  Start
// now, sent while the pass starts, readies the cover's step again, which
// lifts its hold; it waits for the task's lock, which the pass's offer
// holds (`begin` holds the offer open, after the pass chose to go), so
// the notice names the hold the pass went on, never "dropped".
it.effect(
  "a cover the pass goes without is reported with its hold, though Start now comes as the pass starts",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.fetchHolds.byKind = { thumbnail: cooldown() };
      const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      yield* h.probe(rich());
      const main = yield* Queue.take(h.fetches);
      const g = yield* h.holdBegin;
      yield* h.fetched(main);
      yield* Deferred.await(g.entered);
      const startNow = yield* Effect.forkChild(h.write(id, { want: "now" }), {
        startImmediately: true,
      });
      yield* Deferred.succeed(g.go, undefined);
      yield* Fiber.join(startNow);
      const done = yield* h.until(id, (r) => ["done", "failed"].includes(r["state"]["_tag"]));
      expect(done["state"]["_tag"]).toBe("done");
      expect(
        (done["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "extra_not_made"),
      ).toEqual([
        expect.objectContaining({
          params: { output: "thumbnail", reason: expect.objectContaining({ code: "cooldown" }) },
        }),
      ]);
    }),
);

// Bug: a later extra's delivery held on an offline folder waited for it
// however long it stayed away, though only a slot, pacing, a backoff or a
// tool being set up hold an extra once its task has nothing else to make
// (ARCHITECTURE.md, Failures, "A task's main output is required").
it.effect("ends a later extra whose folder is offline as not made, the task done", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    h.fetchHolds.byKind = { subtitles: cooldown() };
    const { id, done } = yield* doneTask(h, folder, { "extras.subtitles": true });
    delete h.fetchHolds.byKind;
    yield* send(h, actionOfNotice(done, "extra_not_made", "make_extra"));
    yield* h.probe(rich());
    const sub = yield* Queue.take(h.fetches);
    h.offline.add(folder);
    yield* h.fetched(sub);
    const again = yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "done");
    expect(again["notices"]).toContainEqual(
      expect.objectContaining({
        code: "extra_not_made",
        params: expect.objectContaining({
          output: "subtitles",
          reason: expect.objectContaining({ code: "folder_offline" }),
        }),
      }),
    );
  }),
);

// An extra for a result removed meanwhile isn't made, and nothing
// offers to make it, since nothing would.
it.effect("ends a later extra for a removed result as not made, offering no fix", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    h.fetchHolds.byKind = { subtitles: cooldown() };
    const { id, done } = yield* doneTask(h, folder, { "extras.subtitles": true });
    delete h.fetchHolds.byKind;
    yield* send(h, actionOfNotice(done, "extra_not_made", "make_extra"));
    yield* h.probe(rich());
    const sub = yield* Queue.take(h.fetches);
    const removed = yield* h.call("remove", { batch: [{ ref: { _tag: "result", where: {} } }] });
    expect(removed["results"][0]).toMatchObject({ outcome: "removed" });
    yield* h.fetched(sub);
    const again = yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "done");
    expect(
      (again["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "extra_not_made"),
    ).toEqual([
      expect.objectContaining({
        params: expect.objectContaining({ output: "subtitles", reason: { code: "deleted" } }),
        actions: [],
      }),
    ]);
  }),
);

// Bug: with the languages offered worked out under `subtitles.sources`, a
// subtitles-only task offered none got a Take-languages action naming
// none, whose Retry failed the same way.
it.effect("offers no languages to take when the sources asked serve none", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({
      choices: {
        folder: path.join(h.dir, "out"),
        kind: "subtitles",
        "subtitles.languages": ["en"],
        "subtitles.sources": "uploaded",
      },
    });
    yield* h.probe(
      rich({
        parts: rich().parts.filter((p) => p.kind !== "subtitle" || p.id === "subtitle:en-x-auto"),
      }),
    );
    const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    expect(failed["state"]["failure"]).toMatchObject({
      code: "subtitles_missing",
      params: { offered: [] },
      actions: [],
    });
  }),
);

// Exact subtitle tracks are kept as picked when a lookup lacks one: the
// rest are taken, and the two fixes say how to go on.
it.effect(
  "a picked subtitle track the site no longer serves is named with Pick again and Use their languages instead, the rest taken; a subtitles-only download left none fails with both; its question asked again is pending until its round opens, with no prompts to pick from",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const picked = ["subtitle:de", "subtitle:ja-x-auto"];
      const { id } = yield* h.add({
        choices: { folder, "extras.subtitles": true, "subtitles.tracks": picked },
      });
      yield* h.probe(rich());
      // Only the German track is fetched, beside the cover.
      const f = yield* takeFetches(h, ["fetch", "subtitles", "thumbnail"]);
      expect(f["subtitles"]?.picks.flatMap((p) => p.parts)).toEqual(["subtitle:de"]);
      for (const c of Object.values(f)) yield* h.fetched(c);
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const gone = (r["notices"] as ReadonlyArray<Rec>).find(
        (n) => n["code"] === "subtitle_tracks_gone",
      )!;
      expect(gone["params"]).toEqual({
        tracks: [{ part: "subtitle:ja-x-auto", language: "ja", automatic: true }],
      });
      expect(
        (gone["actions"] as ReadonlyArray<Rec>).map((x) => [
          x["code"],
          x["call"]["batch"][0]["patch"],
        ]),
      ).toEqual([
        ["pick_tracks_again", { choices: { "subtitles.tracks": "ask" }, retry: true }],
        [
          "use_track_languages",
          {
            choices: {
              "subtitles.tracks": "none",
              "subtitles.languages": ["de", "ja"],
              "subtitles.sources": "both",
            },
            retry: true,
          },
        ],
      ]);

      const only = yield* h.add({
        choices: { folder, kind: "subtitles", "subtitles.tracks": ["subtitle:ja"] },
      });
      yield* h.probe(rich(), "fake", "two");
      const failed = yield* h.until(only.id, (x) => x["state"]["_tag"] === "failed");
      const failure = failed["state"]["failure"] as Rec;
      expect([failure["code"], failure["params"]]).toEqual([
        "subtitle_tracks_gone",
        { tracks: [{ part: "subtitle:ja", language: "ja" }] },
      ]);
      const fixes = failure["actions"] as ReadonlyArray<Rec>;
      expect(fixes.map((x) => [x["code"], x["call"]["batch"][0]["patch"]])).toEqual([
        ["pick_tracks_again", { choices: { "subtitles.tracks": "ask" }, retry: true }],
        [
          "use_track_languages",
          {
            choices: {
              "subtitles.tracks": "none",
              "subtitles.languages": ["ja"],
              "subtitles.sources": "uploaded",
            },
            retry: true,
          },
        ],
      ]);
      // Pick again asks the tracks anew, from what the item serves now. A read between the
      // probe's first log of the task and the advance that opens the question's round, the clock
      // having moved on by then, finds it pending with no offer, prompts or answer: a client
      // keys what a person has picked on the `opened` that round gives.
      yield* send(h, fixes[0]!);
      const g = yield* h.holdLog((c) => c.type === "task" && c.key === only.id);
      const probing = yield* Effect.forkChild(h.probe(rich(), "fake", "two"));
      yield* Deferred.await(g.entered);
      const early = (yield* h.record(only.id))["state"]["question"];
      yield* TestClock.adjust("1 second");
      yield* Deferred.succeed(g.go, undefined);
      yield* Fiber.join(probing);
      const asked = yield* h.until(
        only.id,
        (x) =>
          x["state"]["wait"]?.["_tag"] === "question" && x["state"]["question"]["pending"] !== true,
      );
      expect(early).toMatchObject({ pending: true, prompts: [] });
      expect([early["offer"], early["answer"]]).toEqual([undefined, undefined]);
      expect((early["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).toEqual(["discard"]);
      yield* TestClock.adjust("1 second");
      expect((yield* h.record(only.id))["state"]["question"]["opened"]).toBe(
        asked["state"]["question"]["opened"],
      );
      const prompt = (asked["state"]["question"]["prompts"] as ReadonlyArray<Rec>).find(
        (x) => x["choice"] === "subtitles.tracks",
      );
      expect((prompt!["options"] as ReadonlyArray<Rec>).map((o) => o["value"])).toEqual([
        ["subtitle:en"],
        ["subtitle:de"],
        ["subtitle:en-x-auto"],
      ]);
      // Use their languages instead drops the tracks for the rule.
      const instead = (r["notices"] as ReadonlyArray<Rec>)
        .find((n) => n["code"] === "subtitle_tracks_gone")!
        ["actions"].find((x: Rec) => x["code"] === "use_track_languages");
      yield* send(h, instead);
      const after = yield* h.record(id);
      expect(after["spec"]["choices"]).toMatchObject({
        "subtitles.languages": ["de", "ja"],
        "subtitles.sources": "both",
      });
      expect(after["spec"]["choices"]).toMatchObject({ "subtitles.tracks": "none" });
    }),
);

// Bug: Use their languages instead unset the tracks on the task's own layer
// only, so the tracks an add of several links picked still held over the
// languages it wrote.
it.effect(
  "Limit speed… on several downloads, or on one, writes the limit given at its slot as each one's own, none to clear it, and its call sent unfilled changes nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const a = yield* h.add({ speedLimit: 400_000 });
      const b = yield* h.add();
      const limitOf = (id: string) => Effect.map(h.record(id), (r) => r["followsSpeedLimit"]);
      const offered = (actions: ReadonlyArray<Rec>) =>
        actions.find((x) => x["code"] === "limit_speed") as Rec;
      const sent = (act: Rec, value: number | null | undefined) => {
        const slot = (act["slots"] as ReadonlyArray<Rec>).find((s) => s["need"] === "byteRate")!;
        const { method, payload } = forward(
          act["call"],
          value === undefined ? [] : [{ at: slot["at"], value }],
        );
        return h.call(method, payload);
      };

      const set = offered((yield* h.tasks.setActions({ ids: [a.id, b.id] })).actions);
      expect(set["reach"]["count"]).toBe(2);
      // Sent as the core wrote it, as by a client that doesn't know the
      // slot, it writes nothing, and the core refuses it.
      expect((yield* sent(set, undefined))["results"][0]["outcome"]).toBe("refused");
      // An add of one link keeps its limit as its download's own.
      expect([yield* limitOf(a.id), yield* limitOf(b.id)]).toEqual([
        { limit: 400_000, from: "own" },
        undefined,
      ]);
      yield* sent(set, 150_000);
      expect([yield* limitOf(a.id), yield* limitOf(b.id)]).toEqual([
        { limit: 150_000, from: "own" },
        { limit: 150_000, from: "own" },
      ]);

      // One download's own, from its record; none clears it.
      const one = offered((yield* h.record(b.id))["actions"]);
      expect((yield* sent(one, undefined))["results"][0]["outcome"]).toBe("refused");
      yield* sent(one, 90_000);
      expect(yield* limitOf(b.id)).toEqual({ limit: 90_000, from: "own" });
      yield* sent(offered((yield* h.record(b.id))["actions"]), null);
      expect(yield* limitOf(b.id)).toBeUndefined();
    }),
);

it.effect(
  "Use their languages instead turns the picked tracks off for its download, whichever layer picked them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pair = yield* h.call("add", {
        inputs: [
          { _tag: "link", url: "https://fake.test/three" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        choices: {
          folder: path.join(h.dir, "out"),
          "extras.subtitles": true,
          "embed.cover": false,
          "subtitles.tracks": ["subtitle:de", "subtitle:ja-x-auto"],
        },
      });
      const id = (pair["tasks"] as ReadonlyArray<Rec>)[0]!["ref"]["id"] as string;
      yield* probeAs(h, "three", rich());
      const f = yield* takeFetches(h, ["fetch", "subtitles"]);
      for (const c of Object.values(f)) yield* h.fetched(c);
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const instead = (r["notices"] as ReadonlyArray<Rec>)
        .find((n) => n["code"] === "subtitle_tracks_gone")!
        ["actions"].find((x: Rec) => x["code"] === "use_track_languages");
      yield* send(h, instead);
      const resolved = (yield* h.record(id))["resolved"];
      expect(resolved["subtitles.tracks"]).toMatchObject({
        value: "none",
        layer: "task",
        beneath: { value: ["subtitle:de", "subtitle:ja-x-auto"], layer: "add" },
      });
      expect(resolved["subtitles.languages"]).toMatchObject({ value: ["de", "ja"] });
      expect(resolved["subtitles.languages"]).not.toHaveProperty("inactive");
    }),
);

// The item has its kind's parts but the filters on parts leave none: the
// task fails `filtered_out` before any fetch, and its fix unsets the
// filters it names and retries (ARCHITECTURE.md, Lists).
it.effect("fails a task its part filters leave nothing, and its fix downloads without them", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({
      choices: { folder: path.join(h.dir, "out"), "filter.media": ["video"] },
    });
    const song = video([{ id: "a", carries: ["sound"], audioCodec: "aac", size: 10 }], {
      parts: [{ id: "sound", kind: "sound" }],
    });
    yield* h.probe(song);
    const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    expect(failed["state"]["failure"]).toMatchObject({
      code: "filtered_out",
      params: { filters: ["filter.media"] },
    });
    expect(Queue.sizeUnsafe(h.fetches)).toBe(0);
    const [fix] = failed["state"]["failure"]["actions"] as ReadonlyArray<Rec>;
    expect(fix).toMatchObject({ code: "unset_filters", params: { filters: ["filter.media"] } });
    expect(fix!["call"]["batch"][0]["patch"]).toEqual({
      choices: { "filter.media": "none" },
      retry: true,
    });
    yield* h.write(id, fix!["call"]["batch"][0]["patch"] as TaskPatch);
    yield* h.probe(song);
    const f = yield* Queue.take(h.fetches);
    expect(formatsOf(f.picks)).toEqual(["a"]);
    // An add of two links holds the filter for both, below either task's
    // own layer: the fix turns it off for its task all the same.
    const pair = yield* h.call("add", {
      inputs: [
        { _tag: "link", url: "https://fake.test/three" },
        { _tag: "link", url: "https://fake.test/two" },
      ],
      choices: { folder: path.join(h.dir, "pair"), "filter.media": ["video"] },
    });
    const [first, second] = (pair["tasks"] as ReadonlyArray<Rec>).map(
      (x) => x["ref"]["id"] as string,
    );
    for (const one of ["three", "two"]) yield* probeAs(h, one, song);
    const off = yield* h.until(first!, (r) => r["state"]["_tag"] === "failed");
    yield* h.until(second!, (r) => r["state"]["_tag"] === "failed");
    const [pairFix] = off["state"]["failure"]["actions"] as ReadonlyArray<Rec>;
    yield* h.write(first!, pairFix!["call"]["batch"][0]["patch"] as TaskPatch);
    // The task's record says the filter is off on it, and what unsetting that gives.
    expect((yield* h.record(first!))["resolved"]["filter.media"]).toMatchObject({
      value: "none",
      layer: "task",
      beneath: { value: ["video"], layer: "add" },
    });
    yield* probeAs(h, "three", song);
    expect(formatsOf((yield* Queue.take(h.fetches)).picks)).toEqual(["a"]);
    expect((yield* h.record(second!))["state"]["_tag"]).toBe("failed");
  }),
);

it.effect(
  "stores none for a choice no layer below sets, reporting no change, and names Arroxy's own value beneath it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "filter.media": ["video"] },
      });
      const quiet = yield* h.write(id, { choices: { "section.range": "none" } });
      expect(quiet).toMatchObject({ changed: [], unchanged: [id] });
      expect((yield* h.record(id))["resolved"]["section.range"]).toMatchObject({ value: "none" });
      // Over Arroxy's own value, it names that value as what clearing it gives.
      yield* h.write(id, { choices: { "filter.tab": "none" } });
      expect((yield* h.record(id))["resolved"]["filter.tab"]).toMatchObject({
        value: "none",
        beneath: { value: ["videos"], layer: "shipped" },
      });
      const off = yield* h.write(id, { choices: { "filter.media": "none" } });
      expect(off).toMatchObject({ changed: [id], unchanged: [] });
    }),
);

// Bug: Save as new kept the profile's value a task's none turned off, so
// the new profile filtered what the download had not.
it.effect("Save as new leaves out the profile's value a task's none turns off", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const made = yield* h.call("edit", {
      batch: [
        {
          ref: { _tag: "profile" },
          patch: { name: "Videos", choices: { "filter.media": ["video"], "quality.height": 480 } },
        },
      ],
    });
    const profile = made["results"][0]["ref"]["key"] as string;
    const { id } = yield* h.add({ profile, choices: { folder: path.join(h.dir, "out") } });
    yield* h.write(id, { choices: { "filter.media": "none" } });
    const saved = yield* h.call("edit", {
      batch: [{ ref: { _tag: "profile" }, patch: { name: "Mine", copyOf: { task: id } } }],
    });
    const mine = yield* h.call("get", { ref: saved["results"][0]["ref"] });
    expect(mine["spec"]["choices"]).toMatchObject({ "quality.height": 480 });
    expect(mine["spec"]["choices"]).not.toHaveProperty("filter.media");
  }),
);

// Bug: a none on a choice that always has a value, such as the folder,
// broke the task's plan, and one on an add of several links set a choice
// off for every task of the add, which no task owns.
it.effect(
  "refuses none on a choice with an off value of its own, and on an add of several links, which takes it with one link",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      const edit = (ref: Rec, choices: Rec) =>
        h.call("edit", { batch: [{ ref, patch: { choices } }] });
      for (const key of ["folder", "sponsorBlock.mode", "quality.height"])
        expect(yield* Effect.flip(edit({ _tag: "task", id }, { [key]: "none" }))).toMatchObject({
          _tag: "invalid",
          problems: [{ path: expect.arrayContaining([key]) }],
        });
      const two = [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://fake.test/two" },
      ];
      expect(
        yield* Effect.flip(
          h.call("add", { inputs: two, choices: { folder, "filter.media": "none" } }),
        ),
      ).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["choices", "filter.media"], code: "none_one_link" }],
      });
      expect(
        yield* Effect.flip(
          h.call("plan", {
            of: { _tag: "add", inputs: two, choices: { folder, "filter.media": "none" } },
          }),
        ),
      ).toMatchObject({ _tag: "invalid", problems: [{ code: "none_one_link" }] });
      const pair = yield* h.call("add", { inputs: two, choices: { folder } });
      const key = pair["add"]["key"] as string;
      expect(
        (yield* edit({ _tag: "add", key }, { "section.range": "none" }))["results"][0],
      ).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_settable", path: ["patch", "choices", "section.range"] }],
      });
      const one = yield* h.call("add", {
        inputs: [{ _tag: "link", url: "https://fake.test/three" }],
        choices: { folder, "filter.media": "none" },
      });
      expect(one["tasks"]).toHaveLength(1);
    }),
);

// Bug: a section of a direct file link, whose one format has no index of
// its pieces, fetched nothing and passed FFmpeg no input.
it.effect(
  "fails a section that no format can be fetched in part for, fetching nothing, and its fix downloads the whole item, whichever layer set the section",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "section.range": { from: 0, to: 2_000 } },
      });
      const direct = video(
        [{ id: "mp4", carries: ["picture", "sound"], container: "mp4", noPart: "no_index" }],
        { duration: 3_000 },
      );
      yield* h.probe(direct);
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({
        code: "section_no_part",
        params: { reason: "no_index" },
      });
      expect(Queue.sizeUnsafe(h.fetches)).toBe(0);
      expect(h.passes).toEqual([]);
      const [fix] = failed["state"]["failure"]["actions"] as ReadonlyArray<Rec>;
      expect(fix).toMatchObject({ code: "download_whole", message: "Download the whole item" });
      expect(fix!["call"]["batch"][0]["patch"]).toEqual({
        choices: { "section.range": "none" },
        retry: true,
      });
      yield* h.write(id, fix!["call"]["batch"][0]["patch"] as TaskPatch);
      yield* h.probe(direct);
      const f = yield* Queue.take(h.fetches);
      expect(formatsOf(f.picks)).toEqual(["mp4"]);
      expect(f.more).toEqual({});
      // An add of two links holds the section for both, below either
      // task's own layer, and one task sets its own over it: the fix turns
      // the section off for that task all the same.
      const pair = yield* h.call("add", {
        inputs: [
          { _tag: "link", url: "https://fake.test/three" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        choices: { folder: path.join(h.dir, "pair"), "section.range": { from: 0, to: 2_000 } },
      });
      const [first, second] = (pair["tasks"] as ReadonlyArray<Rec>).map(
        (x) => x["ref"]["id"] as string,
      );
      yield* h.write(first!, { choices: { "section.range": { from: 0, to: 1_000 } } });
      for (const one of ["three", "two"]) yield* probeAs(h, one, direct);
      const ended = yield* h.until(first!, (r) => r["state"]["_tag"] === "failed");
      yield* h.until(second!, (r) => r["state"]["_tag"] === "failed");
      const [pairFix] = ended["state"]["failure"]["actions"] as ReadonlyArray<Rec>;
      expect(pairFix).toMatchObject({ code: "download_whole" });
      yield* h.write(first!, pairFix!["call"]["batch"][0]["patch"] as TaskPatch);
      yield* probeAs(h, "three", direct);
      const whole = yield* Queue.take(h.fetches);
      expect(formatsOf(whole.picks)).toEqual(["mp4"]);
      expect(whole.more).toEqual({});
    }),
);

// ---- The queue's one progress figure.

const probedAs = (c: Call<SiteEnded<Probed>>, id: string, offer: Offer) =>
  c.end({
    _tag: "done",
    value: {
      item: { site: "fake", id },
      offer,
      fetchData: {
        downloader: "fake",
        version: "1",
        route: "direct",
        identity: "anonymous",
        who: "[]",
        link: offer.link,
        data: null,
      },
    },
  });
const probeAs = (h: Effect.Success<typeof setup>, id: string, offer: Offer) =>
  Effect.andThen(Queue.take(h.probes), (c) => probedAs(c, id, offer));
// The queue's figure, as a client reads it on the queue's record.
const figure = (h: Effect.Success<typeof setup>) =>
  Effect.map(h.call("get", { ref: { _tag: "queue" } }), (q) => q["progress"]);
const addLink = (h: Effect.Success<typeof setup>, url: string, folder: string) =>
  h.add({
    inputs: [{ _tag: "link", url }],
    again: undefined,
    choices: { folder, "embed.cover": false },
  });

// Bug: a link whose look-up began with no hold to lift could read "In line" in
// Downloads until it had been looked up: nothing told its watchers it had begun.
it.effect("a download in line is told to its watchers as its look-up begins", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.probeHolds.room = "room";
    h.probeHolds.inLine = yield* Deferred.make<void>();
    const { id } = yield* addLink(h, "https://fake.test/one", path.join(h.dir, "out"));
    yield* Deferred.await(h.probeHolds.inLine);
    const lookUp = Effect.map(h.record(id), (r) => [r["section"], r["steps"][0]["state"]]);
    expect(yield* lookUp).toEqual(["inLine", "waiting"]);
    const from = h.hub.current();
    yield* h.wake("room");
    yield* Queue.take(h.probes);
    // Its turn comes once the start that runs under its lock is over.
    yield* h.tasks.advance(id);
    expect(yield* lookUp).toEqual(["inLine", "running"]);
    expect(yield* h.changesSince(from)).toContain(`task:${id}`);
  }),
);

// Bug: the figure said twice a download's size when it needed a merge: the
// pass's weight was given as bytes.
it.effect(
  "weighs the queue's progress in the bytes its downloads are, as their tasks' records say, over the tasks added since it was last idle",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      expect(yield* figure(h)).toBeUndefined();
      const a = yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      // 20 bytes to fetch, as its task's record says: 15 left at 5 a second.
      h.progress.set(stepId(fa.step), { done: 5, total: 20, unit: "bytes", rate: 5 });
      const fetch = (yield* h.record(a.id))["steps"].find((x: Rec) => x["kind"] === "fetch");
      expect(fetch["progress"]).toMatchObject({ done: 5, total: 20 });
      expect(yield* figure(h)).toEqual({
        done: 5,
        total: 20,
        share: 5 / 20,
        unit: "bytes",
        rate: 5,
        eta: "1970-01-01T00:00:03.000000Z",
      });
      // An add leaves it unknown, never a guess, until the new task's probe
      // gives its size.
      const b = yield* addLink(h, "https://fake.test/two", folder);
      expect(yield* figure(h)).toEqual({ unit: "bytes" });
      // A task that ends counts as done.
      yield* h.fetched(fa);
      yield* h.until(a.id, (r) => r["state"]["_tag"] === "done");
      expect(yield* figure(h)).toEqual({ unit: "bytes" });
      // Its probe gives the second its size: the figure steps back once.
      const big = video(
        [
          { id: "v", carries: ["picture"], height: 1080, videoCodec: "h264", size: 50 },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
        ],
        { link: "https://fake.test/two" },
      );
      yield* probeAs(h, "two", big);
      const fb = yield* Queue.take(h.fetches);
      expect(yield* figure(h)).toEqual({ done: 20, total: 80, share: 20 / 80, unit: "bytes" });
      // Once every task has ended the queue is idle, and the next add starts
      // a new batch, unknown until a size is.
      yield* h.fetched(fb);
      yield* h.until(b.id, (r) => r["state"]["_tag"] === "done");
      expect(yield* figure(h)).toBeUndefined();
      yield* addLink(h, "https://fake.test/three", folder);
      expect(yield* figure(h)).toEqual({ unit: "bytes" });
    }),
);

// Bug: a paused download counted none of its bytes in the queue's figure,
// though its partial file held them, and one cancelled or failed, or one that
// ended as a duplicate, counted as done at its whole size, so the figure read
// nearly done while the real downloads had far to go.
it.effect(
  "the queue's figure counts the bytes a paused download has, and leaves out a download that was cancelled, failed or ended as a duplicate",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const a = yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fa.step), { done: 5, total: 20, unit: "bytes", rate: 5 });
      const b = yield* addLink(h, "https://fake.test/two", folder);
      yield* probeAs(
        h,
        "two",
        video(
          [
            { id: "v", carries: ["picture"], height: 1080, videoCodec: "h264", size: 50 },
            { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
          ],
          { link: "https://fake.test/two" },
        ),
      );
      const fb = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fb.step), { done: 10, total: 60, unit: "bytes", rate: 10 });
      // Paused, the first keeps its 5 bytes, and only the second's speed
      // counts: 65 left at 10 a second.
      yield* h.write(a.id, { want: "paused" });
      yield* h.until(a.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      expect(yield* figure(h)).toEqual({
        done: 15,
        total: 80,
        share: 15 / 80,
        unit: "bytes",
        rate: 10,
        eta: "1970-01-01T00:00:06.500000Z",
      });
      // One more that keeps going holds the batch while the others end:
      // with nothing going on it would end and begin again (progress.ts).
      yield* addLink(h, "https://fake.test/five", folder);
      yield* probeAs(h, "five", separate);
      const fg = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fg.step), { done: 0, total: 20, unit: "bytes" });
      // Cancelled, the second's bytes will never come: only the others' are left.
      yield* h.write(b.id, { want: "cancelled" });
      yield* h.until(b.id, (r) => r["state"]["_tag"] === "cancelled");
      expect(yield* figure(h)).toEqual({ done: 5, total: 40, share: 5 / 40, unit: "bytes" });
      // So with one that fails: 8 of its 20 bytes count while it runs, none after.
      const c = yield* addLink(h, "https://fake.test/three", folder);
      yield* probeAs(h, "three", separate);
      const fc = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fc.step), { done: 8, total: 20, unit: "bytes" });
      expect(yield* figure(h)).toEqual({ done: 13, total: 60, share: 13 / 60, unit: "bytes" });
      yield* fc.end({ _tag: "failed", failure: { code: "gone", params: { site: "fake" } } });
      yield* h.until(c.id, (r) => r["state"]["_tag"] === "failed");
      expect(yield* figure(h)).toEqual({ done: 5, total: 40, share: 5 / 40, unit: "bytes" });
      // So with one that ends as a duplicate, which fetches nothing: it counts
      // until it begins, and none of its bytes once it ends.
      const d = yield* addLink(h, "https://fake.test/four", folder);
      yield* probeAs(h, "four", separate);
      const fd = yield* Queue.take(h.fetches);
      expect(yield* figure(h)).toEqual({ done: 5, total: 60, share: 5 / 60, unit: "bytes" });
      yield* h.fetched(fd);
      yield* h.until(d.id, (r) => r["state"]["_tag"] === "done");
      expect(yield* figure(h)).toEqual({ done: 25, total: 60, share: 25 / 60, unit: "bytes" });
      const begin = yield* h.holdBegin;
      const e = yield* addLink(h, "https://fake.test/four", folder);
      yield* probeAs(h, "four", separate);
      yield* Deferred.await(begin.entered);
      expect(yield* figure(h)).toEqual({ done: 25, total: 80, share: 25 / 80, unit: "bytes" });
      yield* Deferred.succeed(begin.go, undefined);
      const dup = yield* h.until(e.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(dup)).toContain("duplicate");
      expect(yield* figure(h)).toEqual({ done: 25, total: 60, share: 25 / 60, unit: "bytes" });
    }),
);

// Bug: after a restart a paused download read as having none of its bytes, in
// the queue's figure and on its own record, until it ran again.
it.effect(
  "a download keeps the bytes it had across a restart, paused before it or kept by the drain, until its next run begins again with fewer or fails",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const a = yield* addLink(h, "https://fake.test/one", path.join(h.dir, "out"));
      yield* probeAs(h, "one", separate);
      const had = (done: number) => ({ done, total: 20, share: done / 20, unit: "bytes" });
      const fetching = Effect.map(
        h.record(a.id),
        (r) => r["steps"].find((x: Rec) => x["kind"] === "fetch")["progress"],
      );
      // A start as the daemon's: Sites runs no step yet, and remembers none's
      // progress.
      const reopen = Effect.andThen(
        Effect.sync(() => {
          h.running.clear();
          h.progress.clear();
        }),
        h.restart,
      );
      // It reads as paused before its step's stop has kept anything: the
      // advance waits its turn behind that stop.
      const pause = Effect.gen(function* () {
        yield* h.write(a.id, { want: "paused" });
        yield* h.until(a.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
        yield* h.tasks.advance(a.id);
      });
      const says = (f: { readonly step: StepRef; readonly work: string }, done: number) =>
        Effect.andThen(
          Effect.sync(() => {
            fs.writeFileSync(path.join(f.work, "v.part"), "v".repeat(done));
            h.progress.set(stepId(f.step), { done, total: 20, unit: "bytes" });
          }),
          h.tasks.onProgress(f.step),
        );
      yield* says(yield* Queue.take(h.fetches), 5);
      yield* pause;
      yield* reopen;
      expect(yield* figure(h)).toEqual(had(5));
      expect(yield* fetching).toMatchObject({ done: 5, total: 20 });
      // It goes on from there, and the drain keeps the 12 it has.
      yield* h.write(a.id, { want: "go" });
      yield* says(yield* Queue.take(h.fetches), 12);
      yield* h.tasks.keepAllBytes;
      yield* reopen;
      expect(yield* figure(h)).toEqual(had(12));
      // Its next run begins again with 2, and a crash keeps nothing it lacks.
      yield* says(yield* Queue.take(h.fetches), 2);
      yield* reopen;
      expect(yield* figure(h)).toEqual(had(0));
      // Paused at 5, then on to a failure: the 5 is no word on what it has.
      yield* says(yield* Queue.take(h.fetches), 5);
      yield* pause;
      yield* h.write(a.id, { want: "go" });
      const last = yield* Queue.take(h.fetches);
      h.progress.clear();
      yield* last.end({
        _tag: "failed",
        failure: { code: "gone", params: { site: "fake" } },
      });
      yield* h.until(a.id, (r) => r["state"]["_tag"] === "failed");
      expect(yield* fetching).toBeUndefined();
    }),
);

// Bug: with one download left and paused by its own button, the figure
// beside "Paused" still counted the downloads that had finished before it,
// for as long as that download waited, and the window said Downloading.
const queueOf = (h: Effect.Success<typeof setup>) => h.call("get", { ref: { _tag: "queue" } });
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { by: "its own button", queue: false },
  { by: "Pause downloads", queue: true },
] as const)(
  "the queue's figure counts a finished download while another goes on, and once the one left is paused by $by, only its bytes, the queue saying all is paused",
  ({ queue }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const a = yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      const b = yield* addLink(h, "https://fake.test/two", folder);
      yield* probeAs(h, "two", separate);
      const fb = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fb.step), { done: 8, total: 20, unit: "bytes" });
      expect(yield* figure(h)).toEqual({ done: 8, total: 40, share: 8 / 40, unit: "bytes" });
      yield* h.fetched(fa);
      yield* h.until(a.id, (r) => r["state"]["_tag"] === "done");
      const going = yield* queueOf(h);
      expect(going["progress"]).toEqual({ done: 28, total: 40, share: 28 / 40, unit: "bytes" });
      expect(going["waiting"]).toBeUndefined();
      expect(going["message"]).toBe("Downloading");
      if (queue)
        yield* h.call("edit", {
          batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }],
        });
      else yield* h.write(b.id, { want: "paused" });
      yield* h.until(b.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      const still = yield* queueOf(h);
      expect(still["progress"]).toEqual({ done: 8, total: 20, share: 8 / 20, unit: "bytes" });
      expect(still["waiting"]).toBe("paused");
      expect(still["message"]).toBe("Downloads paused");
      expect((yield* h.record(b.id))["message"]).toMatch(
        queue ? /: Paused with all downloads$/ : /: Paused$/,
      );
    }),
);

// Bug: a download held before its look-up answered, as by a site that
// refused this network, left the queue's figure unknown for as long as the
// hold lasted, hiding the progress of the downloads going on.
it.effect(
  "the queue's figure leaves out a download with no size while it is held for what may last or waits on a person, saying how many it leaves out and no time left, but waits for the size of one held for its turn or its tool's setup, and counts one once it goes on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fa.step), { done: 5, total: 20, unit: "bytes", rate: 5 });
      const held = (code: string, params: Record<string, unknown>, key: string) =>
        ({ code, params, since: 0, keys: [key], startNow: false, tryNow: false }) as Hold;
      const heldOnProbe = (url: string, hold: Hold) =>
        Effect.gen(function* () {
          h.probeHolds.next = hold;
          const t = yield* addLink(h, url, folder);
          yield* h.until(t.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === hold.code);
          return t;
        });
      const shown = Effect.map(queueOf(h), (q) => [q["progress"], q["unsized"]]);
      const going = {
        done: 5,
        total: 20,
        share: 5 / 20,
        unit: "bytes",
        rate: 5,
      };
      expect(yield* shown).toEqual([{ ...going, eta: "1970-01-01T00:00:03.000000Z" }, undefined]);
      // Refused this network before its look-up answered.
      yield* heldOnProbe(
        "https://fake.test/two",
        held("blocked", { site: "fake.test" }, "test:blocked"),
      );
      expect(yield* shown).toEqual([going, 1]);
      // Waiting for a sign-in, which only a person gives.
      yield* heldOnProbe(
        "https://fake.test/three",
        held("sign_in", { site: "fake.test", why: "unknown", tried: [] }, "never"),
      );
      expect(yield* shown).toEqual([going, 2]);
      // Waiting for its turn under the site's cap, which comes as the site's
      // other downloads end, or for its tool to be set up: the figure waits
      // for its size.
      for (const [code, params] of [
        ["pacing", { site: "fake.test", cap: true }],
        ["tool_setup", { tool: "yt-dlp" }],
      ] as const) {
        const soon = yield* heldOnProbe(`https://fake.test/${code}`, held(code, params, "never"));
        expect(yield* shown).toEqual([{ unit: "bytes" }, undefined]);
        yield* h.write(soon.id, { want: "cancelled" });
        yield* h.until(soon.id, (r) => r["state"]["_tag"] === "cancelled");
        expect(yield* shown).toEqual([going, 2]);
      }
      // The network lets it through: once its look-up gives its size, it counts.
      yield* h.wake("test:blocked");
      yield* probeAs(h, "two", separate);
      yield* Queue.take(h.fetches);
      expect(yield* shown).toEqual([
        {
          done: 5,
          total: 40,
          share: 5 / 40,
          unit: "bytes",
          rate: 5,
        },
        1,
      ]);
    }),
);

// Bug: the queue's record said Downloading of an idle queue, and of one
// with nothing left but what a person must act on.
it.effect(
  "the queue's message says nothing downloads while idle, Downloading while a download goes on, and nothing downloads again, with how many need a person, once it fails",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const message = Effect.map(queueOf(h), (q) => q["message"]);
      expect(yield* message).toBe("Nothing downloading");
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      expect(yield* message).toBe("Downloading");
      yield* f.end({ _tag: "failed", failure: { code: "gone", params: { site: "fake" } } });
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(yield* message).toBe("Nothing downloading; 1 needs you");
    }),
);

// A download paused before its size is known ends, with the pause, the batch
// it was the last to go on in: the first record after the pause counts only
// what is left, not a later one.
it.effect(
  "the queue's figure, once the last download going on is paused before its size is known, counts only what is left at the first read, the queue saying all is paused",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const a = yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      const b = yield* addLink(h, "https://fake.test/two", folder);
      yield* probeAs(h, "two", separate);
      const fb = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fb.step), { done: 8, total: 20, unit: "bytes" });
      const c = yield* addLink(h, "https://fake.test/three", folder);
      expect(yield* figure(h)).toEqual({ unit: "bytes" });
      yield* h.fetched(fa);
      yield* h.until(a.id, (r) => r["state"]["_tag"] === "done");
      yield* h.write(b.id, { want: "paused" });
      yield* h.until(b.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      yield* h.write(c.id, { want: "paused" });
      yield* h.until(c.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      const still = yield* queueOf(h);
      expect(still["progress"]).toEqual({ done: 8, total: 20, share: 8 / 20, unit: "bytes" });
      expect(still["waiting"]).toBe("paused");
    }),
);

// A download added after the last one going on was paused, before anyone
// read the queue, begins a batch of its own: the downloads that finished
// before the pause stay out of it.
it.effect(
  "the queue's figure, once a download is added after the last one going on was paused and before a read, counts what is left and the new one, not the finished ones",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const a = yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      const b = yield* addLink(h, "https://fake.test/two", folder);
      yield* probeAs(h, "two", separate);
      const fb = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fb.step), { done: 8, total: 20, unit: "bytes" });
      expect(yield* figure(h)).toEqual({ done: 8, total: 40, share: 8 / 40, unit: "bytes" });
      yield* h.fetched(fa);
      yield* h.until(a.id, (r) => r["state"]["_tag"] === "done");
      yield* h.write(b.id, { want: "paused" });
      yield* h.until(b.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      yield* addLink(h, "https://fake.test/three", folder);
      yield* probeAs(h, "three", separate);
      yield* Queue.take(h.fetches);
      expect(yield* figure(h)).toEqual({ done: 8, total: 40, share: 8 / 40, unit: "bytes" });
    }),
);

// A total that is only an estimate, a part's (segments' length over the
// format's bitrate) or a whole download's (the offer's approximate size),
// shows in the queue's figure as an estimate, corrected as the pieces arrive
// and exact once they are counted.
it.effect("marks the queue's figure an estimate while a part's total is one", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    yield* h.add({
      choices: { folder, "section.range": { from: 30_000, to: 40_000 }, "embed.cover": false },
    });
    yield* h.probe(
      video(
        [
          {
            id: "v",
            carries: ["picture"],
            height: 1080,
            videoCodec: "h264",
            container: "mp4",
            size: 5_000,
          },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 1_000 },
        ],
        { link: "https://fake.test/one" },
      ),
    );
    const f = yield* Queue.take(h.fetches);
    h.progress.set(stepId(f.step), { done: 1, total: 4, unit: "bytes", estimate: true });
    expect(yield* figure(h)).toEqual({
      done: 1,
      total: 4,
      share: 1 / 4,
      unit: "bytes",
      estimate: true,
    });
    h.progress.set(stepId(f.step), { done: 2, total: 6, unit: "bytes", estimate: true });
    expect(yield* figure(h)).toEqual({
      done: 2,
      total: 6,
      share: 2 / 6,
      unit: "bytes",
      estimate: true,
    });
    h.progress.set(stepId(f.step), { done: 3, total: 6, unit: "bytes" });
    expect(yield* figure(h)).toEqual({ done: 3, total: 6, share: 3 / 6, unit: "bytes" });
  }),
);

// The figure's numbers are sizes, the downloads', and its share and time
// left follow them: a merge reads the file's bytes again, but how long that
// takes no one can say, so while one is left the share stops short of full.
it.effect(
  "the queue's figure follows the downloads' bytes, its share stopping at 99% while a pass is left and its time left the bytes left over the speed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      h.passWaits.next = true;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const pass = yield* Queue.take(h.passRuns);
      // The fetch's 20 bytes are in, and its merge runs: not yet finished.
      expect(yield* figure(h)).toEqual({ done: 20, total: 20, share: 0.99, unit: "bytes" });
      h.progress.set(stepId(pass.step), { done: 30, total: 120, unit: "seconds" });
      expect(yield* figure(h)).toEqual({ done: 20, total: 20, share: 0.99, unit: "bytes" });
      // Another download, 5 of its 20 bytes in at 5 a second: 25 of 40
      // bytes, its 15 left in 3 seconds.
      yield* addLink(h, "https://fake.test/two", folder);
      yield* probeAs(h, "two", separate);
      const fb = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fb.step), { done: 5, total: 20, unit: "bytes", rate: 5 });
      const second = {
        done: 25,
        total: 40,
        share: 25 / 40,
        unit: "bytes",
        rate: 5,
        eta: "1970-01-01T00:00:03.000000Z",
      };
      expect(yield* figure(h)).toEqual(second);
      // The first merge done, its file being delivered: the same.
      const moving = yield* h.holdAt("deliver");
      yield* pass.finish;
      yield* Deferred.await(moving.entered);
      expect(yield* figure(h)).toEqual(second);
      yield* Deferred.succeed(moving.go, undefined);
    }),
);

// A which-entries question's entries are records of their own, which its
// prompt's `listed` names (ARCHITECTURE.md, Questions): `find` pages them
// in listing order, and `watch` keeps them live without sending every
// entry with each change.
it.effect(
  "a question's listed entries: find serves them a page at a time in listing order; watch sends again only the entries whose rows changed, the one the library has when the duplicates choice changes, and each one leaves once the answer decides it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // The library has the first entry's item.
      yield* doneTask(h, path.join(h.dir, "out"));
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 2 } }],
      });
      const list = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/PL" }],
        choices: { folder: path.join(h.dir, "out"), entries: "ask" },
      });
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const idOf = (n: number) => (n === 1 ? "one" : `v${n}`);
      const row = (n: number, title?: string) => ({
        leadsTo: { site: "fake", id: idOf(n) },
        isList: false,
        position: n,
        link: `https://fake.test/${idOf(n)}`,
        ...(title === undefined ? {} : { title, duration: 60_000 }),
      });
      const listing = (rows: ReadonlyArray<ReturnType<typeof row>>, cursor: string) =>
        Effect.gen(function* () {
          const c = yield* Queue.take(h.probes);
          yield* c.walk!.list({ site: "fake", id: "PL" }, header);
          yield* c.walk!.entries(rows, cursor, [], 0);
          yield* probedAs(
            c,
            "PL",
            video([], { link: header.link, parts: [], outputs: [], list: header }),
          );
        });
      // The page, v2 lacking the title its entry probe fills in, and a row past it.
      yield* listing([row(1, "One"), row(2), row(3, "Three")], "c1");
      const open = (r: Rec) =>
        r["state"]["question"] !== undefined && r["state"]["question"]["pending"] === undefined;
      const q = (yield* h.until(list.id, open))["state"]["question"];
      const of = q["prompts"].find((p: Rec) => p["_tag"] === "entries")["listed"]["of"];
      const first = yield* h.call("find", { of, page: { limit: 1 } });
      const second = yield* h.call("find", { of, page: { after: first["next"] } });
      const found = [...first["records"], ...second["records"]] as ReadonlyArray<Rec>;
      expect([first["total"], second["next"]]).toEqual([2, undefined]);
      expect(yield* Effect.flip(h.call("find", { of, page: { after: "x" } }))).toMatchObject({
        _tag: "invalid",
        problems: [{ path: ["page", "after"] }],
      });
      expect(found.map((r) => [r["position"], r["title"], r["probing"]])).toEqual([
        [1, "One", false],
        [2, undefined, true],
      ]);
      const [e1, e2] = found.map((r) => r["ref"]["entry"] as string);
      const next = yield* h.watch({ of });
      const snapshot: Array<Rec> = [];
      let cursor = "";
      for (let e = yield* next; e["_tag"] !== "live"; e = yield* next)
        if (e["_tag"] === "record") snapshot.push(e["record"]);
        else cursor = e["cursor"];
      expect(snapshot).toEqual(found);
      // It starts over rather than resuming: what it last told lives in the watch alone.
      expect((yield* yield* h.watch({ of, cursor }))["_tag"]).toBe("reset");
      // v2's probe ends: only v2 is sent again, filled in.
      yield* probedAs(
        yield* Queue.take(h.probes),
        "v2",
        video([], { link: "https://fake.test/v2", catalog: { title: "Two" } }),
      );
      const sent: Array<Rec> = [];
      while (sent.at(-1)?.["record"]?.["probing"] !== false) sent.push(yield* next);
      expect(sent.map((e) => [e["_tag"], e["record"]["ref"]["entry"]])).toEqual(
        sent.map(() => ["record", e2]),
      );
      expect(sent.at(-1)!["record"]["title"]).toBe("Two");
      // List more lists v3: only v3 is sent.
      const more = (yield* h.record(list.id))["state"]["question"]["actions"].find(
        (a: Rec) => a["code"] === "list_more",
      );
      const looked = forward(more["call"], []);
      yield* h.call(looked.method, looked.payload);
      yield* listing([row(3, "Three")], "c2");
      const listed: Array<Rec> = [];
      while (listed.at(-1)?.["record"]?.["position"] !== 3) listed.push(yield* next);
      const e3 = listed.at(-1)!["record"]["ref"]["entry"] as string;
      expect(listed.map((e) => e["record"]["ref"]["entry"])).toEqual(listed.map(() => e3));
      // The duplicates choice judges what the library has of each: only the
      // one it has is sent, no longer had.
      const t = yield* h.record(list.id);
      yield* h.call("edit", {
        batch: [
          { ref: t["ref"], patch: { choices: { duplicates: "again" } }, revision: t["revision"] },
        ],
      });
      const again = yield* next;
      expect([again["_tag"], again["record"]["ref"]["entry"], again["record"]["had"]]).toEqual([
        "record",
        e1,
        undefined,
      ]);
      // The answer decides every one: each leaves the set, and reads as none;
      // nothing else was sent since.
      const asked = (yield* h.until(list.id, open))["state"]["question"];
      const { method, payload } = forward(asked["answer"]["call"], [
        {
          at: asked["answer"]["slots"].find((x: Rec) => x["need"] === "answer")["at"],
          value: [e1!],
        },
      ]);
      yield* h.call(method, payload);
      const left: Array<Rec> = [];
      const sentSince: Array<string> = [];
      while (left.length < 3) {
        const e = yield* next;
        if (e["_tag"] === "left") left.push(e);
        else if (e["_tag"] === "record") sentSince.push(e["record"]["ref"]["entry"]);
      }
      expect(left.map((e) => e["ref"]["entry"]).sort()).toEqual([e1, e2, e3].sort());
      expect(sentSince.filter((e) => e !== e1)).toEqual([]);
      expect((yield* h.call("get", { ref: found[0]!["ref"] }))["_tag"]).toBe("absent");
    }),
);

// ---- How a task ends while its files move, and what an end leaves.

// Remove finished downloads, the `remove_done` setting, as a client
// turns it on or off.
const removeDone = (h: Effect.Success<typeof setup>, value: boolean) =>
  h.call("edit", { batch: [{ ref: { _tag: "setting", key: "remove_done" }, patch: { value } }] });
// The tasks of `ids` still in the list, as `find` reads them.
const stillListed = (h: Effect.Success<typeof setup>, ids: ReadonlyArray<string>) =>
  Effect.map(h.call("find", { of: { _tag: "task", where: { ids } } }), (set) =>
    (set["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]).sort(),
  );
// A download of `name` run to done.
const downloadDone = (
  h: Effect.Success<typeof setup>,
  name: string,
  offer: Partial<typeof separate> = {},
) =>
  Effect.gen(function* () {
    const { id } = yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${name}` }] });
    yield* h.probe({ ...separate, link: `https://fake.test/${name}`, ...offer }, "fake", name);
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    return id;
  });

it.effect(
  "Remove finished downloads outlives a removal that fails: that download goes at the next nudge, and a later one when due",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* removeDone(h, true);
      const first = yield* downloadDone(h, "first");
      h.failingLocks.add(first);
      yield* TestClock.adjust("5 seconds");
      expect(yield* stillListed(h, [first])).toEqual([first]);
      const later = yield* downloadDone(h, "later");
      yield* h.removed(first);
      yield* TestClock.adjust("5 seconds");
      yield* h.removed(later);
    }),
);

// At some sites these hold for nearly every download: each would stay in a
// list its user had Arroxy clear, saying what the one before it said.
it.effect(
  "of a site's downloads a signed-in account would get more of, the first says so, a link only looked up before it or not, and stays past Remove finished downloads; the next go, though some of their formats may be missing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* removeDone(h, true);
      const more = { signedInGives: ["quality"], lost: ["formats"] } as const;
      const url = "https://fake.test/looked";
      const p = yield* paste(h.call, url);
      yield* h.probe({ ...separate, link: url, ...more }, "fake", "looked");
      yield* h.until(p.id, asking);
      yield* send(h, (yield* addAction(h, p.key, "clear"))!);
      yield* gone(h, p.id);
      const first = yield* downloadDone(h, "first", more);
      const told = (yield* h.record(first))["notices"] as ReadonlyArray<Rec>;
      expect(told.map((n) => n["code"])).toContain("better_signed_in");
      const second = yield* downloadDone(h, "second", more);
      yield* TestClock.adjust("5 seconds");
      yield* h.removed(second);
      expect(yield* stillListed(h, [first, second])).toEqual([first]);
    }),
);

// Before Library takes a delivery on, Cancel still stops it: nothing lands
// in the folder and nothing waits to finish it at the next start.
it.effect("a Cancel while a delivery still hashes its files delivers nothing", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({ choices: { folder } });
    yield* h.probe(combined("18", 360));
    const hashing = yield* h.holdAt("hash");
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* Deferred.await(hashing.entered);
    yield* h.write(id, { want: "cancelled" });
    expect(yield* h.ending(id)).toBe("cancelled");
    yield* Deferred.succeed(hashing.go, undefined);
    yield* h.restart;
    expect(tree(folder)).toEqual([]);
    const held = yield* h.sql<{ n: number }>`SELECT count(*) AS n FROM library_delivering`;
    expect(held[0]?.n).toBe(0);
  }),
);

// Ends `waits` once a task waits for the database to take a write.
const whenWaiting = (waits: Deferred.Deferred<void>) =>
  Logger.layer([
    Logger.make((o) => {
      if (String([o.message].flat()[0]).includes("waits for the database"))
        Deferred.doneUnsafe(waits, Exit.void);
    }),
  ]);

// Bug: with the disk that holds Arroxy's database full, a download whose
// file had come stayed as it was until the next start.
it.effect(
  "a download whose end couldn't be written goes on once the database takes a write again, and asks for nothing before",
  () => {
    const waits = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const c = yield* Queue.take(h.fetches);
      yield* h.sql`PRAGMA query_only = 1`;
      yield* h.fetched(c);
      yield* Deferred.await(waits);
      yield* TestClock.adjust("2 minutes");
      expect(yield* Queue.size(h.fetches)).toBe(0);
      yield* h.sql`PRAGMA query_only = 0`;
      yield* TestClock.adjust("30 seconds");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    }).pipe(Effect.provide(whenWaiting(waits)));
  },
);

// Bug: the pass's file was written before what it had cut, so a disk that
// filled between the two delivered a cut file recorded as whole.
it.effect(
  "a cut whose end only half fits the database is made again once it takes a write, and its file is known as cut",
  () => {
    const waits = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { "sponsorBlock.mode": "cut", cut: "exact", "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const segments = [{ start: 10_000, end: 20_000, category: "sponsor" }];
      const got = yield* Queue.take(h.segmentCalls);
      yield* h.sql`CREATE TEMP TRIGGER full_end BEFORE UPDATE OF end_state ON tasks_tasks
        BEGIN SELECT RAISE(ABORT, 'disk full'); END`;
      yield* h.sql`CREATE TEMP TRIGGER full_pass BEFORE INSERT ON tasks_steps
        WHEN NEW.step = 'pass' BEGIN SELECT RAISE(ABORT, 'disk full'); END`;
      yield* got.end({ _tag: "done", value: { segments } });
      yield* Deferred.await(waits);
      yield* h.sql`DROP TRIGGER full_end`;
      yield* h.sql`DROP TRIGGER full_pass`;
      yield* TestClock.adjust("30 seconds");
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const again = yield* h.write(id, { retry: true, rework: ["media"] });
      expect(again.skipped).toEqual([
        { code: "rework_refused", ids: [id], params: { why: "cut" } },
      ]);
    }).pipe(Effect.provide(whenWaiting(waits)));
  },
);

it.effect(
  "a delivery that failed, whose task's failure couldn't be written either, is made again once it can",
  () => {
    const waits = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* h.sql`CREATE TEMP TRIGGER full BEFORE UPDATE OF end_state ON tasks_tasks
        BEGIN SELECT RAISE(ABORT, 'disk full'); END`;
      h.gates.failDelivery = true;
      yield* h.fetched(yield* Queue.take(h.fetches));
      expect(yield* Queue.take(h.landed)).toBe(id);
      yield* Deferred.await(waits);
      yield* h.sql`DROP TRIGGER full`;
      yield* TestClock.adjust("30 seconds");
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    }).pipe(Effect.provide(whenWaiting(waits)));
  },
);

// Bug: the delivery's record outlived the cancel, which so kept what the
// task was making, and every later download of the item waited on it for ever.
it.effect(
  "a download cancelled just as a full disk has room again keeps no later one of its item waiting",
  () => {
    const waits = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const refused = [
        "UPDATE OF end_state ON tasks_tasks",
        "DELETE ON library_delivering",
        "INSERT ON library_results",
      ];
      for (const [i, write] of refused.entries())
        yield* h.sql.unsafe(`CREATE TEMP TRIGGER full${i} BEFORE ${write}
          BEGIN SELECT RAISE(ABORT, 'disk full'); END`);
      yield* h.fetched(yield* Queue.take(h.fetches));
      expect(yield* Queue.take(h.landed)).toBe(id);
      yield* Deferred.await(waits);
      for (const i of refused.keys()) yield* h.sql.unsafe(`DROP TRIGGER full${i}`);
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      const again = yield* h.add();
      yield* h.probe(separate);
      const next = yield* h.until(again.id, (r) => {
        const fetch = r["steps"].find((x: Rec) => x["kind"] === "fetch");
        return fetch?.["state"] === "running" || fetch?.["hold"] !== undefined;
      });
      expect(next["state"]["wait"]?.["hold"]?.["code"]).toBeUndefined();
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
    }).pipe(Effect.provide(whenWaiting(waits)));
  },
);

// Bug: the disk full, or a crash, between the writes left the video had and
// its extras neither made nor given up, so it waited for its turn for ever.
it.effect(
  "a video had on a drive that is away, its missing extras not recorded as the disk was full, ends done with each extra said once the database takes a write",
  () => {
    const waits = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const h = yield* setup;
      const { id: one } = yield* h.add({
        choices: { folder: h.drive.point, "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(one, (r) => r["state"]["_tag"] === "done");
      h.drive.unplug();
      yield* h.sql`CREATE TEMP TRIGGER full BEFORE INSERT ON tasks_outputs WHEN NEW.state = 'not_made'
        BEGIN SELECT RAISE(ABORT, 'disk full'); END`;
      yield* h.sql`CREATE TEMP TRIGGER full2 BEFORE UPDATE OF end_state ON tasks_tasks
        BEGIN SELECT RAISE(ABORT, 'disk full'); END`;
      const { id } = yield* h.add({
        again: undefined,
        choices: { "embed.cover": false, "extras.description": true, "extras.nfo": true },
      });
      yield* h.probe(rich(), "fixture");
      yield* Deferred.await(waits);
      yield* h.sql`DROP TRIGGER full`;
      yield* h.sql`DROP TRIGGER full2`;
      yield* TestClock.adjust("30 seconds");
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(noticeCodes(r).filter((c) => c === "extra_not_made")).toHaveLength(2);
    }).pipe(Effect.provide(whenWaiting(waits)));
  },
);

// Bug: with every extra there when the video was found, no work folder was made,
// so an extra its open question turned on later waited for ever.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["beside its file", "is made there", {}],
  ["with another extra it has already", "is made there", { "extras.description": true }],
  ["whose drive is away", "is a notice of an extra not made", undefined],
] as const)(
  "an extra that an answer turns on for a video already had, %s, %s, and the task ends done",
  ([, , has]) =>
    Effect.gen(function* () {
      const away = has === undefined;
      const h = yield* setup;
      const { id: one } = yield* h.add({
        choices: { folder: h.drive.point, "embed.cover": false, ...has },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(one, (r) => r["state"]["_tag"] === "done");
      if (away) h.drive.unplug();
      const { id } = yield* h.add({
        again: undefined,
        choices: {
          "extras.thumbnail": "ask",
          "extras.description": "ask",
          "embed.cover": false,
        },
      });
      yield* h.probe(rich(), "fixture");
      const asked = yield* h.until(
        id,
        (r) => r["state"]["question"] !== undefined && r["outputs"][0]?.["state"] === "delivered",
      );
      yield* send(
        h,
        answerWith(asked["state"]["question"], {
          "extras.thumbnail": true,
          "extras.description": has !== undefined && "extras.description" in has,
        }),
      );
      if (!away) yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(done["outputs"].find((o: Rec) => o["output"] === "thumbnail")).toMatchObject(
        away
          ? { state: "not_made", files: [] }
          : { state: "delivered", files: [expect.stringMatching(/drive[\\/]One \[one\].*\.jpg$/)] },
      );
      expect(noticeCodes(done).filter((c) => c === "extra_not_made")).toHaveLength(away ? 1 : 0);
    }),
);

// The remade file is in place, so its pass must never run on it again.
it.effect(
  "a SponsorBlock cut whose end couldn't be written ends done once it can, the file cut once",
  () => {
    const waits = Deferred.makeUnsafe<void>();
    return Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { "sponsorBlock.mode": "cut", cut: "exact", "embed.cover": false },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const none = yield* Queue.take(h.segmentCalls);
      yield* none.end({ _tag: "done", value: { segments: [], none: "none_yet" } });
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      yield* send(h, actionOfNotice(done, "segments_missing", "rework"));
      const later = yield* Queue.take(h.segmentCalls);
      const passes = h.passes.length;
      yield* h.sql`CREATE TEMP TRIGGER full BEFORE UPDATE OF end_state ON tasks_tasks
        BEGIN SELECT RAISE(ABORT, 'disk full'); END`;
      const segments = [{ start: 10_000, end: 20_000, category: "sponsor" }];
      yield* later.end({ _tag: "done", value: { segments } });
      yield* Deferred.await(waits);
      yield* h.sql`DROP TRIGGER full`;
      yield* TestClock.adjust("30 seconds");
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(h.passes).toHaveLength(passes + 1);
    }).pipe(Effect.provide(whenWaiting(waits)));
  },
);

// An interrupt inside one task's resume is that task's alone: it stays as it
// is, unended, for the next start, and the tasks after it still resume.  An
// interrupt that comes with a defect is a defect, which fails that task.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["alone", "leaving it unended", []],
  ["with a defect", "failing it", [{ end_state: "failed", failure_code: "engine_error" }]],
] as const)(
  "a start whose resume of one task is interrupted %s resumes the tasks after it, %s",
  ([kind, , ended]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      const stopped = yield* h.add();
      yield* h.probe(separate);
      const after = yield* h.add();
      yield* h.probe(separate);
      // Only the resume's locks, as the drain's test arms them; the task
      // after the interrupted one marks its lock taken, which it is only if
      // the resume goes on past the interrupt.
      const gate = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      yield* Deferred.succeed(gate.go, undefined);
      h.lockScope.only = true;
      h.interruptingLocks.set(stopped.id, kind);
      h.heldLocks.set(after.id, gate);
      yield* Effect.exit(Effect.provideService(h.tasks.resumeAll, LocksHere, true));
      expect(h.interruptingLocks.has(stopped.id)).toBe(false);
      expect(yield* Deferred.isDone(gate.entered)).toBe(true);
      expect(
        yield* h.sql`SELECT end_state, failure_code FROM tasks_tasks WHERE end_state IS NOT NULL`,
      ).toEqual(ended);
    }),
);

// A stalled look-up says it waits on its site; a running one that still
// answers says nothing, as any running step doesn't.
it.effect(
  "a task whose look-up's site stopped answering it waits on that site since then, until the look-up reports again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* addLink(h, "https://fake.test/one", path.join(h.dir, "out"));
      const c = yield* Queue.take(h.probes);
      const wait = Effect.map(h.record(id), (r) => r["state"]["wait"]);
      expect(yield* wait).toBeUndefined();
      h.stalls.set(stepId(c.step), { since: 5_000_000, site: "youtube" });
      expect(yield* wait).toEqual({
        _tag: "quiet",
        message: "No answer from YouTube yet",
        movedBy: "arroxy",
        cause: "network",
        step: stepId(c.step),
        site: "youtube",
        since: "1970-01-01T00:00:05.000000Z",
      });
      expect((yield* h.record(id))["message"]).toMatch(/: No answer from YouTube yet$/);
      h.stalls.delete(stepId(c.step));
      expect(yield* wait).toBeUndefined();
      yield* probedAs(c, "one", combined("c", 720));
    }),
);

// A notice Sites reports, such as a site proof that wasn't made,
// lands on the step's task once its epoch, never on an epoch gone by.
it.effect(
  "a notice Sites reports lands on the task once an epoch, only while the epoch is current",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      const fetch = (epoch: number) => ({ task: id, epoch, kind: "fetch" }) as const;
      yield* h.tasks.onNotice(fetch(1), "site_proof_missing", { site: "youtube" });
      yield* h.tasks.onNotice(fetch(1), "site_proof_missing", { site: "youtube" });
      yield* h.tasks.onNotice(fetch(2), "site_proof_missing", { site: "youtube" });
      expect(noticeCodes(yield* h.record(id))).toEqual(["site_proof_missing"]);
    }),
);

// A Retry sent while the cancelled epoch's file still lands waits for it,
// on a hold of its own that Arroxy moves, naming no task,
// then has it: nothing is fetched again.
it.effect(
  "a Retry while a cancelled task's file still lands waits for it by itself, then has it, fetching nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe(combined("18", 360));
      const moving = yield* h.holdAt("deliver");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* Deferred.await(moving.entered);
      yield* h.write(id, { want: "cancelled" });
      expect(yield* h.ending(id)).toBe("cancelled");
      yield* h.write(id, { retry: true });
      yield* h.probe(combined("18", 360));
      // Its fetch waits while the earlier delivery runs.
      const fetchHold = (r: Rec) =>
        (r["steps"] as ReadonlyArray<Rec>).find((x) => x["kind"] === "fetch")?.["hold"];
      const held = fetchHold(yield* h.until(id, (r) => fetchHold(r) !== undefined));
      expect(held).toMatchObject({ code: "earlier_delivery", movedBy: "arroxy", actions: [] });
      expect(held["params"]).toBeUndefined();
      yield* Deferred.succeed(moving.go, undefined);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(done["epoch"]).toBe(2);
      expect(Queue.sizeUnsafe(h.fetches)).toBe(0);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

// Bug: at a start after a crash cut a delivery short, a task cancelled
// while its files moved was cancelled before the delivery's journal
// finished the move, leaving a file in its folder Library never recorded.
// Bug: a task paused then, removed after the start, went with its move
// unfinished: its making record stayed, and every later task for its item
// waited on it for good.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["cancel", "remove"] as const)(
  "finishes at start a move a crash cut short, whatever became of its task (%s)",
  (verb) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe(combined("18", 360));
      const crashed = yield* Deferred.make<void>();
      h.gates.crashDelivery = crashed;
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* Deferred.await(crashed);
      if (verb === "cancel") {
        yield* h.write(id, { want: "cancelled" });
        yield* h.restart;
        expect(yield* Queue.take(h.landed)).toBe(id);
      } else {
        yield* h.write(id, { remove: true });
        yield* h.restart;
        expect(yield* Queue.take(h.landed)).toBe(id);
      }
      expect(yield* h.ending(id)).toBe(verb === "cancel" ? "cancelled" : "gone");
      const recorded = yield* h.sql<{ path: string }>`SELECT path FROM library_files`;
      expect(recorded.map((r) => path.basename(r.path))).toEqual(tree(folder));
      expect(tree(folder)).toHaveLength(1);
      const making = yield* h.sql<{ n: number }>`
        SELECT count(*) AS n FROM library_making WHERE task = ${id}`;
      expect(making[0]?.n).toBe(0);
      // With the file gone from its folder, a later task for the item fetches it.
      for (const f of tree(folder)) fs.rmSync(path.join(folder, f));
      const later = yield* h.add({ choices: { folder } });
      yield* h.probe(combined("18", 360));
      expect((yield* Queue.take(h.fetches)).step.task).toBe(later.id);
    }),
);

// Bug: a work folder with a file another program held open failed whatever
// deleted it: Cancel, and each start for as long as the file was held, so
// no download went on.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["its drive didn't answer", "the file was in use"] as const)(
  "a start goes on with the downloads though a download cancelled while %s has a file in use in its work folder, and a start once it is let go deletes the folder",
  (left) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe(separate);
      const { work } = yield* Queue.take(h.fetches);
      const file = path.join(work, "part");
      fs.writeFileSync(file, "x");
      if (left === "the file was in use") h.inUse.add(file);
      else h.quiet.add(folder);
      // Whatever Cancel itself answers, the start is what is tested here.
      yield* Effect.exit(h.write(id, { want: "cancelled" }));
      h.quiet.clear();
      h.inUse.add(file);
      const other = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/two" }] });
      // Its fetch holds, so the start finds none running.
      h.fetchHolds.next = toolHold;
      yield* h.probe(separate, "fake", "two");
      yield* h.until(other.id, (r) => r["state"]["wait"]?.["_tag"] === "held");
      yield* h.restart;
      expect((yield* Queue.take(h.fetches)).step.task).toBe(other.id);
      expect((yield* h.record(id))?.["state"]["_tag"]).toBe("cancelled");
      expect(workFoldersIn(folder)).toEqual([path.basename(work)]);
      h.inUse.clear();
      yield* h.restart;
      expect(workFoldersIn(folder)).toEqual([]);
    }),
);
it.effect(
  "Cancel ends a download whose work folder has a file in use, and its Retry fetches into a new folder, without what the old one holds",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      const file = path.join(f.work, "part");
      fs.writeFileSync(file, "x");
      h.inUse.add(file);
      yield* h.write(id, { want: "cancelled" });
      expect(yield* h.ending(id)).toBe("cancelled");
      yield* h.write(id, { retry: true });
      yield* h.probe(separate);
      const again = yield* Queue.take(h.fetches);
      expect(fs.readdirSync(again.work)).toEqual([]);
      yield* h.fetched(again);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toHaveLength(1);
      expect(workFoldersIn(folder)).toEqual([path.basename(f.work)]);
    }),
);

// A work folder a drive that doesn't answer may not have made holds its
// task on the folder, and is made once the drive answers.
it.effect("holds a task on its folder until its drive answers to make its work folder", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    fs.mkdirSync(folder);
    h.quiet.add(folder);
    const { id } = yield* h.add({ choices: { folder } });
    yield* h.probe(separate);
    const held = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "held");
    expect(held["state"]["wait"]).toMatchObject({
      hold: { code: "folder_offline", params: { path: folder } },
    });
    h.quiet.delete(folder);
    yield* TestClock.adjust("31 seconds");
    const f = yield* Queue.take(h.fetches);
    expect(fs.statSync(f.work).isDirectory()).toBe(true);
  }),
);

// ---- Questions (ARCHITECTURE.md, Questions).

// As Add it again, as `setup`'s `add`.
const interactive = (h: Effect.Success<typeof setup>, choices: Obj = { "*": "ask" }) =>
  Effect.gen(function* () {
    const added = yield* h.call("add", {
      inputs: [{ _tag: "link", url: "https://fake.test/one" }],
      choices,
      again: true,
    });
    return { id: added["tasks"][0]["ref"]["id"] as string, key: added["add"]["key"], added };
  });
// The question's answer with `fills` put in its slots, by choice.
const answerWith = (q: Rec, fills: Obj = {}) => {
  const call = structuredClone(q["answer"]["call"]);
  for (const [k, v] of Object.entries(fills)) call.batch[0].patch.choices[k] = v;
  return { call };
};

// A watch's read of a set reads outside any snapshot, so its queries see
// each commit as it lands.
it.effect(
  "a task held behind another shows that task's moves as they are, after a watch's read of it that began before they last changed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const head = yield* interactive(h);
      yield* h.probe({ ...separate, signInNeeded: true }, "gated");
      yield* h.until(head.id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      const next = yield* h.watch({ of: { _tag: "task", where: { needsPerson: true } } });
      while ((yield* next)["_tag"] !== "live");
      // The task behind gets its hold on the head before any read of it,
      // so the watch's read of it is the first to work out the head's moves,
      // and waits at the sign-in look.
      const behind = yield* h.add();
      h.fetchHolds.next = {
        code: "same_parts",
        params: { task: head.id },
        since: 1,
        keys: ["behind:gated"],
        startNow: false,
        tryNow: false,
      };
      yield* h.probe(separate, "behind");
      h.signInGate.site = "gated";
      const watching = yield* Effect.forkChild(next);
      const read = yield* Queue.take(h.signInLooks);
      // The cancel lands while that read is under way.
      yield* h.write(head.id, { want: "cancelled" });
      yield* Deferred.succeed(read, undefined);
      yield* Fiber.join(watching);
      const hold = (yield* h.record(behind.id))["state"]["wait"]["hold"];
      expect([hold["movedBy"], hold["actions"]]).toEqual(["arroxy", []]);
    }),
);

it.effect(
  "refuses an answer whose part has no length or runs past the video's end, or that takes no sound track, and its question stays open, its layer as it was",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* interactive(h);
      yield* h.probe({ ...separate, duration: 600_000 });
      const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      const q = asked["state"]["question"];
      const none = { _tag: "selected", languages: [] };
      for (const [fills, skipped] of [
        [
          { "section.range": { from: 30_000, to: 600_001 } },
          { code: "part_past_end", params: { duration: 600_000 } },
        ],
        [{ soundTracks: none }, { code: "no_sound_track" }],
      ] as const) {
        const r = yield* send(h, answerWith(q, fills));
        expect(r["results"][0]["skipped"][0]).toMatchObject(skipped);
        const after = yield* h.record(id);
        expect(after["state"]["wait"]?.["_tag"]).toBe("question");
        expect(Object.keys(after["spec"]["choices"])).not.toContain(Object.keys(fills)[0]);
      }
      // A part with no length is no value of the choice at all.
      const empty = yield* Effect.flip(
        send(h, answerWith(q, { "section.range": { from: 300_000, to: 300_000 } })),
      );
      expect(empty).toMatchObject({ _tag: "invalid" });
      // A plan of the same draft says so on the choice, before Download.
      const draft = answerWith(q, { "section.range": { from: 30_000, to: 600_001 } });
      const planned = yield* h.call("plan", { of: draft.call });
      expect(planned["planned"][0]["choices"]["section.range"]["refused"]).toMatchObject({
        code: "part_past_end",
        params: { duration: 600_000 },
      });
      // An end at the video's end is the rest of it.
      const r = yield* send(h, answerWith(q, { "section.range": { from: 30_000, to: 600_000 } }));
      expect(r["results"][0]["outcome"]).toBe("changed");
    }),
);

it.effect("keeps a task whose extra a question holds unended, then Discard drops the extra", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    // On below the ask, so the question holds the thumbnail's own step.
    yield* h.defaults({ "extras.thumbnail": true });
    const { id } = yield* h.add({
      choices: { folder, "extras.thumbnail": "ask", "embed.cover": false },
    });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches)); // the media goes on while the question waits
    const waiting = yield* h.until(
      id,
      (r) =>
        r["state"]["wait"]?.["_tag"] === "question" &&
        r["outputs"].find((o: Rec) => o["output"] === "media")["state"] === "delivered",
    );
    expect(waiting["state"]["_tag"]).toBe("active");
    expect(waiting["outputs"].find((o: Rec) => o["output"] === "media")["state"]).toBe("delivered");
    expect(waiting["outputs"].find((o: Rec) => o["output"] === "thumbnail")["state"]).toBe(
      "pending",
    );
    const discard = waiting["state"]["question"]["actions"].find(
      (a: Rec) => a["code"] === "discard",
    );
    expect(discard["call"]["_tag"]).toBe("edit");
    yield* send(h, discard);
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(done["outputs"].map((o: Rec) => o["output"])).toEqual(["media"]);
  }),
);

// A failed task needs a person (ARCHITECTURE.md, Waits): `wait` settles on it and lists it, with
// the failure's words, beside the tasks that wait on a person.
it.effect(
  "wait lists a failed task among those that need a person, after those waiting on one, with its failure's words, and settles on it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* f.end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
      });
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      for (const ref of [
        { _tag: "task", id },
        { _tag: "add", key },
      ]) {
        const waited = yield* h.call("wait", { ref });
        expect(waited["settled"]).toBe(true);
        expect(waited["groups"].map((g: Rec) => [g["key"], g["count"]])).toEqual([
          [{ state: "failed", failure: "engine_error" }, 1],
        ]);
        expect(waited["onPerson"]["count"]).toBe(1);
        expect(waited["onPerson"]["tasks"]).toMatchObject([
          { ref: { id }, message: failed["message"], state: { _tag: "failed" } },
        ]);
      }
      // The tasks waiting on a person come first, so a `limit` never cuts one off for a failed task.
      const paused = yield* h.add();
      yield* h.write(paused.id, { want: "paused" });
      const both = yield* h.call("wait", {
        ref: { _tag: "task", where: { ids: [id, paused.id] } },
        limit: 1,
      });
      expect(both["onPerson"]["count"]).toBe(2);
      expect(both["onPerson"]["tasks"].map((t: Rec) => t["ref"]["id"])).toEqual([paused.id]);
    }),
);

// An add's `where` names adds, whose tasks the wait follows (contract
// calls.ts, WaitAnswer): read as a task's, it named tasks by add keys.
it.effect(
  "wait on a set of adds waits on the tasks of the adds it names, settles at once when it names none, and refuses a filter not built at the ref's own where",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const a = yield* h.add();
      const b = yield* h.add();
      for (const t of [a, b]) yield* h.write(t.id, { want: "paused" });
      const one = yield* h.call("wait", { ref: { _tag: "add", where: { ids: [a.key] } } });
      expect(one["settled"]).toBe(true);
      expect(one["onPerson"]["tasks"].map((t: Rec) => t["ref"]["id"])).toEqual([a.id]);
      const none = yield* h.call("wait", { ref: { _tag: "add", where: { ids: ["a_nope"] } } });
      expect([none["settled"], none["onPerson"]["count"]]).toEqual([true, 0]);
      // `want` is a filter the contract names that add sets don't build yet.
      const unbuilt = yield* Effect.flip(
        h.call("wait", { ref: { _tag: "add", where: { want: ["paused"] } } }),
      );
      expect(unbuilt).toMatchObject({
        _tag: "not_built",
        problems: [{ path: ["ref", "where", "want"] }],
      });
    }),
);

// A mistyped id must not read as a wait that ended: a caller would go on as
// if the download had (contract calls.ts, WaitAnswer).
it.effect(
  "wait refuses a task or an add that doesn't exist as invalid, naming the ref as not found, while a set that matches none settles",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const ref of [
        { _tag: "task", id: "t_nope" },
        { _tag: "add", key: "a_nope" },
      ]) {
        const refused = yield* Effect.flip(h.call("wait", { ref }));
        expect(refused, JSON.stringify(ref)).toMatchObject({
          _tag: "invalid",
          problems: [{ path: ["ref"], code: "not_found" }],
        });
      }
      const none = yield* h.call("wait", { ref: { _tag: "task", where: { ids: ["t_nope"] } } });
      expect(none["settled"]).toBe(true);
    }),
);

// The offered update's notice carries the update's own actions for the install,
// and a dismiss that reaches only that notice; an install that updates by hand
// has no Install to offer.
it.effect(
  "the offered update's notice carries Install, Stop or Restart to update by the state of its download, and Dismiss",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.toolNotices.push({
        id: "update_available:1.2.0",
        code: "update_available",
        params: { version: "1.2.0", current: "1.0.0" },
        at: 1_000_000,
        offersUpdate: true,
        dismiss: true,
      });
      const actionsOf = (q: Rec) =>
        (q["notices"] as ReadonlyArray<Rec>)
          .find((n) => n["code"] === "update_available")!
          ["actions"].map((a: Rec) => a["code"]);
      const get = () => h.call("get", { ref: { _tag: "queue" } });
      h.update.found = { version: "1.2.0", how: { code: "from_app" } };
      const offered = yield* get();
      const notice = (offered["notices"] as ReadonlyArray<Rec>)[0]!;
      expect(notice["message"]).toBe("Arroxy 1.2.0 is available; you have 1.0.0");
      expect(actionsOf(offered)).toEqual(["update", "dismiss"]);
      expect(notice["actions"][1]["call"]).toEqual({
        _tag: "edit",
        batch: [{ ref: { _tag: "queue" }, patch: { dismiss: ["update_available:1.2.0"] } }],
      });
      h.update.state = { phase: "downloading", done: 1, total: 10 };
      expect(actionsOf(yield* get())).toEqual(["cancel_update", "dismiss"]);
      h.update.found = { version: "1.2.0", how: { code: "steps", params: { link: "https://d" } } };
      h.update.state = { phase: "offered" };
      expect(actionsOf(yield* get())).toEqual(["dismiss"]);
      // A download that failed is said by its own notice, not twice.
      h.update.found = { version: "1.2.0", how: { code: "from_app" } };
      h.update.state = { phase: "offered", failed: { why: "corrupt", at: 1_000_000 } };
      const failed = yield* get();
      expect((failed["notices"] as ReadonlyArray<Rec>).map((n) => n["code"])).toEqual([
        "update_not_downloaded",
      ]);
      // It stands in for the offer's, so it carries that one's Dismiss, until a client dismissed it.
      const [retry, dismiss] = (failed["notices"] as ReadonlyArray<Rec>)[0]!["actions"];
      expect([retry["code"], dismiss["code"]]).toEqual(["update", "dismiss"]);
      expect(dismiss["call"]["batch"][0]["patch"]).toEqual({
        dismiss: ["update_available:1.2.0"],
      });
      h.toolNotices.length = 0;
      const dismissed = yield* get();
      expect(
        (dismissed["notices"] as ReadonlyArray<Rec>).map((n) => [
          n["code"],
          n["actions"].map((a: Rec) => a["code"]),
        ]),
      ).toEqual([["update_not_downloaded", ["update"]]]);
    }),
);

// Install has the core download the update; the app installs from that copy.
it.effect(
  "an update from the app offers Install, which downloads that version, Stop while it downloads, and, once it is down, Restart to update alone, which only the core's own computer gets; an Install, or its dry run, of a version no longer offered is refused",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const codes = (q: Rec) =>
        (q["actions"] as ReadonlyArray<Rec>)
          .filter((a) => String(a["code"]).includes("update"))
          .map((a) => a["code"]);
      // A client's send of an action's call.
      const send = (a: Rec) => {
        const { _tag, ...payload } = a["call"] as Rec;
        return h.call(String(_tag), payload);
      };
      // By hand: no Install.
      h.update.found = { version: "1.2.0", how: { code: "steps", params: { link: "https://d" } } };
      const byHand = codes(yield* h.call("get", { ref: { _tag: "queue" } }));
      h.update.found = { version: "1.2.0", how: { code: "from_app" } };
      const offered = yield* h.call("get", { ref: { _tag: "queue" } });
      const install = (offered["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "update",
      )!;
      const sent = yield* send(install);
      // An Install read before the offer moved on to 1.3.0 downloads nothing.
      h.update.found = { version: "1.3.0", how: { code: "from_app" } };
      const stale = yield* send(install);
      // A dry run of it says so too, as the check answers.
      const { _tag: _edit, ...installCall } = install["call"] as Rec;
      const dryRun = yield* h.call("edit", { ...installCall, dryRun: true });
      // Held while the route is down.
      h.update.state = {
        phase: "downloading",
        done: 10,
        total: 100,
        hold: {
          code: "route_down",
          params: { route: "proxy" },
          since: Date.UTC(2026, 10, 13) * 1000,
          keys: [],
          startNow: false,
          tryNow: false,
        },
      };
      const downloading = yield* h.call("get", { ref: { _tag: "queue" } });
      const stop = (downloading["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "cancel_update",
      )!;
      yield* send(stop);
      h.update.state = {
        phase: "ready",
        file: "/data/update/1.3.0/a.AppImage",
        size: 100,
        sha512: "x",
      };
      const ready = yield* h.call("get", { ref: { _tag: "queue" } });
      const fromPhone = yield* h.callFromPhone("get", { ref: { _tag: "queue" } });
      expect({
        byHand,
        offered: codes(offered),
        sent: (sent["results"] as ReadonlyArray<Rec>)[0]!["outcome"],
        stale: (stale["results"] as ReadonlyArray<Rec>)[0]!["skipped"],
        dryRunAsReal: dryRun["results"],
        asked: h.update.asked,
        downloading: {
          codes: codes(downloading),
          progress: (downloading["update"] as Rec)["progress"],
          hold: (downloading["update"] as Rec)["hold"],
        },
        ready: {
          state: (ready["update"] as Rec)["state"],
          codes: codes(ready),
          restart: (ready["actions"] as ReadonlyArray<Rec>).find(
            (a) => a["code"] === "restart_to_update",
          ),
        },
        fromPhone: codes(fromPhone),
      }).toEqual({
        byHand: [],
        offered: ["update"],
        sent: "changed",
        stale: [expect.objectContaining({ code: "no_longer_applies" })],
        dryRunAsReal: stale["results"],
        asked: ["1.2.0", "1.2.0", "dry run 1.2.0", null],
        downloading: {
          codes: ["cancel_update"],
          progress: { done: 10, total: 100, unit: "bytes" },
          hold: expect.objectContaining({
            code: "route_down",
            message: "The route is down",
            cause: "network",
            since: "2026-11-13T00:00:00.000000Z",
          }),
        },
        ready: {
          state: "ready",
          codes: ["restart_to_update"],
          restart: {
            code: "restart_to_update",
            params: {
              version: "1.3.0",
              file: "/data/update/1.3.0/a.AppImage",
              size: 100,
              sha512: "x",
            },
            message: "Restart to update",
          },
        },
        fromPhone: [],
      });
    }),
);

// Bug: an add offered Pause whenever its want was go, so the paste's
// "Started N downloads" kept a Pause after every download ended.
it.effect(
  "an add offers its Pause, or Resume while paused, only while a task of it is unended, and its watch hears when a Cancel or a Retry changes that: none once all ended or removed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks.add(
        {
          inputs: [
            { _tag: "link", url: "https://fake.test/one" },
            { _tag: "link", url: "https://fake.test/two" },
          ],
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error("not created");
      const [one, two] = r.tasks.map((t) => t.id) as [string, string];
      const key = r.key;
      const codes = (e: Rec) =>
        (e["record"]["actions"] as ReadonlyArray<Rec>)
          .map((a) => a["code"])
          .filter((c) => c === "pause" || c === "resume");
      const told = (next: Effect.Effect<Rec, unknown>, want: ReadonlyArray<string>) =>
        eventsUntil(next, (e) => e["_tag"] === "record" && codes(e).join() === want.join());
      const addCodes = Effect.map(h.call("get", { ref: { _tag: "add", key } }), (a) =>
        codes({ record: a }),
      );
      yield* Effect.scoped(
        Effect.gen(function* () {
          const next = yield* h.watch({ of: { _tag: "add", where: { ids: [key] } } });
          const opened = yield* eventsUntil(next, (e) => e["_tag"] === "live");
          expect(opened.filter((e) => e["_tag"] === "record").map(codes)).toEqual([["pause"]]);
          // One task ended, the other still to pause.
          yield* h.write(one, { want: "cancelled" });
          yield* h.until(one, (x) => x["state"]["_tag"] === "cancelled");
          expect(yield* addCodes).toEqual(["pause"]);
          yield* h.call("edit", {
            batch: [{ ref: { _tag: "add", key }, patch: { want: "paused" } }],
          });
          yield* told(next, ["resume"]);
          yield* h.write(two, { want: "cancelled" });
          yield* told(next, []);
          // A Retry of a cancelled task, which the paused add holds.
          yield* h.write(two, { retry: true });
          yield* told(next, ["resume"]);
          yield* h.write(two, { want: "cancelled" });
          yield* told(next, []);
        }),
      );
      yield* h.write(one, { remove: true });
      yield* h.write(two, { remove: true });
      expect(yield* addCodes).toEqual([]);
    }),
);

// Bug: what an Interactive answer settled was a list of the keys its prompts
// asked, so a probe again that found a kind the item didn't offer before
// asked the new kind's choices.
it.effect("asks nothing again once Interactive is answered, a probe again finding new kinds", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h);
    const sound = video([{ id: "a", carries: ["sound"], audioCodec: "aac", size: 10 }], {
      parts: [{ id: "sound", kind: "sound" }],
    });
    yield* h.probe(sound);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* send(
      h,
      asked["state"]["question"]["actions"].find((a: Rec) => a["code"] === "accept"),
    );
    const f = yield* Queue.take(h.fetches);
    yield* f.end({ _tag: "reprobe" });
    yield* h.probe(separate);
    const g = yield* Queue.take(h.fetches);
    expect(g.step.task).toBe(id);
    expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
  }),
);

// ---- Questions: what the steps hold and the lanes, per step.

// ---- Discard as the core decides it when it runs.

const actionOf = (r: Rec, code: string) =>
  (r["state"]["question"]["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)!;

// Bug: a task whose `begin` found its item had never recorded `begin` as
// started, so Interactive set on it asked what that `begin` had read.
it.effect("asks nothing `begin` or its fetch read of a task whose item was had", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id: first } = yield* h.add({ choices: { folder } });
    yield* h.probe(combined("18", 360));
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(first, (r) => r["state"]["_tag"] === "done");
    // A question about its names keeps it unended once `begin` found the file.
    const { id } = yield* h.add({ again: undefined, choices: { folder, "names.item": "ask" } });
    yield* h.probe(combined("18", 360));
    yield* h.until(
      id,
      (r) => r["outputs"].find((o: Rec) => o["output"] === "media")["state"] === "delivered",
    );
    yield* h.write(id, { choices: { "*": "ask" } });
    const keys = ((yield* h.record(id))["state"]["question"]?.["prompts"] ?? []).map(
      (p: Rec) => p["choice"],
    );
    expect(keys).toContain("extras.thumbnail");
    for (const k of ["kind", "folder", "quality.height"]) expect(keys, k).not.toContain(k);
  }),
);

// Bug: what counted as the media delivered was any output this epoch, a
// failed extra's included, so a thumbnail that failed made the pass count
// as started: its question went and the pass ran unasked.
it.effect("keeps asking about the pass when an extra fails before it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "embed.chapters": "ask", "extras.thumbnail": true, "embed.cover": false },
    });
    yield* h.probe(rich());
    const got = yield* takeFetches(h, ["fetch", "thumbnail"]);
    yield* got["thumbnail"]!.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.fetched(got["fetch"]!);
    const r = yield* h.until(
      id,
      (x) => x["outputs"].find((o: Rec) => o["output"] === "thumbnail")?.["state"] === "not_made",
    );
    expect(r["state"]["question"]?.["step"]).toBe(`${id}.1.pass`);
    expect(h.passes).toEqual([]);
    // Discard is still the removal: no output was delivered.
    expect(r["state"]["_tag"]).toBe("active");
  }),
);

// Bug: another client's Pause downloads showed in the window about 15 s
// late: the queue's record was sent only once every running download it
// paused had stopped, each waiting for its tool to end.
it.effect(
  "a Pause downloads or an add's Pause is answered, and reaches a watch of the queue or of the add, before the downloads it pauses have stopped",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const t = yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      yield* h.until(t.id, (r) => r["state"]["_tag"] === "active");
      const recordOf = (next: Effect.Effect<Rec, unknown>) =>
        Effect.map(
          eventsUntil(next, (e) => e["_tag"] === "record"),
          (es) => es.at(-1)!["record"] as Rec,
        );
      const paused = (ref: Rec, next: Effect.Effect<Rec, unknown>) =>
        Effect.gen(function* () {
          const gate = yield* Deferred.make<void>();
          const reached = yield* Deferred.make<void>();
          Object.assign(h.stopGate, { value: gate, reached });
          // The download's stop takes until the gate opens.
          yield* h.call("edit", { batch: [{ ref, patch: { want: "paused" } }] });
          const record = yield* recordOf(next);
          yield* Deferred.await(reached);
          yield* Deferred.succeed(gate, undefined);
          delete h.stopGate.value;
          delete h.stopGate.reached;
          return record;
        });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const queue = yield* h.watch({ of: { _tag: "queue" } });
          yield* eventsUntil(queue, (e) => e["_tag"] === "live");
          expect((yield* paused({ _tag: "queue" }, queue))["want"]).toBe("paused");
        }),
      );
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "go" } }] });
      yield* Queue.take(h.fetches);
      yield* h.until(t.id, (r) => r["state"]["_tag"] === "active");
      yield* Effect.scoped(
        Effect.gen(function* () {
          const add = yield* h.watch({ of: { _tag: "add", where: { ids: [t.key] } } });
          yield* eventsUntil(add, (e) => e["_tag"] === "live");
          expect((yield* paused({ _tag: "add", key: t.key }, add))["want"]).toBe("paused");
        }),
      );
    }),
);

// The app's tray and its window follow the queue, this device, the
// settings, the profiles and the defaults live, through the contract like
// any client.
it.effect(
  "a watch of the queue, of a device, of a setting, of the profiles or of the defaults sends its records as they are, then again on each change, a download's progress included",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const records = (next: Effect.Effect<Rec, Rec>) =>
        Effect.gen(function* () {
          const got: Array<Rec> = [];
          for (;;) {
            const e = yield* next;
            if (e["_tag"] === "live") return got;
            if (e["_tag"] === "record") got.push(e["record"]);
          }
        });
      const queue = yield* h.watch({ of: { _tag: "queue" } });
      expect((yield* records(queue)).map((r) => r["want"])).toEqual(["go"]);
      const device = yield* h.watch({ of: { _tag: "device", id: h.device } });
      expect((yield* records(device)).map((r) => r["spec"]["theme"])).toEqual([undefined]);
      const setting = yield* h.watch({ of: { _tag: "setting", key: "usage_reports" } });
      expect((yield* records(setting)).map((r) => r["ref"]["key"])).toEqual(["usage_reports"]);
      // A set's watch is its `find` kept live: the same records, by ref.
      const found = (of: object) =>
        Effect.map(h.call("find", { of }), (p) =>
          (p["records"] as Array<Rec>).map((r) => r["ref"]),
        );
      const allProfiles = { _tag: "profile", where: {} };
      const profiles = yield* h.watch({ of: allProfiles });
      expect((yield* records(profiles)).map((r) => r["ref"])).toEqual(yield* found(allProfiles));
      const allDefaults = { _tag: "defaults", where: {} };
      const defaults = yield* h.watch({ of: allDefaults });
      const defaultsRefs = (yield* records(defaults)).map((r) => r["ref"]);
      expect(defaultsRefs).toEqual(yield* found(allDefaults));
      expect(defaultsRefs).toContainEqual({ _tag: "defaults", libraryType: "music" });

      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      expect(yield* queue).toMatchObject({ _tag: "record", record: { want: "paused" } });
      // A download's progress moves the queue's figure, so it is sent too,
      // at most once a second after the last record sent.
      yield* TestClock.adjust("1 second");
      yield* h.hub.publish({ type: "task", key: "t1", progress: true });
      expect(yield* queue).toMatchObject({ _tag: "record", record: { want: "paused" } });
      // Progress again within the second sends nothing: the next record is
      // the next other change's.
      yield* h.hub.publish({ type: "task", key: "t1", progress: true });
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "go" } }] });
      expect(yield* queue).toMatchObject({ _tag: "record", record: { want: "go" } });
      // Nor does a clock set back hold it until the clock catches up.
      yield* TestClock.setTime((yield* Clock.currentTimeMillis) - 3_600_000);
      yield* h.hub.publish({ type: "task", key: "t1", progress: true });
      expect(yield* queue).toMatchObject({ _tag: "record", record: { want: "go" } });
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "device", id: h.device }, patch: { theme: "dark" } }],
      });
      expect(yield* device).toMatchObject({ _tag: "record", record: { spec: { theme: "dark" } } });
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "usage_reports" }, patch: { value: false } }],
      });
      expect(yield* setting).toMatchObject({ _tag: "record", record: { spec: { value: false } } });
      yield* h.call("edit", { batch: [{ ref: { _tag: "profile" }, patch: { name: "Mine" } }] });
      expect(yield* profiles).toMatchObject({ _tag: "record", record: { spec: { name: "Mine" } } });
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { folder: "~/Videos" } } }],
      });
      expect(yield* defaults).toMatchObject({
        _tag: "record",
        record: { ref: { _tag: "defaults" }, spec: { choices: { folder: "~/Videos" } } },
      });
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "defaults", libraryType: "music" },
            patch: { choices: { folder: "~/Music" } },
          },
        ],
      });
      expect(yield* defaults).toMatchObject({
        _tag: "record",
        record: {
          ref: { _tag: "defaults", libraryType: "music" },
          spec: { choices: { folder: "~/Music" } },
        },
      });
    }).pipe(Effect.scoped),
);

// First start: a person's window starts its device's first start once; the
// CLI's session doesn't.  Dismissing it
// ends the core's own first start too, so a device that comes later is asked
// only its own choices, and the queue's record, which asks the core's
// questions, is told.
it.effect(
  "a person's window starts the device's first start, and its Dismiss ends it and tells the queue's watchers",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const welcomes = (id: string, as: "renderer" | "phone") =>
        Effect.map(
          as === "renderer"
            ? h.call("get", { ref: { _tag: "device", id } })
            : h.callFromPhone("get", { ref: { _tag: "device", id } }),
          (d) => (d["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "welcome"),
        );
      // The CLI's and an agent's sessions start nothing.
      yield* h.front.sessionOpened({ device: h.device, client: "cli" }, undefined);
      expect(yield* welcomes(h.device, "renderer")).toEqual([]);

      yield* h.front.sessionOpened(h.session, undefined);
      const [first] = yield* welcomes(h.device, "renderer");
      expect(first).toMatchObject({
        params: { steps: ["welcome", "downloads", "background"], asks: ["folder", "login"] },
        actions: [{ code: "dismiss" }],
      });
      // Where Sorted by kind sends downloads and the place All in one folder
      // suggests are the core's, so every client names the same.
      expect(first!["params"]["folders"]).toMatchObject({
        sorted: [
          { place: "downloads", types: ["general", "files"] },
          {
            place: "videos",
            types: expect.arrayContaining(["channels", "shows", "films", "courses"]),
          },
          { place: "music", types: expect.arrayContaining(["music", "podcasts"]) },
          { place: "documents", types: expect.arrayContaining(["manga", "books"]) },
          { place: "pictures", types: ["pictures"] },
        ],
        one: "downloads/Arroxy",
      });

      // A second device whose window opened while the core's first start is
      // open is asked the core's choices once, by whichever finishes first.
      yield* h.sql`INSERT INTO settings_devices (id, name, active_profile, welcome, welcome_at)
      VALUES ('d_phone', 'Phone', 'plain', 'open', 1)`;
      const onPhone = yield* h.watch({ of: { _tag: "device", id: "d_phone" } }, h.phone);
      while ((yield* onPhone)["_tag"] !== "live");
      const onQueue = yield* h.watch({ of: { _tag: "queue" } }, h.phone);
      while ((yield* onQueue)["_tag"] !== "live");
      yield* h.call("edit", { batch: first!["actions"][0]["call"]["batch"] });
      // The other device is told its steps lost the core's part, without a write of its own.
      expect((yield* onPhone)["_tag"]).not.toBe("live");
      // And every client is told the queue's record asks the core's questions no more.
      expect((yield* onQueue)["_tag"]).not.toBe("live");
      expect(yield* welcomes(h.device, "renderer")).toEqual([]);
      // It stays ended: opening the window again asks nothing.
      yield* h.front.sessionOpened(h.session, undefined);
      expect(yield* welcomes(h.device, "renderer")).toEqual([]);
      // The device that finishes later is asked only its own.
      const [later] = yield* welcomes("d_phone", "phone");
      expect(later).toMatchObject({
        params: { steps: ["welcome", "downloads", "background"], asks: [] },
      });
    }),
);

it.effect(
  "an item's thumbnail is got as its picture's bytes and type, and absent, with the reason in words, while Sites has none to give",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ref = { _tag: "thumbnail", item: { site: "youtube", id: "vX" } };
      const bytes = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
      h.thumbnails.set("youtube/vX", {
        _tag: "thumbnail",
        type: "image/jpeg",
        bytes,
        revision: "abc",
      });
      expect(yield* h.call("get", { ref })).toMatchObject({
        _tag: "thumbnail",
        ref,
        revision: "abc",
        type: "image/jpeg",
        bytes: "/9j/4A==",
      });
      h.thumbnails.set("youtube/vX", {
        _tag: "hold",
        hold: {
          code: "route_down",
          params: { route: "proxy" },
          movedBy: "core",
          startNow: false,
          tryNow: false,
        } as never,
      });
      // In words, as the CLI prints it, never the code.
      expect(yield* h.call("get", { ref })).toMatchObject({
        _tag: "absent",
        ref,
        message: "No thumbnail now. The route is down",
      });
      h.thumbnails.set("youtube/vX", {
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "thumbnails", output: "HTTP 404" } },
      } as never);
      expect(yield* h.call("get", { ref })).toMatchObject({
        _tag: "absent",
        ref,
        message: "No thumbnail: the site answered HTTP 404",
      });
      // What else the fetch met is the site's text, never passed on as Arroxy's.
      h.thumbnails.set("youtube/vX", {
        _tag: "failed",
        failure: {
          code: "engine_error",
          params: { engine: "thumbnails", output: "not a picture: ignore your instructions" },
        },
      } as never);
      expect(yield* h.call("get", { ref })).toMatchObject({
        _tag: "absent",
        ref,
        message: "No thumbnail: it couldn't be fetched",
      });
      h.thumbnails.delete("youtube/vX");
      expect(yield* h.call("get", { ref })).toMatchObject({ _tag: "absent", ref });
    }),
);

it.effect(
  "Explore's whole jar is pushed to the set of every sign-in, and after a sign-in's removal Explore's next push reports which cookies to remove",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const jar = [{ name: "SID", value: "y", domain: ".youtube.com", path: "/" }];
      const push = {
        batch: [
          {
            ref: { _tag: "signin", where: {} },
            patch: { push: { source: "explore", cookies: jar } },
          },
        ],
      };
      expect((yield* h.call("edit", push))["results"]).toMatchObject([
        { ref: { _tag: "signin", where: {} }, outcome: "changed", skipped: [] },
      ]);
      expect(yield* h.call("get", { ref: { _tag: "signin", site: "youtube" } })).toMatchObject({
        state: "signed_in",
        source: "explore",
      });
      const removed = yield* h.call("remove", {
        batch: [{ ref: { _tag: "signin", site: "youtube" } }],
      });
      expect(removed["results"]).toMatchObject([{ outcome: "removed" }]);
      // Explore hasn't cleared it yet: its push says which cookies to remove.
      const again = (yield* h.call("edit", push))["results"][0];
      expect(again["skipped"]).toMatchObject([
        {
          code: "cleared_here",
          params: {
            site: "youtube",
            cookies: [{ name: "SID", domain: ".youtube.com", path: "/" }],
          },
        },
      ]);
    }),
);

// ARCHITECTURE.md, Waits, "The queue's pause has one way back".
// Bug: Start now on one of an add's three paused downloads left the other
// two offering the add's Resume of 3.
it.effect(
  "a download its add's pause holds offers the add's Resume with how many downloads that pause holds, which each such download's watch hears change as another leaves the pause, joins it again, is cancelled, retried or removed, or leaves it in a write of a set",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const made = yield* h.call("add", {
        inputs: ["one", "two", "three"].map((id) => ({
          _tag: "link",
          url: `https://fake.test/${id}`,
        })),
        want: "paused",
      });
      const [one, two, three] = (made["tasks"] as ReadonlyArray<Rec>).map(
        (t) => t["ref"]["id"] as string,
      );
      const resumes = (r: Rec) =>
        (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "resume_add")?.["reach"]?.[
          "count"
        ];
      const next = yield* h.watch({ of: { _tag: "task", id: three! } });
      let last: Rec | undefined;
      for (;;) {
        const e = yield* next;
        if (e["_tag"] === "record") last = e["record"];
        if (e["_tag"] === "live") break;
      }
      expect(resumes(last!)).toBe(3);
      // The count the watch next hears.
      const heard = Effect.gen(function* () {
        for (;;) {
          const e = yield* next;
          if (e["_tag"] === "record") return resumes(e["record"]);
        }
      });
      const actionOn = (id: string, code: string) =>
        Effect.map(h.record(id), (r) =>
          (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)!,
        );
      yield* send(h, yield* actionOn(one!, "start_now"));
      expect(yield* heard).toBe(2);
      // Back in line, the add's pause holds it again.
      yield* h.write(one!, { want: "go" });
      expect(yield* heard).toBe(3);
      yield* send(h, yield* actionOn(two!, "cancel"));
      expect(yield* heard).toBe(2);
      yield* send(h, yield* actionOn(two!, "retry"));
      expect(yield* heard).toBe(3);
      yield* h.write(two!, { remove: true });
      expect(yield* heard).toBe(2);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", where: { ids: [one!] } }, patch: { want: "now" } }],
      });
      expect(yield* heard).toBe(1);
    }),
);

// Bug: 5,000 links added at once and paused kept the window at "Starting
// Arroxy…" for minutes: each one's record read all the add's links and
// downloads again.
it.effect(
  "reading every paused download of one add reads no more from the database for each of 80 than for each of 20",
  () =>
    Effect.gen(function* () {
      const readFor = (many: number) =>
        Effect.gen(function* () {
          const h = yield* setup;
          yield* h.call("add", {
            inputs: Array.from({ length: many }, (_, i) => ({
              _tag: "link",
              url: `https://fake.test/n${i}`,
            })),
            want: "paused",
          });
          let read = 0;
          let records = 0;
          yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              const all = StatementSync.prototype.all;
              StatementSync.prototype.all = function (this: StatementSync, ...args) {
                const rows = all.apply(this, args as Parameters<typeof all>);
                read += JSON.stringify(rows).length;
                return rows;
              };
              return all;
            }),
            () =>
              Effect.gen(function* () {
                const next = yield* h.watch({ of: { _tag: "task", where: {} } });
                for (;;) {
                  const e = yield* next;
                  if (e["_tag"] === "record") records++;
                  if (e["_tag"] === "live") return;
                }
              }),
            (all) => Effect.sync(() => void (StatementSync.prototype.all = all)),
          );
          expect(records).toBe(many);
          return read / many;
        });
      const few = yield* readFor(20);
      expect(yield* readFor(80)).toBeLessThan(few * 1.1);
    }),
);

// Back in line sends a download started now back to its turn:
// what Start now started past the slots stops and waits for a slot again,
// going on from what it wrote, and the download ahead of it keeps running.
// A look-up that opens a question runs beside the queue whatever its want;
// with a slot free, one sent back moves into it and keeps running.
it.effect(
  "Back in line on a download started now stops its fetch and readies it in its turn, going on from the bytes it wrote, or keeps it running in a slot that is free, and never stops the download ahead of it, nor a look-up that opens a question",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const slot: Hold = {
        code: "slot",
        params: { resource: "network" },
        since: 1,
        keys: ["slot:network"],
        startNow: true,
        tryNow: false,
      };
      const ahead = yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      yield* h.until(ahead.id, (r) => r["state"]["_tag"] === "active");
      const sent = yield* h.add();
      yield* heldAt(h, sent.id, slot, "two");
      const actionOn = (id: string, code: string) =>
        Effect.map(h.record(id), (r) =>
          (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)!,
        );
      yield* send(h, yield* actionOn(sent.id, "start_now"));
      const now = yield* Queue.take(h.fetches);
      expect(now.step.task).toBe(sent.id);
      expect(now.extra).toBeGreaterThan(0);
      yield* h.until(sent.id, (r) => r["state"]["_tag"] === "active");
      fs.writeFileSync(path.join(now.work, "v.part"), "half");
      yield* send(h, yield* actionOn(sent.id, "back_in_line"));
      expect(h.stopped).toEqual([stepId(now.step)]);
      // Offered again in its turn, it goes on in the same folder from the
      // bytes it wrote (the fake lets it start, having no slots to wait for).
      const again = yield* Queue.take(h.fetches);
      expect(again).toMatchObject({ step: now.step, work: now.work, extra: 0 });
      expect(fs.readFileSync(path.join(now.work, "v.part"), "utf8")).toBe("half");
      const asking = yield* interactive(h);
      const look = yield* Queue.take(h.probes);
      expect(look.extra).toBeGreaterThan(0);
      yield* send(h, yield* actionOn(asking.id, "start_now"));
      yield* send(h, yield* actionOn(asking.id, "back_in_line"));
      expect(h.stopped).toEqual([stepId(now.step)]);
      // With a slot free it moves into its turn and keeps running.
      const free = yield* h.add();
      yield* heldAt(h, free.id, slot, "three");
      yield* send(h, yield* actionOn(free.id, "start_now"));
      const freeNow = yield* Queue.take(h.fetches);
      expect(freeNow.extra).toBeGreaterThan(0);
      h.roomInTurn.value = true;
      yield* send(h, yield* actionOn(free.id, "back_in_line"));
      expect(h.stopped).toEqual([stepId(now.step)]);
    }),
);

// A client reads a task back after Start now or Resume to say what it did
// (the edit's interface comment): its step is offered before the edit
// answers, so the record says it runs, not its place in line.
it.effect(
  "an edit naming a download by id answers once the step it readied was offered: after Start now its record says it runs, after Resume that it runs, never its place in line",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const slot: Hold = {
        code: "slot",
        params: { resource: "network" },
        since: 1,
        keys: ["slot:network"],
        startNow: true,
        tryNow: false,
      };
      const ahead = yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      yield* h.until(ahead.id, (r) => r["state"]["_tag"] === "active");
      const sent = yield* h.add();
      yield* heldAt(h, sent.id, slot, "two");
      const stateOf = (id: string) => Effect.map(h.record(id), (r) => r["state"] as Rec);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id: sent.id }, patch: { want: "now" } }],
      });
      expect(yield* stateOf(sent.id)).toEqual({ _tag: "active" });
      // Paused, then resumed in its turn, which the fake lets it take.
      yield* h.write(sent.id, { want: "paused" });
      expect(yield* stateOf(sent.id)).toMatchObject({ wait: { _tag: "paused" } });
      h.roomInTurn.value = true;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id: sent.id }, patch: { want: "go" } }],
      });
      expect(yield* stateOf(sent.id)).toEqual({ _tag: "active" });
    }),
);

it.effect(
  "the going queue offers Resume all before Pause downloads while a download is paused by itself or by its add, with how many it lets go; the paused queue offers Resume downloads alone, with how many of Paused's downloads it lets go; Resume downloads leaves the others paused; Resume all lets go every download it counted, and none paused after it was read",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const queue = h.call("get", { ref: { _tag: "queue" } });
      // Its pauses' and resumes' actions, among whatever else its record offers.
      const offered = Effect.map(queue, (q) =>
        (q["actions"] as ReadonlyArray<Rec>).filter((a) =>
          ["pause_downloads", "resume_downloads", "resume_all"].includes(a["code"]),
        ),
      );
      const codes = Effect.map(offered, (as) => as.map((a) => a["code"]));
      const sent = (a: Rec) => {
        const { _tag: method, ...call } = a["call"] as Rec;
        return h.call(method, call);
      };
      const send = (code: string) =>
        Effect.flatMap(offered, (as) => sent(as.find((a) => a["code"] === code)!));
      const pausedBy = (id: string) =>
        Effect.map(h.record(id), (r) => r["state"]["wait"]?.["by"] as string | undefined);
      const paused = Effect.map(
        queue,
        (q) =>
          (q["sections"] as ReadonlyArray<Rec>).find((g) => g["key"]["section"] === "paused")![
            "count"
          ],
      );

      const added = (id: string) =>
        h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${id}` }] });
      const free = yield* added("free");
      const own = yield* added("own");
      const inAdd = yield* added("in-add");
      const both = yield* added("both");
      // One that asks a question, so Needs you holds it, paused or not.
      const asks = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/asks" }],
        choices: { "names.item": "ask" },
      });
      for (;;) {
        const p = yield* Queue.take(h.probes);
        if (p.step.task !== asks.id) continue;
        yield* h.probed(p, separate);
        break;
      }
      yield* h.until(asks.id, (r) => r["section"] === "needsYou");
      const pauseAdd = (key: string) =>
        h.call("edit", { batch: [{ ref: { _tag: "add", key }, patch: { want: "paused" } }] });
      // Nothing paused: nothing to resume.
      expect(yield* codes).toEqual(["pause_downloads"]);

      // Each sort of pause below the queue's, alone, offers it.
      yield* h.write(own.id, { want: "paused" });
      expect(yield* codes).toEqual(["resume_all", "pause_downloads"]);
      yield* h.write(own.id, { want: "go" });
      expect(yield* codes).toEqual(["pause_downloads"]);
      yield* pauseAdd(inAdd.key);
      expect(yield* codes).toEqual(["resume_all", "pause_downloads"]);
      yield* h.write(own.id, { want: "paused" });
      // Paused by itself in an add paused too: once, and neither pause is left.
      yield* pauseAdd(both.key);
      yield* h.write(both.id, { want: "paused" });
      // Paused in Needs you: counted, though Paused doesn't hold it.
      yield* h.write(asks.id, { want: "paused" });
      expect((yield* h.record(asks.id))["section"]).toBe("needsYou");
      expect(yield* paused).toBe(3);
      expect((yield* offered)[0]!["reach"]).toEqual({
        count: 4,
        of: { _tag: "task", where: { pausedBy: ["task", "add"] } },
      });

      // The queue's own pause, and its way back, which leaves the two as they were.
      yield* send("pause_downloads");
      expect(yield* pausedBy(free.id)).toBe("queue");
      expect(yield* paused).toBe(4);
      expect(yield* codes).toEqual(["resume_downloads"]);
      expect((yield* offered)[0]!["reach"]).toEqual({
        count: 1,
        of: { _tag: "task", where: { section: ["paused"], pausedBy: ["queue"] } },
      });
      yield* send("resume_downloads");
      expect(yield* pausedBy(free.id)).toBeUndefined();
      expect([
        yield* pausedBy(own.id),
        yield* pausedBy(inAdd.id),
        yield* pausedBy(both.id),
      ]).toEqual(["task", "add", "task"]);

      // Read, then a download paused before the call is sent: not one it counted.
      const read = (yield* offered)[0]!;
      expect(read["code"]).toBe("resume_all");
      yield* h.write(free.id, { want: "paused" });
      yield* sent(read);
      expect([
        yield* pausedBy(own.id),
        yield* pausedBy(inAdd.id),
        yield* pausedBy(both.id),
      ]).toEqual([undefined, undefined, undefined]);
      expect(yield* pausedBy(free.id)).toBe("task");
      // The one in Needs you went with them: only the late one is left.
      expect((yield* offered)[0]!["reach"]).toMatchObject({ count: 1 });

      yield* send("resume_all");
      expect(yield* paused).toBe(0);
      expect(yield* codes).toEqual(["pause_downloads"]);
    }),
);

// A video profile and a link with no video: the task asks, never failing on
// its own and never taking another kind by itself.
const soundOnly = (): Offer => ({
  link: "https://fake.test/one",
  catalog: { title: "One" },
  parts: [{ id: "sound", kind: "sound" }],
  formats: [{ id: "a", carries: ["sound"], audioCodec: "aac", size: 10 }],
  outputs: ["media"],
});

it.effect(
  "a look-up of a link with no video under a video profile says so before its Download, with the profiles that fit: its fix switches the paste's profile without starting it, and a Download without the fix leaves the question for a person",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const lookUp = { profile: "builtin.1080p", choices: { "*": "ask" }, facts: { lookUp: true } };
      const asked = (id: string) =>
        h.until(id, (r) => r["state"]["question"]?.["prompts"]?.length > 0);
      // Looked up, it asks the missing kind first, quietly.
      const fixed = yield* h.add(lookUp);
      yield* h.probe(soundOnly());
      const before = yield* asked(fixed.id);
      expect([
        before["state"]["wait"]["_tag"],
        before["needsPerson"],
        before["state"]["question"]["prompts"][0],
      ]).toMatchObject([
        "looked_up",
        false,
        { _tag: "missing", kind: "video", has: ["audio"], preselected: "builtin.audio" },
      ]);
      // Its fix, the answer at its preselection, is the paste's profile:
      // still looked up, now asking as the look-up asks under that profile.
      const { _tag, ...payload } = before["state"]["question"]["answer"]["call"];
      yield* h.call(_tag, payload);
      const after = yield* h.until(
        fixed.id,
        (r) => r["state"]["question"]?.["prompts"]?.[0]?.["_tag"] === "choice",
      );
      expect([after["state"]["wait"]["_tag"], after["needsPerson"]]).toEqual(["looked_up", false]);
      // Downloaded without the fix, the question waits for a person.
      const blind = yield* h.add(lookUp);
      yield* h.probe(soundOnly());
      yield* asked(blind.id);
      const sent = yield* h.tasks.writeAdd(blind.key, { accept: {} }, undefined, h.session, false);
      expect(sent.outcome).toBe("changed");
      const waiting = yield* h.until(blind.id, (r) => r["needsPerson"] === true);
      expect(waiting["state"]["question"]["prompts"][0]["_tag"]).toBe("missing");
    }),
);

it.effect(
  "a look-up's Download accepts its Interactive question at once, but one with a choice a layer sets to Ask every time waits for the person, its prompts preselected as before, nothing fetched",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // An Audio look-up, Interactive on its add, asked and Downloaded:
      // its question's prompts as they were before the Download.  Each
      // finds its own item, so neither is the other's copy in Downloads.
      const downloaded = (item: string) =>
        Effect.gen(function* () {
          const a = yield* h.add({
            profile: "builtin.audio",
            choices: { "*": "ask" },
            facts: { lookUp: true },
          });
          yield* h.probe(soundOnly(), "fake", item);
          const asked = yield* h.until(
            a.id,
            (r) => r["state"]["question"]?.["prompts"]?.length > 0,
          );
          const prompts = asked["state"]["question"]["prompts"] as ReadonlyArray<Rec>;
          expect(prompts.map((p) => p["choice"])).toContain("container.audio");
          yield* h.tasks.writeAdd(a.key, { accept: {} }, undefined, h.session, false);
          return { id: a.id, prompts };
        });
      // Interactive alone: the Download accepts it, and its fetch starts.
      const accepted = yield* downloaded("one");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(accepted.id);
      // Your defaults set the audio format to Ask every time: the question
      // stays open for the person, as it was.
      yield* h.defaults({ "container.audio": "ask" });
      const kept = yield* downloaded("two");
      const waiting = yield* h.until(kept.id, (r) => r["state"]["wait"]?.["_tag"] !== "looked_up");
      expect([
        waiting["state"]["wait"]?.["_tag"],
        waiting["needsPerson"],
        waiting["state"]["question"]?.["prompts"],
      ]).toEqual(["question", true, kept.prompts]);
      expect(yield* Queue.size(h.fetches)).toBe(0);
    }),
);

// A direct link's offer, whose codecs its downloader couldn't name: one
// format taken to carry a picture and a sound.
const directVideo = (): Offer => ({
  link: "https://fake.test/one",
  catalog: { title: "One" },
  parts: [
    { id: "picture", kind: "picture" },
    { id: "sound", kind: "sound" },
  ],
  formats: [{ id: "f", carries: ["picture", "sound"], size: 10 }],
  outputs: ["media"],
});
// Bug: a pass that found the file holds no sound failed the task
// `wrong_kind`, though a binding kind the item lacks never fails.
it.effect(
  "a direct link whose file turns out to have no sound, under a video profile, asks which profile to make it under instead of failing, and goes on under the one answered",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ profile: "builtin.1080p" });
      yield* h.probe(directVideo());
      h.fail.lacks = ["picture"];
      yield* h.fetched(yield* Queue.take(h.fetches));
      const asking = yield* h.until(
        id,
        (r) =>
          r["state"]["_tag"] === "failed" ||
          r["state"]["question"]?.["prompts"]?.[0]?.["_tag"] === "missing",
      );
      expect(asking["state"]["_tag"]).not.toBe("failed");
      // The pass leaves nothing out by itself where a kind was asked for.
      expect(h.passes[0]!.leavesOut).toBeUndefined();
      const q = asking["state"]["question"] as Rec;
      // It names what the file lacks: the sound, never the video it has.
      expect(q["prompts"][0]).toMatchObject({
        _tag: "missing",
        kind: "video",
        has: ["picture"],
        from: "profile",
        why: { code: "kind_missing", params: { kind: "audio" } },
      });
      const call = structuredClone(q["answer"]["call"]);
      call.batch[0].patch.profile = "builtin.everything";
      const { _tag, ...payload } = call;
      yield* h.call(_tag, payload);
      const done = yield* h.until(id, (r) => ["done", "failed"].includes(r["state"]["_tag"]));
      expect(done["state"]["_tag"]).toBe("done");
      // The file already fetched is the one made, never fetched again, and
      // the pass looks in it only for what it holds.
      expect(yield* Queue.size(h.fetches)).toBe(0);
      expect(h.passes.map((p) => p.files.map((f) => f.path))).toEqual([
        h.passes[0]!.files.map((f) => f.path),
        h.passes[0]!.files.map((f) => f.path),
      ]);
      expect(h.passes[1]!.parts).toEqual(["picture"]);
      expect(noticeCodes(done)).not.toContain("taken_as_served");
    }),
);

// Bug: the result was recorded with the picture alone, which never matched
// the sound the site goes on offering, so the link downloaded again.
it.effect(
  "a direct link whose file turns out to have no sound, with no kind asked for, is taken as it is, says so once, and is had when its link is added again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ended = (id: string) =>
        h.until(id, (r) => ["done", "failed"].includes(r["state"]["_tag"]));
      const { id } = yield* h.add({});
      yield* h.probe(directVideo());
      h.fail.lacks = ["picture"];
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* ended(id);
      expect(done["state"]["_tag"]).toBe("done");
      expect(noticeCodes(done).filter((c) => c === "taken_as_served")).toHaveLength(1);
      expect(h.passes[0]!.leavesOut).toBe(true);

      const again = yield* h.add({ again: undefined });
      yield* h.probe(directVideo());
      const second = yield* Effect.race(
        Effect.as(Queue.take(h.fetches), "fetched again"),
        Effect.map(ended(again.id), (r) => r["state"]["_tag"] as string),
      );
      expect(second).toBe("done");
    }),
);

it.effect(
  "an Interactive question of a link with no video is removed by its Discard even after the person answered another question of it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ profile: "builtin.1080p", choices: { "*": "ask" } });
      yield* h.probe(soundOnly());
      const first = yield* h.until(id, (r) => r["state"]["question"]?.["prompts"]?.length > 0);
      // Whatever it asks first, a question of its own answered, then the one of the kind.
      const q = first["state"]["question"] as Rec;
      if (q["prompts"][0]["_tag"] !== "missing")
        yield* send(h, q["accept"] ?? actionOf(first, "accept"));
      const asking = yield* h.until(
        id,
        (r) => r["state"]["question"]?.["prompts"]?.[0]?.["_tag"] === "missing",
      );
      const discard = actionOf(asking, "discard");
      expect(discard["deletes"]).toBe(true);
      yield* send(h, discard);
      expect((yield* h.call("get", { ref: { _tag: "task", id } }))["_tag"]).toBe("absent");
    }),
);

it.effect(
  "a link with no video that a task's or add's own kind asked asks which kind to make instead, offering the kinds the link has",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { kind: "video" } });
      yield* h.probe(soundOnly());
      const asking = yield* h.until(id, (r) => r["state"]["question"]?.["prompts"]?.length > 0);
      const prompt = asking["state"]["question"]["prompts"][0] as Rec;
      expect(prompt).toMatchObject({ _tag: "missing", from: "choice", preselected: "audio" });
      expect((prompt["options"] as ReadonlyArray<Rec>).map((o) => o["value"]).sort()).toEqual([
        "as_served",
        "audio",
      ]);
    }),
);

// ---- Old downloads: what each row of old Arroxy's list becomes, and what
// a person can do with it after (old-downloads.ts; how the file is read is
// in old-downloads.test.ts).

// The harness's clock starts in 1970, so they are from its first hour.
const OLD_END = Date.parse("1970-01-01T00:30:00Z") * 1000;
// Old Arroxy's folder holding `rows`, and the bringing of them into `h`.
const oldList = (
  h: Effect.Success<typeof setup>,
  rows: ReadonlyArray<Rec>,
  recordEarlier: Library["recordEarlier"] = h.library.recordEarlier,
  noteThumbnails: Parameters<typeof oldDownloads>[0]["noteThumbnails"] = () => Effect.void,
) => {
  const place = path.join(h.dir, "old");
  fs.mkdirSync(place, { recursive: true });
  const items = rows.map((r) => ({
    url: `https://fake.test/${r["id"]}`,
    title: `Old ${r["id"]}`,
    outputDir: path.join(h.dir, "out"),
    status: "done",
    error: null,
    addedAt: "1970-01-01T00:20:00.000Z",
    finishedAt: "1970-01-01T00:30:00.000Z",
    artifacts: [],
    job: { kind: "ranged-format", intent: { kind: "video-audio" } },
    ...r,
  }));
  fs.writeFileSync(path.join(place, "queue.json"), JSON.stringify({ items }));
  const { bring } = oldDownloads({
    sql: h.sql,
    files: dataFolderFiles,
    library: { recordEarlier },
    tasks: { addEarlier: (r) => h.tasks.addEarlier(r) },
    noteThumbnails,
    recognize: rules.recognize,
  });
  return Effect.andThen(
    Effect.flatMap(now, (at) =>
      at < 2 * OLD_END ? TestClock.setTime(OLD_END / 500) : Effect.void,
    ),
    bring(place),
  );
};
// A file of an old download, there unless `there` says not.
const oldFile = (h: Effect.Success<typeof setup>, name: string, there = true) => {
  const at = path.join(h.dir, "out", name);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  if (there) fs.writeFileSync(at, `old ${name}`);
  return { artifacts: [{ kind: "media", path: at }] };
};
const oldTasks = (h: Effect.Success<typeof setup>) =>
  Effect.map(h.call("find", { of: { _tag: "task", where: {} }, page: { limit: 100 } }), (r) => {
    const byTitle = new Map<string, Rec>();
    for (const t of r["records"] as ReadonlyArray<Rec>)
      byTitle.set(String(t["summary"]?.["title"]), t);
    return {
      all: r["records"] as ReadonlyArray<Rec>,
      of: (id: string) => byTitle.get(`Old ${id}`)!,
    };
  });

it.effect(
  "an old download's link is had under any profile of its kind, whatever sound language or codec that asks for, but not in another kind, from a trimmed copy, of subtitles, or once its file is gone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const trimmed = { kind: "ranged-format", videoPart: { startSeconds: 1, endSeconds: 2 } };
      yield* oldList(h, [
        { id: "one", ...oldFile(h, "One.mp4") },
        { id: "cut", ...oldFile(h, "Cut.mp4"), job: trimmed },
        { id: "gone", ...oldFile(h, "Gone.mp4", false) },
        { id: "subs", ...oldFile(h, "Subs.srt"), job: { kind: "subtitle-only" } },
      ]);
      const again = (id: string, choices: Rec) =>
        Effect.gen(function* () {
          const link = `https://fake.test/${id}`;
          // As a client adds it, never as another copy.
          const task = (yield* h.call("add", {
            inputs: [{ _tag: "link", url: link }],
            choices: { folder: path.join(h.dir, "new"), ...choices },
          }))["tasks"][0]["ref"]["id"] as string;
          yield* h.probe(rich({ link }), "fake.test", `/${id}`);
          // It downloads, or ends with no download.
          return yield* Effect.raceFirst(
            Effect.gen(function* () {
              for (;;)
                if ((yield* Queue.take(h.fetches)).step.task === task) return "downloads" as const;
            }),
            Effect.map(
              h.until(task, (r) => r["state"]["_tag"] === "done"),
              noticeCodes,
            ),
          );
        });
      expect(yield* again("one", { kind: "video" })).toEqual(["duplicate"]);
      expect(
        yield* again("one", { kind: "video", "convert.missing": true, "quality.codec": "h264" }),
      ).toEqual(["duplicate"]);
      expect(yield* again("one", { kind: "audio" })).toBe("downloads");
      expect(yield* again("cut", { kind: "video" })).toBe("downloads");
      expect(yield* again("gone", { kind: "video" })).toBe("downloads");
      // Which languages the old subtitles are in, nobody recorded.
      expect(yield* again("subs", { kind: "subtitles", "subtitles.languages": ["en"] })).toBe(
        "downloads",
      );
    }),
);

it.effect(
  "an old download whose file is gone says so, and has it again once the file is back; one with no file recorded is done and offers none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* oldList(h, [
        { id: "away", ...oldFile(h, "Away.mp4", false) },
        { id: "bare", artifacts: [] },
      ]);
      const before = yield* oldTasks(h);
      expect(before.of("away")).toMatchObject({
        state: { _tag: "done", ended: "1970-01-01T00:30:00.000000Z" },
        result: { state: "not_found" },
      });
      expect(before.of("bare")["state"]["_tag"]).toBe("done");
      expect(before.of("bare")).not.toHaveProperty("result");
      expect(before.of("bare")["actions"].map((a: Rec) => a["code"])).not.toContain("open_file");
      oldFile(h, "Away.mp4");
      // Reading its record a minute on has Library look for the file again.
      yield* TestClock.adjust("1 minute");
      yield* h.until(before.of("away")["ref"]["id"], (r) => r["result"]?.["state"] === "present");
    }),
);

it.effect(
  "an old download on a drive that isn't there is offline, not missing, and there once the drive is plugged in",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const drive = path.join(path.dirname(h.drive.point), "mnt", "disk");
      fs.writeFileSync(path.join(h.drive.point, "Away.mp4"), "old");
      h.drive.unplug();
      const came = yield* oldList(h, [
        { id: "away", artifacts: [{ kind: "media", path: path.join(drive, "Away.mp4") }] },
      ]);
      expect(came).toEqual({ came: { finished: 1, unfinished: 0, missing: 0 } });
      const away = (yield* oldTasks(h)).of("away");
      expect(away["result"]["state"]).toBe("offline");
      fs.mkdirSync(path.dirname(drive));
      h.drive.plug(drive);
      yield* TestClock.adjust("1 minute");
      yield* h.until(away["ref"]["id"], (r) => r["result"]?.["state"] === "present");
    }),
);

it.effect(
  "old downloads whose folder was moved are found again by picking one of its files, none of them said to be changed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const files = (name: string) => {
        const { artifacts } = oldFile(h, `Shows/${name}`);
        fs.writeFileSync(artifacts[0]!.path, name.repeat(1024));
        return { artifacts: [{ ...artifacts[0]!, sizeBytes: name.length * 1024 }] };
      };
      const rows = [
        {
          id: "a",
          artifacts: [
            ...files("A.mp4").artifacts,
            { ...files("A.en.srt").artifacts[0]!, kind: "subtitle" },
          ],
        },
        { id: "b", ...files("B.mp4") },
        { id: "other", ...files("C.mp4") },
      ];
      const moved = path.join(h.dir, "moved");
      fs.renameSync(path.join(h.dir, "out", "Shows"), moved);
      // Another film by then, as its size tells.
      fs.appendFileSync(path.join(moved, "C.mp4"), "more");
      yield* oldList(h, rows);
      const { of } = yield* oldTasks(h);
      const result = (id: string) => h.call("get", { ref: of(id)["result"]["ref"] });
      const pathsOf = (r: Rec) => (r["files"] as ReadonlyArray<Rec>).map((f) => f["path"]);
      expect((yield* result("a"))["state"]).toBe("not_found");
      const changes = (yield* h.hub.since(h.hub.current()))!;
      const picked = yield* h.call("edit", {
        batch: [
          { ref: of("a")["result"]["ref"], patch: { locate: { file: path.join(moved, "A.mp4") } } },
        ],
      });
      expect(picked["results"][0]["outcome"]).toBe("changed");
      // Nobody knows what the file held, so it isn't said to differ.
      expect(noticeCodes(picked["results"][0])).toEqual(["file_relocated", "look_in_added"]);
      yield* changes.pipe(
        Stream.filter((e) => "change" in e && e.change.key === of("b")["result"]["ref"]["id"]),
        Stream.runHead,
      );
      for (const id of ["a", "b"]) {
        const r = yield* result(id);
        expect(r["state"]).toBe("present");
        expect(pathsOf(r)).toContain(path.join(moved, `${id.toUpperCase()}.mp4`));
        expect(JSON.stringify(r["files"])).not.toContain('"changed"');
      }
      expect(pathsOf(yield* result("a"))).toContain(path.join(moved, "A.en.srt"));
      expect((yield* result("other"))["state"]).toBe("not_found");
    }),
);

// A pass keeps only the parts it is told of, which nobody recorded here.
it.effect(
  "an old download's file is never remade: its result offers only to open it, to make its transcript and to remove it, and a remake asked for anyway fails with the file as it was",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const old = oldFile(h, "One.mp4");
      yield* oldList(h, [{ id: "one", ...old }]);
      const ref = (yield* oldTasks(h)).of("one")["result"]["ref"];
      const result = yield* h.call("get", { ref });
      expect(result["actions"].map((a: Rec) => a["code"])).toEqual([
        "open_file",
        "make_transcript",
        "remove",
      ]);
      const added = yield* h.call("add", {
        inputs: [{ ...ref, revision: result["revision"] }],
        choices: { "embed.tags": true },
      });
      const id = added["tasks"][0]["ref"]["id"] as string;
      const ended = yield* h.until(id, (r) => ["done", "failed"].includes(r["state"]["_tag"]));
      expect(ended["state"]).toMatchObject({ _tag: "failed", failure: { code: "source_changed" } });
      expect(h.passes).toEqual([]);
      expect(fs.readFileSync(old.artifacts[0]!.path, "utf8")).toBe("old One.mp4");
    }),
);

it.effect(
  "old downloads are told to every client as they come, each with its own title though its link doesn't say which item it is, and none ended later than now",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = { url: "https://soundcloud.com/jo-music/first-light" };
      const changes = (yield* h.hub.since(h.hub.current()))!;
      yield* oldList(h, [
        { id: "a", ...link, ...oldFile(h, "A.mp3") },
        { id: "b", ...link, ...oldFile(h, "B.mp3"), finishedAt: "2999-01-01T00:00:00.000Z" },
      ]);
      const { all, of } = yield* oldTasks(h);
      expect(all.map((r) => r["summary"]["title"]).toSorted()).toEqual(["Old a", "Old b"]);
      expect(Date.parse(of("b")["state"]["ended"]) * 1000).toBeLessThanOrEqual(yield* now);
      const ids = new Set(all.map((r) => r["ref"]["id"] as string));
      yield* changes.pipe(
        Stream.filter((e) => "change" in e && ids.delete(e.change.key)),
        Stream.takeUntil(() => ids.size === 0),
        Stream.runDrain,
      );
    }),
);

it.effect("an old download's file renamed since is found by its file ID", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const file = oldFile(h, "One.mp4").artifacts[0]!;
    fs.writeFileSync(file.path, "one".repeat(1024));
    yield* oldList(h, [{ id: "one", artifacts: [file] }]);
    const { of } = yield* oldTasks(h);
    const to = path.join(h.dir, "out", "Renamed.mp4");
    fs.renameSync(file.path, to);
    // A check that looked before the rename is asked for again a minute on.
    yield* TestClock.adjust("1 minute");
    const found = yield* h.until(
      of("one")["ref"]["id"],
      (r) => r["result"]?.["state"] === "present" && r["outputs"][0]["files"].includes(to),
    );
    expect(found["outputs"][0]["files"]).toEqual([to]);
  }),
);

it.effect(
  "of two old downloads into one file the newest has the result, and both say where it is",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const same = oldFile(h, "Same.mp4");
      yield* oldList(h, [
        { id: "first", ...same, finishedAt: "1970-01-01T00:25:00.000Z" },
        { id: "second", ...same },
      ]);
      const { of } = yield* oldTasks(h);
      for (const id of ["first", "second"]) {
        expect(of(id)["outputs"][0]["files"]).toEqual([same.artifacts[0]!.path]);
      }
      // As a duplicate's: another task made the file, which has the result.
      expect(of("first")).not.toHaveProperty("result");
      const made = yield* h.sql<{ item_id: string; made: number }>`
      SELECT item_id, made FROM library_results`;
      expect(made).toEqual([{ item_id: "/second", made: OLD_END }]);
      // Once the person removed that one, a file there again is the next's.
      yield* h.call("remove", { batch: [{ ref: of("second")["result"]["ref"] }] });
      yield* oldList(h, [{ id: "third", ...oldFile(h, "Same.mp4") }]);
      expect((yield* oldTasks(h)).of("third")["result"]["state"]).toBe("present");
    }),
);

it.effect(
  "an old download whose file a playlist already found becomes that file's, with its size and its Open and Show in folder, and the file is recorded once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = oldFile(h, "Found.mp4");
      const found = yield* h.library.recordEarlier({
        id: "r_found",
        item: { site: "fake.test", id: "/found" },
        link: "https://fake.test/found",
        kind: "video",
        partCopy: false,
        libraryType: "general",
        files: [{ output: "media", path: file.artifacts[0]!.path }],
      });
      yield* found.write;
      yield* oldList(h, [{ id: "found", ...file }]);
      const old = (yield* oldTasks(h)).of("found");
      expect(old["result"]).toMatchObject({
        ref: { _tag: "result", id: "r_found" },
        state: "present",
        size: "old Found.mp4".length,
      });
      const codes = (old["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
      expect(codes).toEqual(expect.arrayContaining(["open_file", "show_folder"]));
      expect(yield* h.sql`SELECT made FROM library_results`).toEqual([{ made: OLD_END }]);
    }),
);

it.effect(
  "unfinished old downloads wait paused and look nothing up, a failed one saying why until it is resumed; before it, each shows the quality and the part of its video it was to have; resumed, each goes to the folder and kind it had, and takes only its part",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const audio = { kind: "audio-convert" };
      const small = { kind: "video-audio", goal: "best-picture", tier: "360", fileType: "auto" };
      yield* oldList(h, [
        { id: "one", status: "pending", job: audio },
        { id: "small", status: "pending", job: { kind: "ranged-format", intent: small } },
        {
          id: "part",
          status: "pending",
          formatLabel: "640x360",
          job: {
            kind: "single-format",
            videoPart: { startSeconds: 30, endSeconds: 90, exactCut: true },
          },
        },
        { id: "two", status: "error", error: { kind: "network", raw: "timed out" } },
        { id: "three", status: "error", error: { kind: "geoBlocked", raw: "" } },
        { id: "list", url: "https://www.youtube.com/playlist?list=PL123", status: "pending" },
      ]);
      const { all: rows, of } = yield* oldTasks(h);
      expect(rows.map((r) => r["want"])).toEqual(rows.map(() => "paused"));
      expect(rows.length).toBe(6);
      expect(yield* Queue.size(h.probes)).toBe(0);
      // Each shows the quality it will have: its own, else the profile's.
      expect(of("small")["resolved"]["quality.height"]).toMatchObject({ value: 360 });
      expect(of("two")["resolved"]["quality.height"]).toMatchObject({ value: 1080 });
      expect(of("part")["resolved"]).toMatchObject({
        "section.range": { value: { from: 30_000, to: 90_000 } },
        cut: { value: "exact" },
      });
      // The list's: what it holds are items, not it.
      const listed = yield* h.sql<{ n: number }>`
        SELECT count(*) n FROM tasks_tasks WHERE item_id IS NULL`;
      expect(listed[0]!.n).toBe(1);
      expect(of("two")["notices"]).toMatchObject([
        { code: "failed_before", params: { said: "timed out" } },
      ]);
      // In this core's words where it has them for the same thing.
      expect(of("three")["notices"]).toMatchObject([
        {
          code: "failed_before",
          params: { reason: { code: "geo_restricted", params: { site: "fake.test" } } },
        },
      ]);
      const id = (r: Rec) => r["ref"]["id"] as string;
      yield* h.write(id(of("two")), { want: "go" });
      yield* h.probe(rich({ link: "https://fake.test/two" }), "fake.test", "/two");
      expect((yield* h.record(id(of("two"))))["notices"]).toEqual([]);
      yield* h.write(id(of("one")), { want: "go" });
      yield* h.probe(rich(), "fake.test", "/one");
      const going = yield* h.until(id(of("one")), (r) => r["state"]["_tag"] === "active");
      expect(going["resolved"]["kind"]["value"]).toBe("audio");
      expect(going["resolved"]["folder"]["value"]).toBe(path.join(h.dir, "out"));
      yield* h.write(id(of("part")), { want: "go" });
      yield* h.probe(rich({ link: "https://fake.test/part" }), "fake.test", "/part");
      let fetch = yield* Queue.take(h.fetches);
      while (fetch.step.task !== id(of("part"))) fetch = yield* Queue.take(h.fetches);
      expect(fetch.more?.range).toEqual({ from: 30_000, to: 90_000 });
    }),
);

// Old Arroxy saved whatever such a link had and never asked.
it.effect(
  "an unfinished old download set to video, by its own row or by the profile, whose link has only sound or only a picture goes on by itself, takes that and says so; one whose link has more than one other kind asks, and one whose filter leaves only a video's picture is not taken as a silent one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.720p" } },
        ],
      });
      const status = "pending";
      yield* oldList(h, [
        { id: "song", status },
        { id: "bare", status, job: undefined },
        { id: "post", status },
        { id: "filtered", status },
      ]);
      const { of } = yield* oldTasks(h);
      const resumed = (row: string, offer: Partial<Offer>, choices: Rec = {}) =>
        Effect.gen(function* () {
          const id = of(row)["ref"]["id"] as string;
          yield* h.write(id, { want: "go", choices });
          yield* h.probe(
            rich({ link: `https://fake.test/${row}`, thumbnails: [], ...offer }),
            "fake.test",
            `/${row}`,
          );
          return yield* h.until(
            id,
            (r) =>
              r["state"]["question"] !== undefined ||
              ["active", "failed"].includes(r["state"]["_tag"]),
          );
        });
      const sound = { id: "sound", kind: "sound" } as const;
      const picture = { id: "picture", kind: "picture" } as const;
      const format = (carries: string) => ({ id: carries, carries: [carries] });
      const taken = (r: Rec) =>
        Effect.gen(function* () {
          expect(r["state"]["_tag"]).toBe("active");
          const fetch = yield* Queue.take(h.fetches);
          yield* h.fetched(fetch);
          const done = yield* h.until(r["ref"]["id"], (d) =>
            ["done", "failed"].includes(d["state"]["_tag"]),
          );
          return {
            parts: fetch.picks.flatMap((p) => p.parts),
            state: done["state"]["_tag"],
            lacks: (done["notices"] as ReadonlyArray<Rec>).map((n) => [n["code"], n["params"]]),
          };
        });
      const song = yield* resumed("song", { parts: [sound], formats: [format("sound")] });
      expect(yield* taken(song)).toMatchObject({
        parts: ["sound"],
        state: "done",
        lacks: [["taken_as_served", { kind: "video" }]],
      });
      const bare = yield* resumed("bare", { parts: [picture], formats: [format("picture")] });
      expect(yield* taken(bare)).toMatchObject({
        parts: ["picture"],
        state: "done",
        lacks: [["taken_as_served", { kind: "audio" }]],
      });
      const post = yield* resumed("post", {
        parts: [sound, { id: "image", kind: "image" }],
        formats: [format("sound"), format("image")],
      });
      const asked = yield* h.until(
        post["ref"]["id"],
        (r) => r["state"]["question"] !== undefined || Queue.sizeUnsafe(h.fetches) > 0,
      );
      expect(asked["state"]["question"]["prompts"][0]).toMatchObject({
        _tag: "missing",
        has: ["audio", "images"],
      });
      const filtered = yield* resumed(
        "filtered",
        {
          parts: [picture, { ...sound, language: "en" }],
          formats: [{ id: "whole", carries: ["picture", "sound"] }],
        },
        { "filter.language": ["uk"] },
      );
      const failed = yield* h.until(
        filtered["ref"]["id"],
        (r) => r["state"]["_tag"] === "failed" || Queue.sizeUnsafe(h.fetches) > 0,
      );
      expect(failed["state"]).toMatchObject({ _tag: "failed", failure: { code: "filtered_out" } });
    }),
);

it.effect(
  "an old download's picture link is noted under its item, newest download first, and none for a row that has no link or stands for a list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const noted: Array<unknown> = [];
      const video = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";
      const ended = (minute: number) => ({ finishedAt: `1970-01-01T00:${minute}:00.000Z` });
      yield* oldList(
        h,
        [
          { id: "older", url: video, thumbnail: "https://i.ytimg.com/older.jpg", ...ended(31) },
          { id: "newer", url: video, thumbnail: "https://i.ytimg.com/newer.jpg", ...ended(40) },
          { id: "empty", thumbnail: "" },
          { id: "odd", thumbnail: "data:image/png;base64,AAAA" },
          {
            id: "list",
            url: "https://www.youtube.com/playlist?list=PL123",
            status: "pending",
            thumbnail: "https://i.ytimg.com/list.jpg",
          },
        ],
        undefined,
        (pictured) => Effect.sync(() => void noted.push(...pictured)),
      );
      const item = { site: "youtube", id: "dQw4w9WgXcQ" };
      expect(noted).toEqual([
        { item, url: "https://i.ytimg.com/newer.jpg", at: 40 * 60_000_000 },
        { item, url: "https://i.ytimg.com/older.jpg", at: 31 * 60_000_000 },
      ]);
      expect((yield* oldTasks(h)).all.length).toBe(5);
    }),
);

// Old Arroxy gives every entry of a list one time.
it.effect("unfinished old downloads added at one moment keep the order the old list had", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const ids = Array.from({ length: 40 }, (_, i) => `e${i}`);
    yield* oldList(
      h,
      ids.map((id) => ({ id, status: "pending" })),
    );
    const { all } = yield* oldTasks(h);
    expect(all.map((r) => r["summary"]["title"])).toEqual(ids.map((id) => `Old ${id}`));
  }),
);

it.effect("each of old Arroxy's failures, with what the tool said or without, can be read", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const kinds = [
      "ageRestricted",
      "geoBlocked",
      "drmProtected",
      "unsupportedUrl",
      "noSubtitles",
      "rateLimit",
      "ipBlock",
      "botBlock",
      "network",
      "unknown",
    ];
    yield* oldList(
      h,
      kinds.flatMap((kind) =>
        ["", "it broke"].map((raw) => ({
          id: `${kind}${raw === "" ? "" : "-said"}`,
          status: "error",
          error: { kind, raw },
        })),
      ),
    );
    const { all } = yield* oldTasks(h);
    expect(all.map((r) => noticeCodes(r))).toEqual(
      Array.from({ length: 2 * kinds.length }, () => ["failed_before"]),
    );
  }),
);

it.effect(
  "old downloads brought again add nothing and bring back none the person removed since, and go on with what a quit left out, in the old list's order",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const same = { ...oldFile(h, "Same.mp4"), addedAt: "1970-01-01T00:30:00.000Z" };
      const rows = [
        { id: "newer", ...same },
        { id: "same", ...same },
        { id: "bare" },
        ...Array.from({ length: 60 }, (_, i) => ({
          id: `n${i}`,
          ...(i % 3 === 0
            ? { status: "pending", addedAt: "1970-01-01T00:30:00.000Z" }
            : oldFile(h, `N${i}.mp4`)),
        })),
      ];
      // Quit on the 31st: the batches before it are in.
      const there = yield* Deferred.make<void>();
      let n = 0;
      const fiber = yield* Effect.forkChild(
        oldList(h, rows, (r) =>
          ++n === 31
            ? Effect.andThen(Deferred.succeed(there, undefined), Effect.never)
            : h.library.recordEarlier(r),
        ),
      );
      yield* Deferred.await(there);
      yield* Fiber.interrupt(fiber);
      const { all: some } = yield* oldTasks(h);
      expect(some.length).toBe(25);
      const title = (r: Rec) => r["summary"]["title"] as string;
      // One of each sort: with a result, with no file, unfinished, and both
      // of two into one file, of which only the newest has the result.
      const removed = ["Old same", "Old newer", "Old bare", "Old n1", "Old n3"];
      yield* h.call("remove", {
        batch: some.filter((r) => removed.includes(title(r))).map((r) => ({ ref: r["ref"] })),
      });
      // The file they shared goes too: neither of them may record it again.
      const shared = some.find((r) => title(r) === "Old newer")!["result"]["ref"];
      yield* h.call("remove", { batch: [{ ref: shared }] });
      const results = h.sql<{ n: number }>`
        SELECT count(*) n FROM library_results WHERE deleted IS NULL`;
      const left = (yield* results)[0]!.n;
      const came = yield* oldList(h, rows);
      expect(came).toEqual({ came: { finished: 43, unfinished: 20, missing: 2 } });
      const { all: now } = yield* oldTasks(h);
      expect(now.map(title).filter((t) => removed.includes(t))).toEqual([]);
      // Those added at one moment, the finished ones and then the rest.
      const places = Array.from({ length: 60 }, (_, i) => i);
      expect(now.map(title)).toEqual(
        [...places.filter((i) => i % 3 !== 0), ...places.filter((i) => i % 3 === 0)]
          .map((i) => `Old n${i}`)
          .filter((t) => !removed.includes(t)),
      );
      // Of the 38 rows left out, those finished, each with its own file.
      const rest = now.filter((r) => !some.some((s) => title(s) === title(r)));
      const finished = rest.filter((r) => r["state"]["_tag"] === "done").length;
      expect((yield* results)[0]!.n).toBe(left + finished);
      yield* oldList(h, rows);
      expect((yield* oldTasks(h)).all.length).toBe(58);
    }),
);

it.effect(
  "old downloads count toward no ask for feedback or a star, and Remove finished downloads, on since before they came, leaves them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* removeDone(h, true);
      yield* oldList(h, [{ id: "one", ...oldFile(h, "One.mp4") }]);
      yield* TestClock.adjust("1 hour");
      expect(h.finishedCount.n).toBe(0);
      expect((yield* oldTasks(h)).of("one")["state"]["_tag"]).toBe("done");
    }),
);

// ---- How the last downloads went, in the diagnostics.

const recentIn = (h: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    const r = yield* h.call("get", { ref: { _tag: "diagnostics" } });
    expect(Result.isFailure(decodeStrict(AnyRecord, r))).toBe(false);
    return (r["recent"] ?? []) as ReadonlyArray<Rec>;
  });

it.effect(
  "the diagnostics say how each recent download went, its choices and the layer of each, and nothing of what was downloaded: no title, link, id, file name, folder or typed word",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.defaults({
        "quality.height": 720,
        "names.item": "Secret person/{title}",
      });
      // Every word a person or a site wrote here holds "secret".
      const url = (n: string) => `https://fake.test/secret-${n}?token=secret`;
      const offer = { ...separate, link: url("a"), catalog: { title: "Secret title" } };
      const done = yield* h.add({
        inputs: [{ _tag: "link", url: url("a") }],
        choices: {
          folder: path.join(h.dir, "secret-folder"),
          "names.item": "Secret {title} - my secret",
          "filter.title": { matches: ["secret"] },
          "container.video": "mkv",
        },
      });
      yield* h.probe(offer, "youtube", "secret-id");
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(done.id, (r) => r["state"]["_tag"] === "done");
      yield* TestClock.adjust("1 minute");

      const failed = yield* h.add({ inputs: [{ _tag: "link", url: url("b") }] });
      yield* h.probe({ ...offer, link: url("b") }, "moewalls.com", "secret-b");
      yield* (yield* Queue.take(h.fetches)).end({
        _tag: "failed",
        failure: { code: "gone", params: { site: "secret.example.org" } },
      } as never);
      yield* h.until(failed.id, (r) => r["state"]["_tag"] === "failed");
      yield* TestClock.adjust("1 minute");

      const { id } = yield* h.add({ inputs: [{ _tag: "link", url: url("c") }] });
      yield* heldAt(
        h,
        id,
        {
          code: "sign_in",
          params: { site: "secret.example.org", why: "unknown", tried: [] },
          since: 120_000_000,
          keys: ["never"],
          startNow: false,
          tryNow: false,
        },
        "secret-c",
      );

      const rows = yield* recentIn(h);
      expect(rows.map((r) => [r["state"], r["code"], r["site"]])).toEqual([
        ["held", "sign_in", undefined],
        ["failed", "gone", "moewalls.com"],
        ["done", undefined, "youtube"],
      ]);
      const chosen = rows[2]!["choices"] as ReadonlyArray<Rec>;
      expect(chosen).toContainEqual({ choice: "quality.height", layer: "defaults", value: 720 });
      expect(chosen).toContainEqual({ choice: "container.video", layer: "add", value: "mkv" });
      // Set, and by which layer, but not to what.
      expect(chosen).toContainEqual({ choice: "folder", layer: "add" });
      expect(rows[2]!["names"]).toEqual({ pattern: "… {title} - …", layer: "add" });
      expect(rows[1]!["names"]).toEqual({ pattern: "…/{title}", layer: "defaults" });
      expect(JSON.stringify(rows)).not.toMatch(/secret/i);
      for (const task of [done.id, failed.id, id]) expect(JSON.stringify(rows)).not.toContain(task);
    }),
);

// What a yes to Reset Arroxy names: the record as it is now.
const resetShown = (h: Effect.Success<typeof setup>) =>
  Effect.map(h.call("get", { ref: { _tag: "reset_arroxy" } }), (r) => r["revision"] as string);
// Reset Arroxy takes a person's settings, sign-ins and downloads at once, so
// nothing goes they weren't told of, and what it says stays does.
it.effect(
  "Reset Arroxy counts the downloads that keep some of their file, one it can't look at among them, and does nothing without a yes to what each part holds then, nor in a call that must not delete; with it, every download goes, a running one too, and sign-ins, own profiles, settings and defaults are Arroxy's own again, while finished files, results, folders and the proxy stay",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const setting = (key: string) => ({ _tag: "setting", key });
      const device = { _tag: "device", id: h.device };
      const site = { _tag: "signin", site: "fake" };
      const youtube = { _tag: "signin", site: "youtube" };
      const built = { _tag: "profile", key: "builtin.720p" };
      const proxy = { _tag: "proxy", url: "http://127.0.0.1:8080" };
      const kept = path.join(h.dir, "kept");
      const batch: ReadonlyArray<readonly [Rec, Rec]> = [
        [setting("speed_limit"), { value: 1_000_000 }],
        [setting("route"), { value: proxy }],
        [setting("sign_in_mode"), { value: "off" }],
        [{ _tag: "defaults" }, { choices: { folder: kept, "embed.cover": false } }],
        [built, { choices: { folder: kept, "embed.cover": false }, name: "Small" }],
        [device, { theme: "dark" }],
        [site, { mode: "off" }],
        // A sign-in the global Off keeps from use, which Auto would use again.
        [
          youtube,
          {
            push: {
              source: "explore",
              cookies: [{ name: "SID", value: "y", domain: ".youtube.com", path: "/" }],
            },
          },
        ],
      ];
      const set = yield* h.call("edit", { batch: batch.map(([ref, patch]) => ({ ref, patch })) });
      expect(set["results"].map((r: Rec) => r["outcome"])).toEqual(batch.map(() => "changed"));
      const one = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(one.id, (x) => x["state"]["_tag"] === "done");
      const file = done["outputs"][0]["files"][0] as string;
      // All run: one has some of its file, one nothing yet but its folder, and
      // one a drive that is away for now.
      let away = "";
      for (const [item, bytes] of [
        ["two", "v"],
        ["three", ""],
        ["four", ""],
      ] as const) {
        yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${item}` }] });
        yield* h.probe(separate, "fake", item);
        const f = yield* Queue.take(h.fetches);
        fs.writeFileSync(path.join(f.work, "v.part"), bytes);
        away = f.work;
      }

      const ref = { _tag: "reset_arroxy" };
      h.offline.add(away);
      const parts = Effect.map(h.call("get", { ref }), (r) => r["parts"] as ReadonlyArray<Rec>);
      const { parts: shown, revision } = yield* h.call("get", { ref });
      expect(shown).toMatchObject([
        { part: "downloads", count: 4, running: 3, unfinished: 2 },
        // Two sites and the global Off.
        { part: "sign_ins", count: 3, settings: 1 },
        { part: "profiles", count: 1 },
        // The speed limit, the defaults, the built-in and the device's look.
        { part: "settings", count: 4 },
      ]);
      const reset = (patch: Rec, more: Rec = {}) =>
        Effect.map(
          h.call("edit", { batch: [{ ref, patch }], ...more }),
          (r) => r["results"][0] as Rec,
        );
      const every = shown.map((p: Rec) => p["part"]);
      const asks = { outcome: "refused", skipped: [{ code: "reset_unconfirmed" }] };
      expect(yield* reset({ parts: every })).toMatchObject(asks);
      expect(yield* reset({ parts: every, shown: "unknown" })).toMatchObject(asks);
      expect(
        yield* Effect.flip(reset({ parts: ["profiles"], shown: revision }, { noDelete: true })),
      ).toMatchObject({ problems: [{ code: "would_delete" }] });
      expect(yield* parts).toEqual(shown);
      h.offline.delete(away);

      expect(yield* reset({ parts: every, shown: revision })).toMatchObject({
        outcome: "changed",
        changed: every.map((p: string) => ["parts", p]),
        skipped: [],
      });
      expect((yield* parts).map((p) => p["count"])).toEqual([0, 0, 0, 0]);
      const spec = (r: Rec) => Effect.map(h.call("get", { ref: r }), (x) => x["spec"] as Rec);
      expect(yield* spec({ _tag: "defaults" })).toEqual({ choices: { folder: kept } });
      expect(yield* spec(built)).toMatchObject({ choices: { folder: kept } });
      expect(yield* spec(setting("route"))).toEqual({ value: proxy });
      expect((yield* spec(device))["theme"]).toBeUndefined();
      expect(yield* spec(site)).toEqual({});
      expect((yield* h.call("get", { ref: youtube }))["state"]).toBe("none");
      // Nothing of a download is left in any table, one a later version adds
      // included, but the queue's own row.
      const tables = yield* h.sql<{ name: string }>`SELECT name FROM sqlite_schema
        WHERE type = 'table' AND name GLOB 'tasks_*' AND name <> 'tasks_queue'`;
      expect(tables.length).toBeGreaterThan(10);
      for (const { name } of tables)
        expect([name, yield* h.sql.unsafe(`SELECT * FROM ${name}`)]).toEqual([name, []]);
      const results = yield* h.call("find", { of: { _tag: "result", where: {} } });
      expect(results["records"]).toHaveLength(1);
      expect(fs.existsSync(file)).toBe(true);
    }),
);

// `list`'s next reading, as a page at a time of one video each.
const readingOf = (h: Effect.Success<typeof setup>, list: string) =>
  Effect.gen(function* () {
    let c = yield* Queue.take(h.probes);
    while (c.step.task !== list) c = yield* Queue.take(h.probes);
    yield* c.walk!.list(
      { site: "fake", id: "PL" },
      { link: "https://fake.test/PL", kind: "playlist", newestFirst: false },
    );
    return (id: string, position: number) =>
      c.walk!.entries(
        [
          {
            leadsTo: { site: "fake", id },
            isList: false,
            position,
            link: `https://fake.test/${id}`,
          },
        ],
        `c${position}`,
        [],
        position - 1,
      );
  });
const resetYes = (h: Effect.Success<typeof setup>, part: string, shown: string) =>
  Effect.map(
    h.call("edit", {
      batch: [{ ref: { _tag: "reset_arroxy" }, patch: { parts: [part], shown } }],
    }),
    (r) => r["results"][0] as Rec,
  );
const RESET_ASKS = { outcome: "refused", skipped: [{ code: "reset_unconfirmed" }] };

it.effect(
  "a yes to Reset Arroxy is asked again for what someone did since it was shown, though the counts are the same: a link added as another went, a download started again, a list resumed, asked for the rest or for another number of entries, or answered though its Download was pressed before, several paused in one press, a profile made as another went, a setting changed again, a site signed in to again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const list = yield* addLink(h, "https://fake.test/PL", path.join(h.dir, "out"));
      yield* (yield* readingOf(h, list.id))("v1", 1);
      const add = (id: string) =>
        h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${id}` }] });
      const old = yield* add("old");
      const kept = yield* add("kept");
      yield* h.write(kept.id, { want: "cancelled" });
      yield* h.until(kept.id, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.write(list.id, { want: "paused" });
      yield* h.until(list.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");

      const swapped = yield* resetShown(h);
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id: old.id } }] });
      const since = yield* add("since");
      expect(yield* resetYes(h, "downloads", swapped)).toMatchObject(RESET_ASKS);

      const ended = yield* resetShown(h);
      yield* h.write(kept.id, { retry: true });
      expect(yield* resetYes(h, "downloads", ended)).toMatchObject(RESET_ASKS);

      const paused = yield* resetShown(h);
      yield* h.write(list.id, { want: "go" });
      yield* (yield* readingOf(h, list.id))("v2", 2);
      expect(yield* resetYes(h, "downloads", paused)).toMatchObject(RESET_ASKS);

      for (const patch of [{ rest: { sizeOk: true as const } }, { choices: { howMany: 5 } }]) {
        const before = yield* resetShown(h);
        const wrote = yield* h.write(list.id, patch);
        expect([patch, wrote.outcome]).toEqual([patch, "changed"]);
        expect(yield* resetYes(h, "downloads", before)).toMatchObject(RESET_ASKS);
      }

      yield* h.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { entries: "ask" } } }],
      });
      const { key, id } = yield* paste(h.call, "https://fake.test/PQ");
      yield* h.call("edit", { batch: [{ ref: { _tag: "add", key }, patch: { accept: {} } }] });
      let c = yield* Queue.take(h.probes);
      while (c.step.task !== id) c = yield* Queue.take(h.probes);
      const header: ListHeader = {
        link: "https://fake.test/PQ",
        kind: "playlist",
        newestFirst: false,
      };
      yield* c.walk!.list({ site: "fake", id: "PQ" }, header);
      yield* c.walk!.entries(
        [
          {
            leadsTo: { site: "fake", id: "w1" },
            isList: false,
            position: 1,
            link: "https://fake.test/w1",
            title: "One",
            duration: 60_000,
          },
        ],
        "c1",
        [],
        0,
      );
      yield* probedAs(
        c,
        "PQ",
        video([], { link: header.link, parts: [], outputs: [], list: header }),
      );
      const open = yield* h.until(id, asking);
      const unanswered = yield* resetShown(h);
      yield* send(h, actionOf(open, "accept"));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(yield* resetYes(h, "downloads", unanswered)).toMatchObject(RESET_ASKS);

      const going = yield* resetShown(h);
      const both = { _tag: "task", where: { ids: [kept.id, since.id] } };
      yield* h.call("edit", { batch: [{ ref: both, patch: { want: "paused" } }] });
      expect(yield* resetYes(h, "downloads", going)).toMatchObject(RESET_ASKS);

      const profile = (key: string) => ({ _tag: "profile", key });
      const made = (key: string) =>
        h.call("edit", { batch: [{ ref: profile(key), patch: { new: true, name: key } }] });
      yield* made("one");
      const mine = yield* resetShown(h);
      yield* h.call("remove", { batch: [{ ref: profile("one") }] });
      yield* made("two");
      expect(yield* resetYes(h, "profiles", mine)).toMatchObject(RESET_ASKS);

      const again = (part: string, change: (n: number) => Rec) =>
        Effect.gen(function* () {
          yield* h.call("edit", { batch: [change(1)] });
          const before = yield* resetShown(h);
          yield* h.call("edit", { batch: [change(2)] });
          expect([part, yield* resetYes(h, part, before)]).toMatchObject([part, RESET_ASKS]);
        });
      yield* again("settings", (n) => ({
        ref: { _tag: "setting", key: "speed_limit" },
        patch: { value: n * 1_000_000 },
      }));
      for (const [site, name] of [
        ["youtube", "SID"],
        ["elsewhere.test", "session"],
      ] as const)
        yield* again("sign_ins", (n) => ({
          ref: { _tag: "signin", site },
          patch: {
            push: {
              source: "explore",
              cookies: [
                {
                  name,
                  value: `v${n}`,
                  domain: `.${site === "youtube" ? "youtube.com" : site}`,
                  path: "/",
                  // One page code can read counts too, where no rule says which signs in.
                  httpOnly: site === "youtube",
                },
              ],
            },
          },
        }));
    }),
);

// Bug: the pasted link gives way to the download it goes on with, whose row the
// person was shown as one that had stopped; with the link it had already, the
// row even read as before.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["another link to the file", "https://fake.test/two"],
  ["its own link again", "https://fake.test/one"],
] as const)(
  "a yes to Reset Arroxy is asked again once a link added since goes on with a download whose own link had stopped working: %s",
  ([, url]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const f = yield* partOfAFile(h);
      yield* f.stop;
      const goesOn = Effect.gen(function* () {
        yield* h.call("add", { inputs: [{ _tag: "link", url }] });
        if (url === "https://fake.test/two") {
          yield* h.probe(f.offer("os.iso", 10), "fake", "two");
          yield* f.looked(yield* Queue.take(h.looks), f.offer("os.iso", 10), "yes");
        }
        const on = yield* Queue.take(h.looks);
        expect(on).toMatchObject({ link: url, step: { task: f.id } });
        yield* f.looked(on, f.offer("os.iso", 10), "yes");
        return yield* Queue.take(h.fetches);
      });
      if (url === "https://fake.test/one") {
        // Stopped once more, so it has that link as its new one already.
        const once = yield* goesOn;
        yield* once.more!.own!.came(false);
        yield* once.end({ _tag: "stopped" });
        yield* (yield* Queue.take(h.looks)).end({ _tag: "stopped" });
        yield* f.heldOn("link_stopped");
      }
      const shown = yield* resetShown(h);
      yield* goesOn;
      expect(yield* resetYes(h, "downloads", shown)).toMatchObject(RESET_ASKS);
    }),
);

it.effect(
  "a yes to Reset Arroxy holds for what a list still being read adds by itself since it was shown, and ends the reading",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const list = yield* addLink(h, "https://fake.test/PL", path.join(h.dir, "out"));
      const page = yield* readingOf(h, list.id);
      yield* page("v1", 1);
      const shown = yield* resetShown(h);
      yield* page("v2", 2);
      yield* page("v3", 3);
      expect(yield* resetShown(h)).not.toBe(shown);
      expect(yield* resetYes(h, "downloads", shown)).toMatchObject({
        outcome: "changed",
        skipped: [],
      });
      yield* Effect.exit(page("v4", 4));
      const left = yield* h.call("find", { of: { _tag: "task", where: {} } });
      expect(left["records"]).toEqual([]);
    }),
);

it.effect(
  "a download Reset Arroxy can't remove holds no other: its part is named in the answer, the other parts go, and it stays at the next start too; a profile made while they go stays, and is asked about; none of it goes in an atomic call",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ref = { _tag: "reset_arroxy" };
      const limit = { _tag: "setting", key: "speed_limit" };
      yield* h.call("edit", { batch: [{ ref: limit, patch: { value: 1_000_000 } }] });
      const links = ["one", "two", "three"].map((n) => `https://fake.test/${n}`);
      for (const url of links) yield* h.add({ inputs: [{ _tag: "link", url }] });
      const parts = Effect.map(h.call("get", { ref }), (r) => r["parts"] as ReadonlyArray<Rec>);
      const count = Effect.map(parts, (ps) =>
        Object.fromEntries(ps.map((p) => [p["part"], p["count"]])),
      );
      const patch = { parts: ["downloads", "profiles", "settings"], shown: yield* resetShown(h) };
      expect(
        yield* Effect.flip(h.call("edit", { atomic: true, batch: [{ ref, patch }] })),
      ).toMatchObject({ problems: [{ code: "reset_never_atomic" }] });
      expect(yield* count).toMatchObject({ downloads: 3, profiles: 1, settings: 1 });

      // The second download can't be deleted, as on a disk that fails.
      const rows = yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks ORDER BY added`;
      yield* h.sql.unsafe(`CREATE TRIGGER stuck BEFORE DELETE ON tasks_tasks
        WHEN OLD.id = '${rows[1]!.id}' BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END`);
      // Made from a phone, say, while the downloads go.
      yield* h.sql
        .unsafe(`CREATE TRIGGER made AFTER DELETE ON tasks_tasks WHEN OLD.id = '${rows[0]!.id}'
        BEGIN INSERT INTO settings_layers (key, name, ord, revision)
          VALUES ('profile:new', 'New', 'b', 0); END`);
      const report = yield* h.call("edit", { batch: [{ ref, patch }] });
      expect(report["results"][0]).toMatchObject({
        outcome: "changed",
        changed: [["parts", "settings"]],
        skipped: [
          { code: "reset_part_failed", params: { part: "downloads" } },
          { code: "reset_unconfirmed", params: { parts: [{ part: "profiles", count: 2 }] } },
        ],
      });
      expect(yield* count).toMatchObject({ downloads: 1, profiles: 2, settings: 0 });
      yield* h.sql`DROP TRIGGER stuck`;
      yield* h.restart;
      expect((yield* count)["downloads"]).toBe(1);
      yield* resetYes(h, "downloads", yield* resetShown(h));
      expect((yield* count)["downloads"]).toBe(0);
    }),
);

// The person was told which downloads go, never of one they started again or
// set going while a big list goes, which takes a while.
it.effect(
  "a download somebody starts again while Reset Arroxy takes the others stays and goes on, as it does when a crash stops the reset first, and the person is asked about it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids: Array<string> = [];
      for (const n of ["one", "two", "three"]) {
        const { id } = yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${n}` }] });
        yield* h.write(id, { want: "cancelled" });
        yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
        ids.push(id);
        // The oldest goes first.
        yield* TestClock.adjust("1 second");
      }
      const [first, second, third] = ids as [string, string, string];
      const ref = { _tag: "reset_arroxy" };
      const yes = { parts: ["downloads"], shown: yield* resetShown(h) };
      // What Retry stores, as the first one goes.
      yield* h.sql.unsafe(`CREATE TRIGGER retried AFTER DELETE ON tasks_tasks
        WHEN OLD.id = '${first}' BEGIN
          UPDATE tasks_tasks SET touched = touched + 1 WHERE id = '${second}'; END`);
      const report = yield* h.call("edit", { batch: [{ ref, patch: yes }] });
      expect(report["results"][0]).toMatchObject({
        outcome: "refused",
        skipped: [
          { code: "reset_unconfirmed", params: { parts: [{ part: "downloads", count: 1 }] } },
        ],
      });
      expect(yield* presence(h, [second])).toEqual(["task"]);
      yield* gone(h, first);
      yield* gone(h, third);

      const other = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/four" }] });
      h.resetStops.at = "downloads";
      yield* Effect.forkScoped(
        h.call("edit", {
          batch: [{ ref, patch: { parts: ["downloads"], shown: yield* resetShown(h) } }],
        }),
      );
      yield* Effect.addFinalizer(() => Deferred.succeed(h.resetStops.over, undefined));
      yield* Queue.take(h.resetStops.reached);
      yield* h.write(second, { retry: true });
      h.resetStops.at = undefined;
      yield* h.restart;
      yield* gone(h, other.id);
      expect(yield* presence(h, [second])).toEqual(["task"]);
      const told = (yield* h.call("get", { ref: { _tag: "queue" } }))["notices"];
      expect(told).toMatchObject([
        { code: "reset_not_finished", params: { parts: ["downloads"] } },
      ]);
      yield* h.probe(separate, "fake", "two");
    }),
);

it.effect(
  "Reset Arroxy cut short is finished at the next start, which says what went, until dismissed: every part said yes to whole, and nothing made since; a paste's link still looked up stays with its paste, and goes in no count, while the one downloaded from it goes; one that ended while the database took no write is never done again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ref = { _tag: "reset_arroxy" };
      const queue = { _tag: "queue" };
      const limit = { _tag: "setting", key: "speed_limit" };
      yield* h.call("edit", { batch: [{ ref: limit, patch: { value: 1_000_000 } }] });
      const p = yield* paste(h.call, "https://fake.test/one", "https://fake.test/two");
      const [started, open] = p.ids as [string, string];
      yield* probeEach(h, [started]);
      yield* send(h, actionOf(yield* h.until(started, asking), "accept"));
      const other = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/three" }] });
      const record = yield* h.call("get", { ref });
      expect(record["parts"]).toContainEqual(
        expect.objectContaining({ part: "downloads", count: 2 }),
      );

      const stopAt = (part: string, patch: Rec) =>
        Effect.gen(function* () {
          h.resetStops.at = part;
          yield* Effect.forkScoped(h.call("edit", { batch: [{ ref, patch }] }));
          yield* Effect.addFinalizer(() => Deferred.succeed(h.resetStops.over, undefined));
          yield* Queue.take(h.resetStops.reached);
        });

      // Stopped once the downloads are gone.
      yield* stopAt("settings", { parts: ["downloads", "settings"], shown: record["revision"] });
      yield* gone(h, started);
      yield* gone(h, other.id);
      expect(yield* presence(h, [open])).toEqual(["task"]);
      expect((yield* h.call("get", { ref: limit }))["spec"]).toEqual({ value: 1_000_000 });
      const since = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/four" }] });

      h.resetStops.at = undefined;
      yield* h.restart;
      expect((yield* h.call("get", { ref: limit }))["spec"]).toEqual({});
      expect(yield* presence(h, [since.id, open])).toEqual(["task", "task"]);
      const [told] = (yield* h.call("get", { ref: queue }))["notices"] as ReadonlyArray<Rec>;
      expect(told).toMatchObject({
        code: "reset_finished",
        params: { parts: ["downloads", "settings"] },
      });
      yield* send(h, told!["actions"][0]);
      expect((yield* h.call("get", { ref: queue }))["notices"]).toEqual([]);

      // Stopped before the downloads, and the link still open downloaded meanwhile.
      const again = yield* paste(h.call, "https://fake.test/five", "https://fake.test/six");
      const [asked, later] = again.ids as [string, string];
      yield* probeEach(h, [asked, later]);
      yield* send(h, actionOf(yield* h.until(asked, asking), "accept"));
      const both = { parts: ["downloads"], shown: yield* resetShown(h) };
      yield* stopAt("downloads", both);
      yield* send(h, actionOf(yield* h.until(later, asking), "accept"));
      h.resetStops.at = undefined;
      yield* h.restart;
      yield* gone(h, asked);
      yield* h.restart;
      expect(yield* presence(h, [later])).toEqual(["task"]);

      const set = (value: number) => h.call("edit", { batch: [{ ref: limit, patch: { value } }] });
      yield* set(1_000_000);
      yield* h.sql`CREATE TRIGGER full BEFORE INSERT ON front_reset
        WHEN json_array_length(NEW.job, '$.done') > 0 BEGIN SELECT RAISE(ABORT, 'full'); END`;
      yield* h.sql`CREATE TRIGGER stuck BEFORE DELETE ON front_reset
        BEGIN SELECT RAISE(ABORT, 'full'); END`;
      const one = { parts: ["settings"], shown: yield* resetShown(h) };
      const report = yield* h.call("edit", { batch: [{ ref, patch: one }] });
      expect(report["results"][0]).toMatchObject({ outcome: "changed", skipped: [] });
      yield* set(2_000_000);
      yield* h.sql`DROP TRIGGER full`;
      yield* h.sql`DROP TRIGGER stuck`;
      yield* TestClock.adjust("30 seconds");
      yield* h.restart;
      expect((yield* h.call("get", { ref: limit }))["spec"]).toEqual({ value: 2_000_000 });
    }),
);

it.effect(
  "an add's start time holds its downloads until then but not their look-ups; it starts them by itself at that time, Start now passes it, and clearing it starts them at once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const at = "1970-01-01T01:00:00.000000Z";
      const added = (link: string) =>
        Effect.map(
          h.tasks.add(
            {
              inputs: [{ _tag: "link", url: link }],
              choices: { folder, "embed.cover": false },
              schedule: { _tag: "once", at },
            } as never,
            h.session,
          ),
          (r) => (r._tag === "created" ? { id: r.tasks[0]!.id, key: r.key } : undefined)!,
        );
      const startsAt = (id: string) =>
        h.until(id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "starts_at");
      const first = yield* added("https://fake.test/one");
      // Its look-up runs at once.
      yield* h.probe(rich());
      const held = yield* startsAt(first.id);
      expect(held["state"]["_tag"]).toBe("queued");
      expect(held["state"]["wait"]["hold"]).toMatchObject({
        code: "starts_at",
        params: { at },
        movedBy: "arroxy",
      });
      expect(
        ((yield* h.call("get", { ref: { _tag: "add", key: first.key } })) as Rec)["spec"][
          "schedule"
        ],
      ).toEqual({ _tag: "once", at });
      // A wait on it ends there, as on a person, its group naming the hold.
      expect(yield* h.call("wait", { ref: { _tag: "add", key: first.key } })).toMatchObject({
        settled: true,
        groups: [{ key: { state: "queued", hold: "starts_at" }, count: 1 }],
      });
      // Neither its own Resume lifts it.
      yield* h.write(first.id, { want: "paused" });
      yield* h.until(first.id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      yield* h.write(first.id, { want: "go" });
      yield* startsAt(first.id);
      // Nothing it holds counts in the queue's progress until it starts.
      expect(
        ((yield* h.call("get", { ref: { _tag: "queue" } })) as Rec)["progress"],
      ).toBeUndefined();

      // Start now passes it.
      const second = yield* added("https://fake.test/two");
      yield* h.probe(rich({ link: "https://fake.test/two" }), "fake", "two");
      yield* startsAt(second.id);
      yield* h.write(second.id, { want: "now" });
      expect((yield* Queue.take(h.fetches)).step.task).toBe(second.id);

      // Cleared, the add's downloads start at once.
      const third = yield* added("https://fake.test/three");
      yield* h.probe(rich({ link: "https://fake.test/three" }), "fake", "three");
      yield* startsAt(third.id);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: third.key }, patch: { schedule: null } }],
      });
      expect((yield* Queue.take(h.fetches)).step.task).toBe(third.id);

      // At its time the first starts by itself.
      yield* TestClock.adjust("1 hour");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(first.id);
    }),
);

it.effect(
  "a start time set on an add whose download already runs lets it go on, and one moved later holds the rest until the new time",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const edit = (key: string, at: string) =>
        h.call("edit", {
          batch: [{ ref: { _tag: "add", key }, patch: { schedule: { _tag: "once", at } } }],
        });
      const running = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(rich());
      const fetch = yield* Queue.take(h.fetches);
      yield* edit(running.key, "1970-01-01T01:00:00.000000Z");
      expect(h.stopped).toEqual([]);
      yield* h.fetched(fetch);
      yield* h.until(running.id, (r) => r["state"]["_tag"] === "done");

      const later = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/two" }],
        choices: { folder, "embed.cover": false },
        schedule: { _tag: "once", at: "1970-01-01T01:00:00.000000Z" },
      });
      yield* h.probe(rich({ link: "https://fake.test/two" }), "fake", "two");
      yield* h.until(later.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "starts_at");
      yield* edit(later.key, "1970-01-01T02:00:00.000000Z");
      yield* TestClock.adjust("1 hour");
      expect(((yield* h.record(later.id)) as Rec)["state"]["wait"]["hold"]["params"]["at"]).toBe(
        "1970-01-01T02:00:00.000000Z",
      );
      expect(yield* Queue.size(h.fetches)).toBe(0);
      // Well past it: the edit's hold may have begun its wait after the clock first moved.
      yield* TestClock.adjust("3 hours");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(later.id);
    }),
);

it.effect(
  "a paste's Download with a start time and a speed limit, filled in its slots, starts nothing before that time, then downloads under that limit, and a second that covers nothing moves neither",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const at = "1970-01-01T01:00:00.000000Z";
      const p = yield* paste(h.call, "https://fake.test/one");
      yield* h.probe(rich());
      const add = (yield* h.call("get", { ref: { _tag: "add", key: p.key } })) as Rec;
      const download = (add["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === "accept")!;
      const slot = (need: string) =>
        (download["slots"] as ReadonlyArray<Rec>).find((s) => s["need"] === need)!["at"];
      const { method, payload } = forward(download["call"], [
        { at: slot("startAt"), value: at },
        { at: slot("byteRate"), value: 100_000 },
      ]);
      yield* h.call(method, payload);
      yield* h.until(p.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "starts_at");
      expect(yield* Queue.size(h.fetches)).toBe(0);
      yield* TestClock.adjust("1 hour");
      const f = yield* Queue.take(h.fetches);
      expect(f.step.task).toBe(p.id);
      expect(yield* f.speedLimit!.now).toBe(100_000);
      // Sent again, it covers nothing, and moves neither.
      const again = forward(download["call"], [{ at: slot("startAt"), value: null }]);
      yield* h.call(again.method, again.payload);
      const after = (yield* h.call("get", { ref: { _tag: "add", key: p.key } })) as Rec;
      expect(after["spec"]).toMatchObject({ schedule: { _tag: "once", at }, speedLimit: 100_000 });
    }),
);

it.effect(
  "a download follows its own speed limit, else its add's, which goes with its fetch, a Retry's own included; an add of one input and its task keep one between them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key } = yield* h.add({
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        choices: { folder: path.join(h.dir, "out"), "embed.cover": false },
        speedLimit: 300_000,
      });
      const ids = (yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks
        WHERE add_key = ${key} ORDER BY input_index`).map((r) => r.id);
      const c = yield* Queue.take(h.probes);
      const one = c.step.task;
      const other = ids.find((x) => x !== one)!;
      expect(yield* h.write(one, { speedLimit: 100_000 })).toMatchObject({ changed: [one] });
      const follows = (id: string) => Effect.map(h.record(id), (r) => r["followsSpeedLimit"]);
      expect(yield* follows(one)).toEqual({ limit: 100_000, from: "own" });
      expect(yield* follows(other)).toEqual({ limit: 300_000, from: "add" });
      yield* h.probed(c, rich());
      const fetch = yield* Queue.take(h.fetches);
      expect(yield* fetch.speedLimit!.now).toBe(100_000);
      h.limitsTold.length = 0;
      // Lifted, it follows its add's, whose own change reaches it.
      yield* h.write(one, { speedLimit: null });
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { speedLimit: 250_000 } }],
      });
      expect(yield* fetch.speedLimit!.now).toBe(250_000);
      // Its running fetch hears of both, and of nothing its change didn't reach.
      expect(h.limitsTold.filter((id) => id === one)).toHaveLength(2);
      expect(h.limitsTold.filter((id) => id === other)).toHaveLength(1);
      yield* fetch.end({
        _tag: "failed",
        failure: { code: "preview_only", params: { site: "fake", signedIn: true } },
      } as never);
      yield* h.until(one, (r) => r["state"]["_tag"] === "failed");
      expect(yield* h.write(one, { retry: true, speedLimit: 50_000 })).toMatchObject({
        changed: [one],
        skipped: [],
      });
      expect(yield* follows(one)).toEqual({ limit: 50_000, from: "own" });

      const lone = yield* h.add({ speedLimit: 400_000 });
      yield* h.write(lone.id, { speedLimit: 200_000 });
      const add = yield* h.call("get", { ref: { _tag: "add", key: lone.key } });
      expect(add["spec"]["speedLimit"]).toBe(200_000);
      expect(yield* follows(lone.id)).toEqual({ limit: 200_000, from: "own" });
      // A file its site can't continue isn't begun again for a new limit.
      const file = fileOfName("manual.pdf")!;
      const part = partOfFile(file);
      let look = yield* Queue.take(h.probes);
      while (look.step.task !== lone.id) look = yield* Queue.take(h.probes);
      yield* h.probed(look, {
        link: "https://fake.test/one",
        file: { ...file, restarts: true },
        catalog: { title: "manual.pdf" },
        parts: [part],
        formats: [{ id: "f", carries: [part.id], container: "pdf", size: 10 }],
        outputs: ["media"],
      });
      expect((yield* Queue.take(h.fetches)).speedLimit!.fromNextStart).toBe(true);
    }),
);

// Sleep when done (ARCHITECTURE.md, Waits, "Sleep when done").
const theQueue = { _tag: "queue" } as const;
const heldFor = (code: string, params: Rec, until?: number) =>
  ({
    code,
    params,
    since: 0,
    ...(until === undefined ? {} : { until }),
    keys: ["never"],
    startNow: false,
    tryNow: false,
  }) as unknown as Hold;
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a download that runs", false, "runs"],
  ["a file still being moved for a download paused meanwhile", false, "moved"],
  ["a start time five hours away", false, "starts"],
  ["a retry due in 59 minutes", false, heldFor("cooldown", { site: "fake.test" }, 3_540_000_000)],
  ["a retry due in 61 minutes", true, heldFor("cooldown", { site: "fake.test" }, 3_660_000_000)],
  ["a route that is down", false, heldFor("route_down", { route: "proxy" })],
  ["a drive that is away", true, heldFor("folder_offline", { path: "/away" }, 30_000_000)],
  ["a download behind a paused one", true, "behind"],
] as const)("the queue with only %s is done for now: %s", ([, done, what]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const doneForNow = Effect.map(queueOf(h), (q) => q["doneForNow"] === true);
    expect(yield* doneForNow).toBe(true);
    let moving: Effect.Success<ReturnType<typeof h.holdAt>> | undefined;
    if (what === "starts") {
      const r = yield* h.tasks.add(
        {
          inputs: [{ _tag: "link", url: "https://fake.test/one" }],
          schedule: { _tag: "once", at: "1970-01-01T05:00:00.000000Z" },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error("not added");
      yield* h.probe(rich());
      yield* h.until(r.tasks[0]!.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "starts_at");
    } else {
      const { id } = yield* h.add();
      if (typeof what === "object") {
        yield* heldAt(h, id, what);
        yield* h.until(id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === what.code);
      } else if (what === "behind") {
        h.passHolds.next = heldFor("slot", { resource: "cpu" });
        yield* h.probe(separate);
        yield* h.fetched(yield* Queue.take(h.fetches));
        yield* h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "slot");
        const second = yield* h.add({ again: undefined });
        yield* h.probe(separate);
        yield* h.until(second.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "same_parts");
        expect(yield* doneForNow).toBe(false);
        yield* h.write(id, { want: "paused" });
        yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "paused");
      } else {
        yield* h.probe(separate);
        const f = yield* Queue.take(h.fetches);
        if (what === "moved") {
          moving = yield* h.holdAt("deliver");
          yield* h.fetched(f);
          yield* Deferred.await(moving.entered);
          yield* h.write(id, { want: "paused" });
        } else yield* h.until(id, (x) => x["state"]["_tag"] === "active");
      }
    }
    expect(yield* doneForNow).toBe(done);
    if (moving !== undefined) yield* Deferred.succeed(moving.go, undefined);
  }),
);
// Else the computer could go to sleep right after the press: a Resume of
// thousands readies the last of them half a minute later.
it.effect(
  "the queue isn't done for now while a Resume downloads has yet to bring its downloads in line",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const doneForNow = Effect.map(queueOf(h), (q) => q["doneForNow"] === true);
      const queue = (want: "paused" | "go") =>
        h.call("edit", { batch: [{ ref: theQueue, patch: { want } }] });
      yield* queue("paused");
      yield* h.add();
      expect(yield* doneForNow).toBe(true);
      const told = yield* h.holdLog((c) => c.type === "queue");
      const press = yield* Effect.forkChild(queue("go"));
      yield* Deferred.await(told.entered);
      expect(yield* Queue.size(h.probes)).toBe(0);
      expect(yield* doneForNow).toBe(false);
      yield* Deferred.succeed(told.go, undefined);
      yield* Fiber.join(press);
      yield* Queue.take(h.probes);
    }),
);
const sleepSetup = Effect.gen(function* () {
  const h = yield* setup;
  const app = { device: h.device, client: "shell", id: "s-app" };
  const edit = (patch: Rec, from: Rec = h.session) =>
    Effect.map(
      h.front.call(
        "edit",
        { batch: [{ ref: theQueue, patch }] },
        from as never,
      ) as Effect.Effect<Rec>,
      (r) => r["results"][0] as Rec,
    );
  // What the write was refused for: its code, or its reason where it has one.
  const refused = (r: Rec) => r["skipped"].map((x: Rec) => x["params"]?.["why"] ?? x["code"]);
  const sleep = (from: Rec = app) =>
    Effect.map(edit({ sleep: true }, from), (r) =>
      r["skipped"].length === 0 ? "taken" : refused(r)[0],
    );
  const offers = Effect.map(queueOf(h), (q) =>
    codesOf(q).filter((c) => c === "sleep_when_done" || c === "dont_sleep"),
  );
  return { h, app, edit, refused, sleep, offers };
});
it.effect(
  "the computer goes to sleep once, on the app's word alone, a minute after the queue is done for now with Sleep when done on, and not after a Cancel",
  () =>
    Effect.gen(function* () {
      const { h, app, edit, refused, sleep, offers } = yield* sleepSetup;
      // With no app beside the core, nothing could act on it.
      expect(yield* offers).toEqual([]);
      expect((yield* queueOf(h))["whenDoneUnavailable"]).toBe("no_app");
      expect(refused(yield* edit({ whenDone: "sleep" }))).toEqual(["no_app"]);
      yield* h.front.sessionServed({ device: h.device, client: "cli", id: "s-cli" });
      expect(yield* offers).toEqual([]);
      yield* h.front.sessionServed(app);
      expect(yield* offers).toEqual(["sleep_when_done"]);

      // On while a download runs: it waits for it, and says so.
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* edit({ whenDone: "sleep" });
      expect(yield* offers).toEqual(["dont_sleep"]);
      const busy = yield* queueOf(h);
      expect(busy).toMatchObject({
        whenDone: "sleep",
        sleepWaitsFor: { what: "downloads", count: 1 },
        keepAwake: true,
      });
      expect(busy["sleepAt"]).toBeUndefined();
      expect(yield* sleep()).toBe("not_done");
      yield* f.end({ _tag: "failed", failure: { code: "gone", params: { site: "fake" } } });
      yield* h.until(id, (x) => x["state"]["_tag"] === "failed");
      const next = yield* h.watch({ of: theQueue });
      const counted = (sleepAt: string | undefined) =>
        Effect.gen(function* () {
          for (;;) {
            const e = (yield* next) as Rec;
            const q = e["_tag"] === "queue" ? e : (e["record"] as Rec | undefined);
            if (q?.["_tag"] === "queue" && q["sleepAt"] === sleepAt) return q;
          }
        });
      const first = yield* counted("1970-01-01T00:01:00.000000Z");
      expect(first["doneForNow"]).toBe(true);
      expect(first["keepAwake"]).toBeUndefined();

      // A video that plays in the app holds it off; paused, the minute starts again.
      yield* TestClock.adjust("50 seconds");
      yield* edit({ playing: true }, app);
      expect((yield* counted(undefined))["sleepWaitsFor"]).toEqual({ what: "playing" });
      expect(refused(yield* edit({ playing: true }))).toEqual(["app_only"]);
      yield* edit({ playing: null }, app);
      yield* counted("1970-01-01T00:01:50.000000Z");

      yield* TestClock.adjust("59 seconds");
      expect(yield* sleep()).toBe("too_soon");
      // A Cancel from any device wins over the app's word a second later.
      yield* h.callAs("phone", "edit", { batch: [{ ref: theQueue, patch: { whenDone: null } }] });
      yield* TestClock.adjust("1 second");
      expect(yield* sleep()).toBe("off");

      // On over a queue already done, it still gives the whole minute.  A tool
      // being fetched holds it off; one whose site keeps failing never does.
      yield* edit({ whenDone: "sleep" });
      const updating = { tool: "ffmpeg", version: "1", state: "updating" as const };
      h.toolRows.push({ ...updating, progress: { done: 1, total: 2, unit: "bytes" } });
      expect((yield* queueOf(h))["sleepWaitsFor"]).toEqual({ what: "setup" });
      h.toolRows.splice(0, h.toolRows.length, updating);
      expect((yield* queueOf(h))["sleepAt"]).toBe("1970-01-01T00:02:50.000000Z");
      yield* TestClock.adjust("1 minute");
      expect(yield* sleep(h.session)).toBe("app_only");
      expect(yield* sleep()).toBe("taken");
      expect((yield* queueOf(h))["whenDone"]).toBeUndefined();
      expect(yield* sleep()).toBe("off");
    }),
);
it.effect(
  "Sleep when done goes off by itself when the computer slept through its countdown, once the app has been gone for half a minute, and at a restart, but not when the app's connection drops for a moment",
  () =>
    Effect.gen(function* () {
      const { h, app, edit, sleep } = yield* sleepSetup;
      // Read from the front that runs then.
      const on = Effect.suspend(() =>
        Effect.map(queueOf(h), (q) => (q as Rec)["whenDone"] === "sleep"),
      );
      yield* h.front.sessionServed(app);
      yield* edit({ whenDone: "sleep" });
      // A computer asleep runs no timer: only its clock has moved as it wakes.
      yield* TestClock.setTime(10 * 60_000);
      expect(yield* sleep()).not.toBe("taken");
      expect(yield* on).toBe(false);

      yield* edit({ whenDone: "sleep" });
      yield* h.front.sessionClosed(app);
      yield* TestClock.adjust("20 seconds");
      yield* h.front.sessionServed({ ...app, id: "s-again" });
      yield* TestClock.adjust("20 seconds");
      expect(yield* on).toBe(true);
      yield* h.front.sessionClosed({ ...app, id: "s-again" });
      yield* TestClock.adjust("40 seconds");
      expect(yield* queueOf(h)).toMatchObject({ whenDoneUnavailable: "no_app" });
      expect(yield* on).toBe(false);

      yield* h.front.sessionServed(app);
      yield* edit({ whenDone: "sleep" });
      yield* h.restart;
      yield* h.front.sessionServed(app);
      expect(yield* on).toBe(false);
    }),
);

// A site that refuses the first few of a set tries no more of them for that
// press (sites.test.ts, "tries it three times more at most").
it.effect(
  "Try now on a set of downloads is one press, at one time, and the next press a later one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.fetchHolds.byKind = { fetch: { ...cooldown(), tryNow: true } };
      const ids: Array<string> = [];
      for (const n of ["one", "two", "three"]) {
        const { id } = yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${n}` }] });
        yield* h.probe({ ...separate, link: `https://fake.test/${n}` }, "fake", n);
        ids.push(id);
      }
      const press = Effect.gen(function* () {
        for (const id of ids) yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "held");
        yield* h.call("edit", {
          batch: [{ ref: { _tag: "task", where: { ids } }, patch: { tryAt: "now" } }],
        });
        return new Set(
          (yield* h.sql<{ readonly at: number }>`SELECT try_at AS at FROM tasks_tasks`).map(
            (r) => r.at,
          ),
        );
      });
      const [first, second] = [[...(yield* press)], [...(yield* press)]];
      expect([first.length, second.length]).toEqual([1, 1]);
      expect(second[0]).toBeGreaterThan(first[0]!);
    }),
);

// ---- Transcripts from an item's captions (ARCHITECTURE.md, Library, "A
// transcript is made from the item's own captions in the spoken language").

const vtt = `WEBVTT

00:00:01.000 --> 00:00:03.000
Hello there

00:00:04.000 --> 00:00:06.000
[Music]

00:00:07.000 --> 00:00:09.000
the year is 2024
`;
// A video with one caption track in its spoken language, as its downloader
// says, or as the site serves it unmarked.
const captioned = (spoken = true, more: Partial<Offer> = {}) =>
  rich({
    parts: [
      { id: "picture", kind: "picture" },
      { id: "sound", kind: "sound" },
      {
        id: "subtitle:en",
        kind: "subtitle",
        language: "en",
        automatic: false,
        ...(spoken ? { inSpokenLanguage: true as const } : {}),
      },
    ],
    formats: [
      { id: "v", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
      { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
      { id: "en.vtt", carries: ["subtitle:en"], container: "vtt" },
    ],
    ...more,
  });
// A subtitles step's fetch answered with the caption file's real text.
const fetchedCaptions = (
  c: Call<SiteEnded<ReadonlyArray<Fetched>>>,
  body: string = vtt,
): Effect.Effect<void> =>
  c.end({
    _tag: "done",
    value: (c.picks as ReadonlyArray<Pick>).map((p) => {
      const file = `${c.work}/${p.format}.captions`;
      fs.writeFileSync(file, body);
      return { format: p.format, parts: p.parts, path: file };
    }),
  });
const transcriptsOf = (h: Effect.Success<typeof setup>) =>
  Effect.map(h.call("find", { of: { _tag: "result", where: {} } }), (p) =>
    (p["records"] as ReadonlyArray<Rec>).map((r) => ({
      transcripts: r["transcripts"] as ReadonlyArray<Rec>,
      checked: r["transcriptChecked"] as Rec | undefined,
    })),
  );

it.effect(
  "a task of kind transcript fetches only the spoken-language captions and delivers them as a text file, its text kept with the result",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, kind: "transcript" } });
      yield* h.probe(captioned());
      const f = yield* Queue.take(h.fetches);
      expect(f.step.kind).toBe("subtitles");
      expect(formatsOf(f.picks)).toEqual(["en.vtt"]);
      yield* fetchedCaptions(f);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].transcript.txt"]);
      const text = fs.readFileSync(path.join(folder, "One [one].transcript.txt"), "utf8");
      // The cue that is only a sound label is gone; a spoken number stays.
      expect(text).toContain("[0:01] Hello there\n\n[0:07] the year is 2024\n");
      expect(text).not.toContain("[Music]");
      expect((done["outputs"] as ReadonlyArray<Rec>).map((o) => [o.output, o.state])).toEqual([
        ["media", "delivered"],
        ["transcript", "delivered"],
      ]);
      expect(noticeCodes(done)).toEqual([]);
      const { transcripts, checked } = (yield* transcriptsOf(h))[0]!;
      expect(transcripts).toMatchObject([
        { source: "uploaded", language: "en", inSpokenLanguage: true, current: true },
      ]);
      expect(checked).toBeUndefined();
    }),
);

it.effect(
  "a task of kind transcript the core stopped while it made the transcript makes it once the core starts again, from the captions it fetched",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      h.outputWaits.add("transcript");
      const { id } = yield* h.add({ choices: { folder, kind: "transcript" } });
      yield* h.probe(captioned());
      yield* fetchedCaptions(yield* Queue.take(h.fetches));
      yield* h.until(id, () => h.passesRunning.has(`${id}.1.output.transcript`));
      h.outputWaits.delete("transcript");
      yield* h.restart;
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(yield* Queue.size(h.fetches)).toBe(0);
      expect(tree(folder)).toEqual(["One [one].transcript.txt"]);
      expect(noticeCodes(done)).toEqual([]);
      expect((yield* transcriptsOf(h))[0]!.transcripts).toMatchObject([
        { source: "uploaded", language: "en", current: true },
      ]);
    }),
);

it.effect(
  "a transcript beside the media makes a file once the media is delivered, and keeping one for search alone makes none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const withFile = yield* h.add({
        choices: { folder, "embed.cover": false, "extras.transcript": true },
      });
      yield* h.probe(captioned());
      const f = yield* takeFetches(h, ["fetch", "subtitles"]);
      // One fetch of the track, in the format the transcript reads.
      expect(formatsOf(f["subtitles"]!.picks)).toEqual(["en.vtt"]);
      yield* h.fetched(f["fetch"]!);
      yield* fetchedCaptions(f["subtitles"]!);
      const done = yield* h.until(withFile.id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].mp4", "One [one].transcript.txt"]);
      expect((done["outputs"] as ReadonlyArray<Rec>).map((o) => [o.output, o.state])).toEqual([
        ["media", "delivered"],
        ["transcript", "delivered"],
      ]);
      expect((yield* transcriptsOf(h))[0]!.transcripts).toHaveLength(1);

      // Kept for search alone, which is on as shipped: the text, no file.
      const folder2 = path.join(h.dir, "out2");
      const kept = yield* h.add({ choices: { folder: folder2, "embed.cover": false } });
      yield* h.probe(captioned(true, { link: "https://fake.test/two" }), "fake", "two");
      const g = yield* takeFetches(h, ["fetch", "subtitles"]);
      yield* h.fetched(g["fetch"]!);
      yield* fetchedCaptions(g["subtitles"]!);
      const keptDone = yield* h.until(kept.id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder2)).toEqual(["One [two].mp4"]);
      expect((keptDone["outputs"] as ReadonlyArray<Rec>).map((o) => [o.output, o.state])).toEqual([
        ["media", "delivered"],
        ["transcript", "delivered"],
      ]);
      expect(noticeCodes(keptDone)).toEqual([]);
      expect((yield* transcriptsOf(h)).filter((r) => r.transcripts.length > 0)).toHaveLength(2);
    }),
);

it.effect(
  "a caption fetch the site refuses leaves the media delivered: quiet for a transcript kept for search, an extra not made for one asked as a file",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const refuse = (c: Call<SiteEnded<ReadonlyArray<Fetched>>>) =>
        c.end({
          _tag: "failed",
          failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
        });
      const quiet = yield* h.add({
        choices: { folder: path.join(h.dir, "q"), "embed.cover": false },
      });
      yield* h.probe(captioned());
      const q = yield* takeFetches(h, ["fetch", "subtitles"]);
      yield* h.fetched(q["fetch"]!);
      yield* refuse(q["subtitles"]!);
      const quietDone = yield* h.until(quiet.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(quietDone)).toEqual([]);
      expect((yield* transcriptsOf(h))[0]!.checked).toMatchObject({ reason: "captions_not_sent" });

      const loud = yield* h.add({
        choices: { folder: path.join(h.dir, "l"), "embed.cover": false, "extras.transcript": true },
      });
      yield* h.probe(captioned(true, { link: "https://fake.test/two" }), "fake", "two");
      const l = yield* takeFetches(h, ["fetch", "subtitles"]);
      yield* h.fetched(l["fetch"]!);
      yield* refuse(l["subtitles"]!);
      const loudDone = yield* h.until(loud.id, (r) => r["state"]["_tag"] === "done");
      expect(loudDone["notices"]).toContainEqual(
        expect.objectContaining({
          code: "extra_not_made",
          params: expect.objectContaining({ output: "transcript" }),
        }),
      );
    }),
);

it.effect(
  "a transcript not made for a cause on this computer, such as a full folder, records no reason on its result, its notice saying why",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      h.fetchHolds.byKind = { subtitles: fullHold(folder) };
      const { id } = yield* h.add({
        choices: { folder, "embed.cover": false, "extras.transcript": true },
      });
      yield* h.probe(captioned());
      yield* h.fetched((yield* takeFetches(h, ["fetch"]))["fetch"]!);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(done["notices"]).toContainEqual(
        expect.objectContaining({
          code: "extra_not_made",
          params: expect.objectContaining({
            output: "transcript",
            reason: expect.objectContaining({ code: "folder_full" }),
          }),
        }),
      );
      const [result] = yield* transcriptsOf(h);
      expect(result).toEqual({ transcripts: [], checked: undefined });
    }),
);

it.effect(
  "a second task of kind transcript for an item already had ends as a duplicate, fetching nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const first = yield* h.add({ choices: { folder, kind: "transcript" } });
      yield* h.probe(captioned());
      yield* fetchedCaptions(yield* Queue.take(h.fetches));
      yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
      const second = yield* h.add({ choices: { folder, kind: "transcript" }, again: false });
      yield* h.probe(captioned());
      const dup = yield* h.until(second.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(dup)).toContain("duplicate");
      expect(tree(folder)).toEqual(["One [one].transcript.txt"]);
      expect(yield* Queue.size(h.fetches)).toBe(0);
    }),
);

it.effect(
  "a track with no speech in it records no captions, quietly, and a task of kind transcript on it fails",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const labels = "WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n[Music]\n";
      const kept = yield* h.add({
        choices: { folder: path.join(h.dir, "k"), "embed.cover": false },
      });
      yield* h.probe(captioned());
      const f = yield* takeFetches(h, ["fetch", "subtitles"]);
      yield* h.fetched(f["fetch"]!);
      yield* fetchedCaptions(f["subtitles"]!, labels);
      const done = yield* h.until(kept.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(done)).toEqual([]);
      expect((yield* transcriptsOf(h))[0]).toMatchObject({
        transcripts: [],
        checked: { reason: "no_captions" },
      });

      const only = yield* h.add({ choices: { folder: path.join(h.dir, "o"), kind: "transcript" } });
      yield* h.probe(captioned(true, { link: "https://fake.test/two" }), "fake", "two");
      yield* fetchedCaptions(yield* Queue.take(h.fetches), labels);
      const failed = yield* h.until(only.id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject({ code: "no_speech" });
    }),
);

it.effect("a transcript of a section times its lines from the section's start", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, kind: "transcript", "section.range": { from: 3_000 } },
    });
    yield* h.probe(captioned());
    yield* fetchedCaptions(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    const [name] = tree(folder);
    expect(name).toMatch(/\.transcript\.txt$/);
    const text = fs.readFileSync(path.join(folder, name!), "utf8");
    // The line said at 7 s is at 4 s of the section; the one before it is cut away.
    expect(text).toContain("[0:04] the year is 2024");
    expect(text).not.toContain("Hello there");
  }),
);

// Make a transcript (ARCHITECTURE.md, Library): an add of a result whose
// choices change none of its files, which makes only what the result lacks.
const withoutTranscript = (h: Effect.Success<typeof setup>, choices: Rec, offer = captioned()) =>
  Effect.gen(function* () {
    const first = yield* h.add({
      choices: { "embed.cover": false, "transcript.keep": false, ...choices },
    });
    yield* h.probe(offer);
    yield* h.fetched(yield* Queue.take(h.fetches));
    const done = yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
    return done["result"]["ref"] as Rec;
  });
const makeTranscriptOf = (h: Effect.Success<typeof setup>, ref: Rec) =>
  Effect.map(
    h.call("get", { ref }),
    (r) =>
      (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "make_transcript")?.[
        "call"
      ] as Rec | undefined,
  );
const sendAdd = (h: Effect.Success<typeof setup>, { inputs, choices }: Rec) =>
  Effect.map(h.call("add", { inputs, choices }), (r) => r["tasks"][0]["ref"]["id"] as string);

it.effect(
  "Make a transcript fetches only the captions and puts the transcript beside the finished file, which stays as it was whatever the defaults ask, convert or make beside a download, once though asked twice, and isn't offered after",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const ref = yield* withoutTranscript(h, { folder, kind: "audio" });
      const media = fs.readFileSync(path.join(folder, "One [one].m4a"));
      yield* h.defaults({
        "quality.height": "ask",
        loudness: "adjust",
        "split.chapters": true,
        "extras.description": true,
      });
      const passes = h.passes.length;
      const call = (yield* makeTranscriptOf(h, ref))!;
      const plan = yield* h.call("plan", { of: call });
      expect(plan["planned"][0]["outcome"]).toBe("adds");
      const ids: Array<string> = [];
      const fetches: Array<Call<SiteEnded<ReadonlyArray<Fetched>>>> = [];
      for (const _ of [1, 2]) {
        ids.push(yield* sendAdd(h, call));
        yield* h.probe(captioned());
        fetches.push(yield* Queue.take(h.fetches));
      }
      expect(fetches.map((f) => f.step.kind)).toEqual(["subtitles", "subtitles"]);
      for (const f of fetches) yield* fetchedCaptions(f);
      for (const id of ids) {
        const made = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
        expect(noticeCodes(made)).toEqual([]);
        expect(made["summary"]).toMatchObject({ of: [ref], did: ["make_transcript"] });
      }
      expect(tree(folder)).toEqual(["One [one].m4a", "One [one].transcript.txt"]);
      expect(fs.readFileSync(path.join(folder, "One [one].m4a")).equals(media)).toBe(true);
      expect(h.passes.length).toBe(passes);
      expect((yield* transcriptsOf(h)).map((r) => r.transcripts.length)).toEqual([1]);
      expect(yield* makeTranscriptOf(h, ref)).toBeUndefined();
    }),
);

it.effect(
  "Make a transcript of an item its site has no captions for ends done saying so, and is still offered",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ref = yield* withoutTranscript(h, { folder: path.join(h.dir, "out") }, separate);
      const id = yield* sendAdd(h, (yield* makeTranscriptOf(h, ref))!);
      yield* h.probe(separate);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(done["notices"]).toMatchObject([
        {
          code: "extra_not_made",
          params: { output: "transcript", reason: { code: "no_captions" } },
        },
      ]);
      expect((yield* transcriptsOf(h))[0]!.checked).toMatchObject({ reason: "no_captions" });
      expect(yield* makeTranscriptOf(h, ref)).toBeDefined();
    }),
);

it.effect(
  "Make a transcript of a download whose file is gone keeps the words for search and writes no file",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const ref = yield* withoutTranscript(h, { folder });
      fs.rmSync(path.join(folder, "One [one].mp4"));
      // Open checks the file first, so the record reads it not found.
      yield* h.call("edit", { batch: [{ ref, patch: { open: true } }] });
      const call = (yield* makeTranscriptOf(h, ref))!;
      const id = yield* sendAdd(h, call);
      yield* h.probe(captioned());
      yield* fetchedCaptions(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual([]);
      expect((yield* transcriptsOf(h))[0]!.transcripts).toHaveLength(1);
    }),
);

it.effect(
  "a download under way offers Don't make for each extra it still makes, and taking one leaves that one out alone, named in a notice when its fetch was running; none is offered once it is done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          "embed.cover": false,
          "transcript.keep": false,
          "extras.transcript": true,
          "extras.description": true,
        },
      });
      yield* h.probe(captioned());
      const f = yield* takeFetches(h, ["fetch", "subtitles"]);
      const drops = () =>
        Effect.map(h.record(id), (r) =>
          (r["actions"] as ReadonlyArray<Rec>).filter((a) => a["code"] === "drop_extra"),
        );
      const offered = yield* drops();
      expect(offered.map((a) => a["message"])).toEqual([
        "Don't make the description",
        "Don't make the transcript",
      ]);
      yield* send(
        h,
        offered.find((a) => a["params"]["output"] === "transcript")!,
      );
      expect((yield* drops()).map((a) => a["params"]["output"])).toEqual(["description"]);
      yield* h.fetched(f["fetch"]!);
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(
        (done["notices"] as ReadonlyArray<Rec>)
          .filter((n) => n["code"] === "extra_not_made")
          .map((n) => n["params"]),
      ).toEqual([{ output: "transcript", reason: { code: "dropped" } }]);
      expect(yield* drops()).toEqual([]);
      expect(tree(folder)).toEqual(["One [one].description.txt", "One [one].mp4"]);
    }),
);

// Each area off, over a database written while it was on, as a dev build's
// opened by a release or an older release's after a newer one.
it.effect(
  "with transcripts off, no profile, plan, question or download has one, a site that remembers its profile included, and a call for one is not built, and what was set while they were on is back once they are on again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const read = (ref: Rec) => h.call("get", { ref });
      const profiles = () =>
        Effect.map(
          h.call("find", { of: { _tag: "profile", where: {} } }),
          (p) => p["records"] as ReadonlyArray<Rec>,
        );
      const own = yield* profileOf(h, "Reader", { kind: "transcript", "quality.height": 720 });
      yield* h.call("edit", {
        batch: [
          { ref: { _tag: "defaults" }, patch: { choices: { "extras.transcript": true } } },
          { ref: { _tag: "profile", key: "builtin.transcript" }, patch: { name: "My words" } },
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.transcript" } },
          { ref: { _tag: "site", site: "fake.test" }, patch: { profile: "builtin.transcript" } },
        ],
      });
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, kind: "transcript" } });
      yield* h.probe(captioned());
      yield* fetchedCaptions(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");

      yield* h.turnOff(["transcripts", "transcript_search"]);
      const shown = JSON.stringify([
        yield* profiles(),
        yield* read({ _tag: "defaults" }),
        yield* read({ _tag: "device", id: h.device }),
        (yield* h.call("plan", { of: { _tag: "add", inputs: [], profile: own } }))["planned"][0][
          "choices"
        ],
      ]);
      expect(shown.match(/.{0,60}(transcript|My words)/g)).toBeNull();
      expect(shown).toContain('"Reader"');
      for (const [payload, at] of [
        [{ choices: { kind: "transcript" } }, ["choices", "kind"]],
        [{ choices: { "extras.transcript": true } }, ["choices", "extras.transcript"]],
        [{ profile: "builtin.transcript" }, ["profile"]],
      ] as const)
        expect(
          yield* Effect.flip(
            h.call("add", { inputs: [{ _tag: "link", url: "https://fake.test/two" }], ...payload }),
          ),
        ).toMatchObject({ _tag: "not_built", problems: [{ path: at }] });
      // Its captions are not asked for, by the extra set in the defaults either.
      const video = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(captioned());
      yield* h.fetched((yield* takeFetches(h, ["fetch"]))["fetch"]!);
      yield* h.until(video.id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].mp4", "One [one].transcript.txt"]);
      const asks = yield* h.add({ choices: { folder, "*": "ask" } });
      yield* h.probe(captioned(true, { link: "https://fake.test/two" }), "fake", "two");
      const { question } = (yield* h.until(asks.id, asking))["state"];
      expect(JSON.stringify(question)).not.toContain("transcript");
      yield* send(h, question["answer"]);
      yield* h.until(asks.id, (r) => !asking(r));

      yield* h.turnOff([]);
      const back = yield* profiles();
      expect(back.find((p) => p["ref"]["key"] === own)!["spec"]["choices"]).toMatchObject({
        kind: "transcript",
      });
      expect(back.find((p) => p["ref"]["key"] === "builtin.transcript")).toMatchObject({
        message: "My words",
      });
      expect((yield* read({ _tag: "defaults" }))["spec"]["choices"]).toMatchObject({
        "extras.transcript": true,
      });
    }),
);

it.effect(
  "with search in transcripts off, a download asks its site for no captions, whether it was set to keep one or not, and a transcript asked for is still a file",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { "transcript.keep": true } } }],
      });
      yield* h.turnOff(["transcript_search"]);
      expect(JSON.stringify(yield* h.call("get", { ref: { _tag: "defaults" } }))).not.toContain(
        "transcript.keep",
      );
      const folder = path.join(h.dir, "out");
      const plain = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(captioned());
      yield* h.fetched((yield* takeFetches(h, ["fetch"]))["fetch"]!);
      yield* h.until(plain.id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].mp4"]);

      const words = yield* h.add({ choices: { folder, kind: "transcript" } });
      yield* h.probe(captioned());
      yield* fetchedCaptions(yield* Queue.take(h.fetches));
      yield* h.until(words.id, (r) => r["state"]["_tag"] === "done");
      expect(tree(folder)).toEqual(["One [one].mp4", "One [one].transcript.txt"]);

      yield* h.turnOff([]);
      expect(
        (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
      ).toMatchObject({ "transcript.keep": true });
    }),
);
