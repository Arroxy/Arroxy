import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { callDeletes } from "../src/deletes.ts";
import { DatabaseSync } from "node:sqlite";
import { AddReport, RefReport } from "@arroxy/contract/calls";
import { PlanAnswer } from "@arroxy/contract/plan";
import { decodeStrict, forward } from "@arroxy/contract/decode";
import { AnyRecord } from "@arroxy/contract/records";
import { choiceMessages } from "@arroxy/contract/values";
import type { Fetched, ListHeader, Offer, Part, Pick } from "@arroxy/engine/values";
import { expect, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  Context,
  Deferred,
  Effect,
  Fiber,
  Option,
  Queue,
  Result,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { NodeFileSystem } from "@effect/platform-node";
import { browserProfiles } from "@arroxy/engine-ytdlp/ytdlp";
import { openDatabase } from "../src/db.ts";
import { filledChapters, shiftChapters } from "../src/media-cuts.ts";
import { type Dispatcher, makeDispatcher } from "../src/dispatcher.ts";
import { CONTRACT_VERSION } from "@arroxy/contract/calls";
import {
  folderOffline,
  type HostNotice,
  homesOf,
  makeHost,
  mountsKey,
  redact,
  type SetupLine,
} from "../src/host.ts";
import type { FoundTool } from "../src/found-tools.ts";
import type { InstallCommand } from "../src/install-commands.ts";
import { makeFront } from "../src/front.ts";
import { type Change, isBehind, KEEP, makeHub } from "../src/hub.ts";
import { fileOps, makeFiles, Offline } from "../src/files.ts";
import { manualTimers } from "./timers.ts";
import { type Library, makeLibrary } from "../src/library.ts";
import {
  type EncoderRow,
  encoderSpecs,
  type FilesInput,
  type Made as MediaMade,
  type Media,
  type PassEnded,
  type PassInput,
  type Split,
  type SplitInput,
} from "../src/media.ts";
import {
  type Ended,
  type Failed,
  type Hold,
  type Progress,
  type StepRef,
  stepId,
} from "../src/model.ts";
import { type Item, makeSettings } from "../src/settings.ts";
import { type BrowserRead, cookiesTxt, makeSignIns } from "../src/signins.ts";
import type { ToolRow } from "../src/tools.ts";
import {
  type FetchData,
  type Probed,
  type SiteOffer,
  type Recognized,
  type Segments,
  type SiteEnded,
  type Sites,
  type SitesWalk,
  type ThumbnailAnswer,
  type AttemptView,
  type Tried,
} from "../src/sites.ts";
import { rules, siteKeys } from "./rules.ts";
import { libraryTypes, resolve } from "../src/planner.ts";
import type { AppUpdate, UpdateState } from "../src/update.ts";
import {
  heldBy as stepsHeldBy,
  makeTasks,
  type TaskPatch,
  type Tasks,
  type TaskWhere,
} from "../src/tasks.ts";
import { makeStampClock } from "../src/clock.ts";
import { now, rfc3339 } from "../src/time.ts";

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
  readonly more?: { readonly request?: string; readonly range?: unknown };
  readonly extra?: number; // how far past its slots the core let it run
  readonly item?: { readonly site: string; readonly id: string }; // a probe's item asked for
  readonly walk?: SitesWalk; // a probe's walk, which a list's probe reports its rows to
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
  const ownSettings = makeSettings(db.sql, hub, {
    offered: (key, revision) => Effect.suspend(() => signIns.offered(key, revision)),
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
    // Real, as the paths Host matches against its mounts are.
    point: path.join(fs.realpathSync(dir), "drive"),
    plugged: true,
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
  // whether no app takes a file.
  const opener = { started: [] as Array<string>, revealed: [] as Array<string>, noApp: false };
  const host = makeHost(wake, undefined, {
    home: path.join(dir, "home"),
    opener: {
      start: async (target) => {
        if (opener.noApp) throw new Error("no app");
        opener.started.push(target);
      },
      reveal: async (target) => void opener.revealed.push(target),
    },
    recycle: async (file) => {
      const bin = path.join(dir, "home", "Recycle Bin");
      fs.mkdirSync(bin, { recursive: true });
      fs.renameSync(file, path.join(bin, path.basename(file)));
      return "trashed" as const;
    },
    mounts: Effect.sync(() => [
      { point: "/", type: "apfs", source: "/dev/disk1" },
      ...(drive.plugged ? [{ point: drive.point, type: "exfat", source: "test-drive" }] : []),
    ]),
    fsId: (m) => Effect.succeed(m.source === "test-drive" ? "test-drive" : undefined),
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
  const real = makeLibrary(
    db.sql,
    {
      ...host,
      ensureFolder: (folder, at, need) => {
        needs.push(need ?? 0);
        return host.ensureFolder(folder, at, need);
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
    failDelivery?: true;
    // The next delivery links its first file into place, and the daemon
    // dies there: this is told once it has.
    crashDelivery?: Deferred.Deferred<void>;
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
      Effect.suspend(() => {
        const g = gates.beforeReplace;
        delete gates.beforeReplace;
        g?.();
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
  const fetches = yield* Queue.unbounded<Call<SiteEnded<ReadonlyArray<Fetched>>>>();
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
  // Each step's attempt as Sites answers it, which a test sets.
  const attempts = new Map<string, AttemptView>();
  const tries = new Map<string, ReadonlyArray<Tried>>();
  // Each running step the core stopped, by its id.
  const stopped: Array<string> = [];
  // Each task whose end the core told Sites of.
  const ended: Array<string> = [];
  // Each item Get it signed in sent to Sites, with the epoch it applies from.
  const signedIn: Array<{ task: string; epoch: number; item: { site: string; id: string } }> = [];
  // `next`: the next fetch holds; `byKind`: every fetch of an extra's kind
  // holds while it is set, as a cooldown on subtitles does.
  const fetchHolds: { next?: Hold; byKind?: { [kind: string]: Hold } } = {};
  // `next`: the next probe holds as it is offered.
  const probeHolds: { next?: Hold } = {};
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
      { link, item, walk }: { link: string; item?: { site: string; id: string }; walk?: SitesWalk },
      end: (e: SiteEnded<Probed>) => Effect.Effect<void>,
      extra = 0,
    ) =>
      Effect.gen(function* () {
        const hold = probeHolds.next;
        if (hold !== undefined) {
          delete probeHolds.next;
          return { _tag: "hold", hold } as const;
        }
        running.add(stepId(step));
        yield* Queue.offer(probes, {
          step,
          link,
          picks: [],
          work: "",
          end: track(step, end),
          extra,
          ...(item === undefined ? {} : { item }),
          ...(walk === undefined ? {} : { walk }),
        });
        return { _tag: "started" } as const;
      }),
    fetch: (
      step: StepRef,
      _site: string,
      _data: unknown,
      picks: ReadonlyArray<Pick>,
      work: string,
      end: (e: SiteEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
      _extra?: number,
      _tryAt?: number,
      more: { readonly request?: string; readonly range?: unknown } = {},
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
        yield* Queue.offer(fetches, { step, link: "", picks, work, end: track(step, end), more });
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
    running: (step: StepRef) => running.has(stepId(step)),
    stop: (step: StepRef) =>
      Effect.sync(() => {
        if (running.delete(stepId(step))) stopped.push(stepId(step));
      }),
    progressOf: (step: StepRef) => progress.get(stepId(step)),
    // As Sites does, the size a fetch's progress last gave, kept once it ends.
    sizeOf: (step: StepRef) => {
      const p = progress.get(stepId(step));
      return p?.["unit"] === "bytes" && typeof p["total"] === "number"
        ? { bytes: p["total"], ...(p["estimate"] === true ? { estimate: true as const } : {}) }
        : undefined;
    },
    forgetSize: (step: StepRef) => void progress.delete(stepId(step)),
    attemptOf: (step: StepRef) => attempts.get(stepId(step)),
    triedOf: (step: StepRef) => tries.get(stepId(step)) ?? [],
    taskEnded: (task: string) =>
      Effect.andThen(
        waitAt("ended"),
        Effect.sync(() => void ended.push(task)),
      ),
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
  const fail = { next: false, corrupt: 0, conversion: false };
  // `next`: the next pass holds as it is offered.
  const passHolds: { next?: Hold } = {};
  // `next`: the next pass runs until the test ends it, which takes it from
  // `passRuns`; Media reports it running until then.
  const passWaits = { next: false };
  // `next`: the stretches the next cutting pass reports it kept, as when the
  // picture's keyframes moved the cut inward from the segments asked.
  // The stretches the next pass's cut kept, where the segments asked for are
  // moved by keyframes; `section`: where a part's cut starts and ends.
  const passKept: {
    next?: ReadonlyArray<{ from: number; to?: number }>;
    section?: ReadonlyArray<{ from: number; to?: number }>;
  } = {};
  // What the next pass reports its file arrived as, read from the file.
  const passArrived: { next?: { width?: number; height?: number; videoCodec?: string } } = {};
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
  // The container Media says a running pass makes its file in.
  const passContainers = new Map<string, "mkv">();
  // A file of its own holds, by its output, each time it is offered.
  const filesHolds: { [output: string]: Hold } = {};
  // A pass's output, made at once from its input, and its end.
  const made = (input: PassInput, end: (e: PassEnded) => Effect.Effect<void>) =>
    Effect.suspend(() => {
      const set = input.container.video;
      const container = set === undefined || set === "auto" ? "mp4" : set;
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
          arrived: passArrived.next ?? {},
          embedded: {
            subtitles: (embed?.subtitles ?? []).map((x) => ({
              language: x.language,
              automatic: x.automatic,
            })),
            chapters:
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
            // As Media tags a sound it copies, and adjusts one it converts.
            ...(input.loudness === undefined
              ? {}
              : { loudness: input.loudness === "tags" || input.soundCodec === undefined }),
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
  // How many conversions run on the processor now, as Media counts them.
  const converting = { cpu: 0 };
  const media = {
    convertingOn: (on: "cpu" | "gpu") => (on === "cpu" ? converting.cpu : 0),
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
        } else if (fail.corrupt > 0) {
          fail.corrupt--;
          yield* end({ _tag: "corrupt", path: input.files[0]!.path });
        } else if (fail.conversion && input.convert !== undefined) {
          fail.conversion = false;
          yield* end({
            _tag: "failed",
            failure: { code: "conversion_failed", params: { tool: "ffmpeg", at: 724 } },
          });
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
    files: (_step: StepRef, input: FilesInput, end: (e: Ended<MediaMade>) => Effect.Effect<void>) =>
      Effect.gen(function* () {
        const hold = filesHolds[input.output];
        if (hold !== undefined) return { _tag: "hold", hold } as const;
        const write = (name: string, text: string) => {
          const to = path.join(input.work, name);
          fs.writeFileSync(to, text);
          return to;
        };
        const files =
          input.output === "subtitles"
            ? input.tracks.map((t, i) => ({
                path: write(
                  `subtitle.${i}.${t.language}.${input.format}`,
                  fs.readFileSync(t.path, "utf8"),
                ),
                language: t.language,
                automatic: t.automatic,
              }))
            : input.output === "thumbnail"
              ? [{ path: write("thumbnail.jpg", fs.readFileSync(input.path, "utf8")) }]
              : input.output === "description"
                ? [{ path: write("description.txt", input.text) }]
                : [{ path: write("item.nfo", `<nfo>${input.nfo.id}</nfo>`) }];
        yield* end({ _tag: "done", value: { files, notices: [] } });
        return { _tag: "started" } as const;
      }),
    running: (step: StepRef) => passesRunning.has(stepId(step)),
    stop: (step: StepRef) => Effect.sync(() => void passesRunning.delete(stepId(step))),
    progressOf: (step: StepRef) => progress.get(stepId(step)),
    opOf: (step: StepRef) => passOps.get(stepId(step)),
    encoderOf: (step: StepRef) => passEncoders.get(stepId(step)),
    containerOf: (step: StepRef) => passContainers.get(stepId(step)),
  };

  // Folders on a drive that is unplugged: each reads offline, as does
  // everything under it.  Folders in `quiet` are on a drive that doesn't
  // answer: they read offline too, and Tasks' file calls under them fail
  // `Offline`, as Host's guard answers.
  const offline = new Set<string>();
  const quiet = new Set<string>();
  // Folders the user must pick again: each reads as one Host fails.
  const broken = new Set<string>();
  const under = (set: Set<string>, p: string) =>
    [...set].some((o) => p === o || p.startsWith(o + path.sep));
  const folderState: typeof host.folderState = (folder, at, need) =>
    broken.has(folder)
      ? Effect.succeed({ _tag: "failed", code: "pick_folder", path: folder, state: "invalid" })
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
        : host.folderState(folder, at, need);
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
        : Effect.tryPromise({ try: () => call(() => {}), catch: (e) => e }),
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
    mkdir: (dir: string, mode?: number) =>
      under(quiet, dir)
        ? Effect.fail(new Offline({ path: dir }))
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
  // The update Host's check found, which the queue's record carries.
  // Host's update check as the front reads it: the offer, its download's
  // state, and each Install or Stop sent to it, a dry run's marked.
  const update: {
    found?: AppUpdate;
    state: UpdateState;
    asked: Array<string | null>;
  } = { state: { phase: "offered" }, asked: [] };
  // Each offer's answer, as the Dispatcher gets it.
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
        folderState,
        follow: host.follow,
        volumeOf: host.volumeOf,
        takeBack: host.takeBack,
        at,
        files,
        queueWant: (want) => Effect.sync(() => void queueWants.push(want)),
        itemDone: () => Effect.sync(() => void finishedCount.n++),
        holdProgress: (hold) => holdProgress.get(hold.code),
        found: () => foundTools,
        snapshot: db.snapshot,
      },
      gatedSignIns,
    );
    own = yield* makeDispatcher(
      (step) =>
        Effect.tap(t.offer(step), (r) =>
          Queue.offer(offered, {
            step,
            tag: r._tag,
            ...(r._tag === "hold" ? { code: r.hold.code } : {}),
          }),
        ),
      t.held,
    );
    tasks = t;
    dispatcher = own;
    if (remover !== undefined) yield* Fiber.interrupt(remover);
    remover = yield* Effect.forkScoped(t.removeFinished);
    front = makeFront({
      // Counted: a set watch works out its actions from the set's counts.
      tasks: {
        ...t,
        setCounts: (w) =>
          Effect.andThen(
            Effect.sync(() => void setCounts.n++),
            t.setCounts(w),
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
      signInSourceChanged: Effect.suspend(() => t.signInModeChanged(undefined)),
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
  const setCounts = { n: 0 };
  // What Sites answers for each item's thumbnail, by `site/id`.
  const thumbnails = new Map<string, ThumbnailAnswer>();
  yield* start;
  yield* Effect.forkScoped(host.watch);
  yield* Effect.forkScoped(real.followVolumes);
  // A start after a crash: what ran before is left as the crash left it,
  // and new Tasks resume from the database, as the daemon's start does.
  const restart = Effect.gen(function* () {
    yield* real.drain;
    yield* start;
    yield* real.settleOrphans;
    yield* tasks.resumeAll;
  });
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
    Effect.map(db.snapshot(tasks.taskRecord(id, true)), (r) => {
      const d = decodeStrict(AnyRecord, r);
      if (Result.isFailure(d)) throw new Error(JSON.stringify(d.failure));
      // Every action marks `deletes` exactly as the one judgment of which
      // writes delete says (deletes.ts), but for a question's Discard, whose
      // mark also says the task goes now.
      for (const a of actionsIn(r))
        if (a["code"] !== "discard" && a["call"] !== undefined)
          expect([a["code"], a["deletes"] === true]).toEqual([a["code"], callDeletes(a["call"])]);
      return r as Rec;
    });
  // Waits for the task's record to satisfy `pred`, on the hub's events.
  const until = (id: string, pred: (r: Rec) => boolean) =>
    Effect.gen(function* () {
      const changes = (yield* hub.since(hub.current()))!;
      const got = yield* Stream.concat(
        Stream.make(undefined),
        changes.pipe(
          Stream.filter((e) => "change" in e && e.change.type === "task" && e.change.key === id),
        ),
      ).pipe(
        Stream.mapEffect(() => record(id)),
        Stream.filter((r) => pred(r)),
        Stream.runHead,
      );
      return Option.getOrThrow(got);
    }).pipe(Effect.scoped);

  const add = (p: Obj = {}) =>
    Effect.gen(function* () {
      const r = yield* tasks.add(
        { inputs: [{ _tag: "link", url: "https://fake.test/one" }], ...p } as never,
        session,
      );
      if (r._tag !== "created") throw new Error(`not created: ${JSON.stringify(r)}`);
      return { id: r.tasks[0]!.id, key: r.key, pin: r.pin };
    });
  const write = (id: string, patch: TaskPatch, dry = false) =>
    Effect.gen(function* () {
      const out = yield* tasks.writeItem({ _tag: "task", id }, patch, undefined, session, dry);
      return tasks.summarize(out.outcomes, 1);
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
  const fetched = (c: Call<SiteEnded<ReadonlyArray<Fetched>>>) =>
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
    thumbnails,
    frontReads,
    setCounts,
    call,
    watch,
    queueWants,
    finishedCount,
    update,
    attempts,
    tries,
    progress,
    get tasks() {
      return tasks;
    },
    get front() {
      return front;
    },
    restart,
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
    drive,
    offline,
    quiet,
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
    passWaits,
    passKept,
    passArrived,
    passConverted,
    converting,
    passRuns,
    filesHolds,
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
    fetches,
    segmentCalls,
    fetched,
    offered,
    passes,
    splits,
    passOps,
    passEncoders,
    passContainers,
    fail,
    stopped,
    ended,
    signedIn,
    homes,
    dir,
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
  video([{ id, carries: ["picture", "sound"], height, videoCodec: "h264", audioCodec: "aac" }]);
const formatsOf = (picks: ReadonlyArray<Pick>) => picks.map((p) => p.format).sort();

// ---- The add: profile, language, pin.

// Bug: an add recorded no device facts, so `soundTracks: auto` always took
// the original track.  The add records its device's language now.
it.effect("takes the sound track in the device's language", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.settingsWrite([
      { ref: { _tag: "device", id: h.device }, patch: { language: "de-AT" } },
    ]);
    const { id } = yield* h.add();
    yield* h.probe(
      video(
        [
          { id: "v", carries: ["picture"], height: 720, videoCodec: "h264" },
          { id: "en", carries: ["sound:en"], audioCodec: "aac" },
          { id: "de", carries: ["sound:de"], audioCodec: "aac" },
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
    const f = yield* Queue.take(h.fetches);
    expect(formatsOf(f.picks)).toEqual(["de", "v"]);
    expect((yield* h.tasks.addRecord((yield* h.record(id))["add"]))?.language).toBe("de-AT");
  }),
);

it.effect(
  "takes the link's site's profile, else the device's, or the one the client sent, and says where it came from",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.settingsWrite([
        { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.720p" } },
      ]);
      const active = yield* h.add();
      expect((yield* h.tasks.addRecord(active.key))?.spec.profile).toBe("builtin.720p");
      const sent = yield* h.add({ profile: "builtin.audio" });
      expect((yield* h.tasks.addRecord(sent.key))?.spec.profile).toBe("builtin.audio");
      // A task's view names the profile it reads, so a client never guesses it.
      expect((yield* h.record(active.id))["readsProfile"]).toBe("builtin.720p");
      expect((yield* h.record(sent.id))["readsProfile"]).toBe("builtin.audio");
      // A profile sent for one add leaves the device's own as it was.
      const device = yield* h.call("get", { ref: { _tag: "device", id: h.device } });
      expect(device["spec"]["activeProfile"]).toBe("builtin.720p");
      const missing = yield* h.tasks.add(
        { inputs: [{ _tag: "link", url: "https://fake.test/one" }], profile: "nope" },
        h.session,
      );
      expect(missing).toMatchObject({ _tag: "no_profile", profile: "nope" });
      // The picked built-in's own value, at the profile layer.
      expect((yield* h.record(active.id))["resolved"]["quality.height"]).toMatchObject({
        value: 720,
        layer: "profile",
        source: "built_in",
      });
      expect((yield* h.tasks.addRecord(active.key))?.profileFrom).toBe("yours");
      expect((yield* h.tasks.addRecord(sent.key))?.profileFrom).toBe("download");
      // The link's site's profile comes before the device's, and a profile
      // sent for one add before both.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "fake.test" }, patch: { profile: "builtin.1080p" } }],
      });
      const sited = yield* h.add();
      expect((yield* h.record(sited.id))["readsProfile"]).toBe("builtin.1080p");
      expect((yield* h.tasks.addRecord(sited.key))?.profileFrom).toBe("site");
      const picked = yield* h.add({ profile: "builtin.audio" });
      expect((yield* h.record(picked.id))["readsProfile"]).toBe("builtin.audio");
      expect((yield* h.tasks.addRecord(picked.key))?.profileFrom).toBe("download");
      // A pick equal to what the site remembers is the site's.
      const same = yield* h.add({ profile: "builtin.1080p" });
      expect((yield* h.tasks.addRecord(same.key))?.profileFrom).toBe("site");
      // A link's own Download names the profile its plan showed, which is
      // still where that profile came from.
      const plan = yield* h.call("plan", {
        of: { _tag: "links", inputs: [{ _tag: "link", url: "https://other.test/x" }] },
      });
      const download = (plan["planned"][0]["input"]["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "download",
      )!;
      const { _tag: _d, ...payload } = download["call"];
      const viaAction = yield* h.call("add", payload);
      expect(yield* h.tasks.addRecord(viaAction["add"]["key"])).toMatchObject({
        spec: { profile: "builtin.720p" },
        profileFrom: "yours",
      });
      // A queued add keeps what it was made with when the site forgets it.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "fake.test" }, patch: { profile: null } }],
      });
      expect((yield* h.record(sited.id))["readsProfile"]).toBe("builtin.1080p");
    }),
);

// ARCHITECTURE.md, Adds and subscriptions, "Which profile a link gets": in a
// paste of several sites each link gets its own site's profile, and a
// profile the add names covers every link.
it.effect(
  "a paste of links at several sites gives each its site's profile, as its plan said, until a profile picked for the add covers them all",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.settingsWrite([
        { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.720p" } },
        { ref: { _tag: "site", site: "fake.test" }, patch: { profile: "builtin.audio" } } as never,
      ]);
      const links = [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://other.test/two" },
      ];
      const p = yield* h.call("plan", { of: { _tag: "add", inputs: links } });
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      expect(
        (p["planned"] as ReadonlyArray<Rec>).map((x) => [x["profile"]["key"], x["profileFrom"]]),
      ).toEqual([
        ["builtin.audio", "site"],
        ["builtin.720p", "yours"],
      ]);
      // The Look up names no profile, so each link gets its own.
      const look = (p["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "look_up")!;
      expect(look["call"]["profile"]).toBeUndefined();
      const r = yield* h.call("add", { inputs: links });
      const ids = (r["tasks"] as ReadonlyArray<Rec>).map((t) => t["ref"]["id"] as string);
      const reads = () =>
        Effect.forEach(ids, (id) => Effect.map(h.record(id), (t) => t["readsProfile"]));
      expect(yield* reads()).toEqual(["builtin.audio", "builtin.720p"]);
      const key = r["add"]["key"] as string;
      expect(yield* h.tasks.addRecord(key)).toMatchObject({
        spec: { profile: "builtin.720p" },
        profileFrom: "yours",
      });
      // A site's profile is no one's pick: the row offers no way back from it.
      expect((yield* h.record(ids[0]!))["ownProfile"]).toBeUndefined();
      // A profile the person picks for one link stays theirs, whatever its
      // site's does; going back to the add's takes the add's.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id: ids[0] }, patch: { profile: "builtin.1080p" } }],
      });
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "fake.test" }, patch: { profile: null } }],
      });
      expect(yield* reads()).toEqual(["builtin.1080p", "builtin.720p"]);
      const back = yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id: ids[0] }, patch: { inheritProfile: true } }],
      });
      expect(back["results"][0]["outcome"]).toBe("changed");
      expect(yield* reads()).toEqual(["builtin.720p", "builtin.720p"]);
      // Its site's again, then a profile picked for the add covers both.
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "site", site: "fake.test" }, patch: { profile: "builtin.audio" } }],
      });
      const again = yield* h.call("add", { inputs: links });
      const againIds = (again["tasks"] as ReadonlyArray<Rec>).map((x) => x["ref"]["id"] as string);
      const againKey = again["add"]["key"] as string;
      const readsAgain = () =>
        Effect.forEach(againIds, (id) => Effect.map(h.record(id), (x) => x["readsProfile"]));
      expect(yield* readsAgain()).toEqual(["builtin.audio", "builtin.720p"]);
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: againKey }, patch: { profile: "builtin.720p" } }],
      });
      expect(yield* readsAgain()).toEqual(["builtin.720p", "builtin.720p"]);
      expect((yield* h.tasks.addRecord(againKey))?.profileFrom).toBe("download");
    }),
);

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
      expect(unknown["results"][0]["skipped"].map((x: Rec) => x["path"])).toEqual([
        ["patch", "profile"],
        ["patch", "remember"],
      ]);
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
        skipped: [{ code: "profile_removed", path: ["remember"] }],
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
        { code: "profile_removed", params: { key: gone }, path: ["patch", "remember"] },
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

it.effect("pins an add at the pin plan showed, at most current", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.defaults({ "quality.height": 480 });
    yield* h.defaults({ "quality.height": 1080 });
    const at = yield* h.add({ pin: 1 });
    expect(at.pin).toBe(1);
    expect((yield* h.record(at.id))["resolved"]["quality.height"].value).toBe(480);
    const above = yield* h.add({ pin: 99 });
    expect(above.pin).toBe(2);
  }),
);

// ---- Versions.

it.effect("keeps a queued task on its versions until Use current versions moves it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.defaults({ "quality.height": 720 });
    const { id } = yield* h.add();
    yield* h.defaults({ "quality.height": 480, folder: "/elsewhere" });
    const before = yield* h.record(id);
    expect(before["resolved"]["quality.height"].value).toBe(720);
    expect(before["versions"]).toEqual({
      pin: 1,
      older: [{ layer: "defaults", choices: ["quality.height", "folder"] }],
    });
    const action = (before["actions"] as ReadonlyArray<Rec>).find(
      (a) => a["code"] === "current_versions",
    );
    expect(action?.["call"]["batch"][0]["patch"]).toEqual({ versions: { to: 2 } });
    const older = yield* h.tasks.select({ versions: "older" });
    expect(older.rows.map((r) => r.t.id)).toEqual([id]);

    const r = yield* h.write(id, { versions: { to: 2 } });
    expect(r.changed).toEqual([id]);
    expect(r.paths).toEqual(
      expect.arrayContaining([
        ["versions", "defaults"],
        ["choices", "quality.height"],
      ]),
    );
    const after = yield* h.record(id);
    expect(after["resolved"]["quality.height"].value).toBe(480);
    expect(after["versions"]).toEqual({ pin: 2, older: [] });
    expect((yield* h.tasks.select({ versions: "older" })).rows).toEqual([]);
    // Nothing lowers a pin.
    expect((yield* h.write(id, { versions: { to: 1 } })).unchanged).toEqual([id]);
  }),
);

it.effect("reports no older version for a choice its started step fixed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    yield* h.defaults({ "quality.height": 480 });
    const r = yield* h.record(id);
    expect(r["resolved"]["quality.height"]).toMatchObject({
      value: 1080,
      layer: "started",
      source: "automatic",
      editable: { code: "fixed", params: { why: "started" } },
    });
    expect(r["versions"]["older"]).toEqual([]);
    expect(r["resolved"]["libraryType"]).toMatchObject({
      value: "general",
      layer: "started",
      source: "automatic",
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

// A change of which profile a task reads moves its pin forward, its own
// switch as its add's (ARCHITECTURE.md,
// Choices, profiles and settings, "A task reads the profile's … versions at its pin"), so it reads the new profile as it is now, not its first version.
it.effect("re-pins a task that switches to a profile of its own, and only that task", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({
      inputs: [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://fake.test/two" },
      ],
      profile: "builtin.720p",
    });
    const other = (yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE id != ${id}`)[0]!
      .id;
    yield* h.defaults({ "quality.height": 480 });
    expect((yield* h.write(other, { profile: "builtin.1080p" })).changed).toEqual([other]);
    expect((yield* h.record(other))["versions"]["pin"]).toBe(1);
    expect((yield* h.record(id))["versions"]["pin"]).toBe(0);
  }),
);

it.effect("re-pins a task that goes back to its add's profile, and only that task", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({
      inputs: [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://fake.test/two" },
      ],
      profile: "builtin.720p",
    });
    const other = (yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE id != ${id}`)[0]!
      .id;
    yield* h.write(other, { profile: "builtin.1080p" });
    yield* h.defaults({ "quality.height": 480 });
    expect((yield* h.write(other, { inheritProfile: true })).changed).toEqual([other]);
    expect((yield* h.record(other))["versions"]["pin"]).toBe(1);
    expect((yield* h.record(id))["versions"]["pin"]).toBe(0);
  }),
);

it.effect("moves the pin on every restart", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* f.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.defaults({ "quality.height": 480 });
    expect((yield* h.write(id, { retry: true })).changed).toEqual([id]);
    expect((yield* h.record(id))["versions"]["pin"]).toBe(1);
  }),
);

// A sign-in a site's challenge refused for want of its browser's
// user agent is fixed by signing in through a source that knows it, never
// by another account.
it.effect("a task failed needs_user_agent offers Sign in as its only fix", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* f.end({
      _tag: "failed",
      failure: { code: "needs_user_agent", params: { site: "fake" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    const failure = (yield* h.record(id))["state"]["failure"] as Rec;
    expect(failure).toMatchObject({ code: "needs_user_agent", params: { site: "fake" } });
    expect(codesOf(failure)).toEqual(["sign_in"]);
  }),
);

// A wait for a sign-in offers what can lift it, by why it waits: a sign-in
// the site refused, a fresh one or another account; an account that can't
// see the item, not old enough or not a member, another account, or access
// for that one; a sign-in that doesn't know its browser, one through a
// source that does.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { why: "refused", fixes: ["sign_in", "sign_in_other_account"] },
  { why: "no_access", fixes: ["sign_in_other_account"] },
  { why: "account_age", fixes: ["get_access", "sign_in_other_account"] },
  { why: "account_members", fixes: ["get_access", "sign_in_other_account"] },
  { why: "user_agent", fixes: ["sign_in"] },
  { why: "expired", fixes: ["sign_in"] },
] as const)("a task waiting for a sign-in, $why, offers $fixes", ({ why, fixes }) =>
  Effect.gen(function* () {
    const h = yield* setup;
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

// The app opens a sign-in's fix in Explore, at the page the site
// rules name, so no client keeps its own list of sign-in pages.  A site no
// rule names, known by its host, has its home for both.
it.effect("a sign-in's fixes name the page to open: the site's sign-in page, or its home", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const fixesOf = (site: string, url: string) =>
      Effect.gen(function* () {
        const { id } = yield* h.add({ inputs: [{ _tag: "link", url }] });
        yield* h.probe(separate);
        const f = yield* Queue.take(h.fetches);
        yield* f.end({ _tag: "failed", failure: { code: "age_restricted", params: { site } } });
        yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
        const failure = (yield* h.record(id))["state"]["failure"] as Rec;
        return (failure["actions"] as ReadonlyArray<Rec>).map((a) => [a["code"], a["params"]]);
      });
    const explore = { _tag: "explore" };
    expect(yield* fixesOf("youtube", "https://www.youtube.com/watch?v=one")).toEqual([
      ["get_access", { site: "youtube", page: "https://youtube.com/", source: explore }],
      [
        "sign_in_other_account",
        {
          site: "youtube",
          page: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
          source: explore,
          clear: expect.arrayContaining(["youtube.com", "google.com"]),
          account: "Google",
        },
      ],
    ]);
    expect(yield* fixesOf("example.org", "https://example.org/clips/two")).toEqual([
      ["get_access", { site: "example.org", page: "https://example.org/", source: explore }],
      [
        "sign_in_other_account",
        { site: "example.org", page: "https://example.org/", source: explore },
      ],
    ]);
    // Confirming it's you opens the site as the signed-in account.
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
    const held = (yield* h.record(id))["state"]["wait"]["hold"] as Rec;
    expect((held["actions"] as ReadonlyArray<Rec>).map((a) => [a["code"], a["params"]])).toEqual([
      ["confirm_at_site", { site: "youtube", page: "https://youtube.com/", source: explore }],
    ]);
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
      expect(fix!["code"]).toBe("confirm_at_site");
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
      message: "Confirm it's you at YouTube in a browser, then export your cookies file again",
    });
  }),
);

// A failure's sign-in fixes follow the source and say to Retry
// after, but needs_user_agent's stays Explore's whatever the source: Sites
// raises it exactly when a File or Browser sign-in has no user agent.
it.effect(
  "a failure's sign-in fixes follow the source and say Retry, except needs_user_agent's, which is Explore's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "signin", site: "youtube" }, patch: { mode: "browser" } }],
      });
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "setting", key: "browser" },
            patch: { value: { name: "firefox", profile: "Work" } },
          },
        ],
      });
      const fixesOf = (code: "age_restricted" | "needs_user_agent", url: string) =>
        Effect.gen(function* () {
          const { id } = yield* h.add({ inputs: [{ _tag: "link", url }] });
          yield* h.probe(separate);
          const f = yield* Queue.take(h.fetches);
          yield* f.end({ _tag: "failed", failure: { code, params: { site: "youtube" } } });
          yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
          const failure = (yield* h.record(id))["state"]["failure"] as Rec;
          return (failure["actions"] as ReadonlyArray<Rec>).map((a) => [a["code"], a["params"]]);
        });
      const browser = { _tag: "browser", browser: "firefox", profile: "Work" };
      expect(yield* fixesOf("age_restricted", "https://www.youtube.com/watch?v=one")).toEqual([
        ["get_access", { site: "youtube", source: browser }],
        ["sign_in_other_account", { site: "youtube", source: browser }],
      ]);
      expect(yield* fixesOf("needs_user_agent", "https://www.youtube.com/watch?v=two")).toEqual([
        [
          "sign_in",
          {
            site: "youtube",
            page: "https://accounts.google.com/ServiceLogin?service=youtube&continue=https%3A%2F%2Fwww.youtube.com%2F",
            source: { _tag: "explore" },
          },
        ],
      ]);
    }),
);

// A newer core waits for a sign-in where an older one failed: a task an
// older core failed so, as its database keeps it, still reads with its
// fixes, and Retry runs it again.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { code: "no_access", extra: {}, fixes: ["sign_in_other_account"] },
  { code: "sign_in_failed", extra: {}, fixes: ["sign_in", "sign_in_other_account"] },
  { code: "needs_user_agent", extra: {}, fixes: ["sign_in"] },
  { code: "sign_in_off", extra: {}, fixes: ["turn_on_sign_in"] },
  {
    code: "age_restricted",
    extra: { signedIn: true },
    fixes: ["get_access", "sign_in_other_account"],
  },
  {
    code: "members_only",
    extra: { signedIn: true },
    fixes: ["get_access", "sign_in_other_account"],
  },
] as const)(
  "a task an older core failed $code still reads with its sign-in fixes, and its Retry runs it again",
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

// A sign-in wall on a site whose sign-in is Off is fixed by turning
// its sign-in on, then trying again, in one action.
it.effect(
  "a task failed sign_in_off offers one fix that sets its site's sign-in to Auto and retries it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* f.end({ _tag: "failed", failure: { code: "sign_in_off", params: { site: "fake" } } });
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const failure = (yield* h.record(id))["state"]["failure"] as Rec;
      expect(codesOf(failure)).toEqual(["turn_on_sign_in"]);
      expect((failure["actions"] as ReadonlyArray<Rec>)[0]!["call"]).toMatchObject({
        _tag: "edit",
        batch: [
          { ref: { _tag: "signin", site: "fake" }, patch: { mode: "auto" } },
          { ref: { _tag: "task", id }, patch: { retry: true } },
        ],
      });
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

// The ask for feedback offers Send feedback, which only a client can
// open, and Not now, which dismisses its notice.
it.effect(
  "the feedback ask offers Send feedback with no call and Not now as the dismiss of its notice",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.toolNotices.push({
        id: "feedback_ask:10",
        code: "feedback_ask",
        params: { milestone: 10 },
        at: 1_000_000,
        feedbackAsk: true,
      });
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      const notice = (queue["notices"] as ReadonlyArray<Rec>)[0]!;
      expect(notice).toMatchObject({
        id: "feedback_ask:10",
        message:
          "Enjoying Arroxy? You've finished 10 downloads. Tell us what works and what doesn't.",
        actions: [
          { code: "send_feedback", message: "Send feedback" },
          {
            code: "not_now",
            message: "Not now",
            call: {
              _tag: "edit",
              batch: [{ ref: { _tag: "queue" }, patch: { dismiss: ["feedback_ask:10"] } }],
            },
          },
        ],
      });
      expect(notice["actions"][0]["call"]).toBeUndefined();
      expect(notice["needsPerson"]).toBeUndefined();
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
  "after an upgrade, the queue's What's new carries the import's report and Choose sites, and diagnostics its codes and counts",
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
    }),
);

// Once What's new's line is dismissed, its release notes stay a way back.
it.effect(
  "the queue's record offers the running Arroxy's release notes whether or not its What's new line shows",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["notices"]).toEqual([]);
      const notes = (queue["actions"] as ReadonlyArray<Rec>).filter(
        (a) => a["code"] === "release_notes",
      );
      const offered = [
        {
          code: "release_notes",
          params: { version: "0.0.0", page: releaseNotes },
          message: "See what's new in 0.0.0",
        },
      ];
      expect(notes).toEqual(offered);
      // With the line showing, the record still offers it, once.
      h.toolNotices.push({
        id: "updated:0.0.0",
        code: "updated",
        params: { version: "0.0.0" },
        at: 1_000_000,
        releaseNotes: true,
        dismiss: true,
      });
      const shown = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(shown["notices"]).toHaveLength(1);
      expect(
        (shown["actions"] as ReadonlyArray<Rec>).filter((a) => a["code"] === "release_notes"),
      ).toEqual(offered);
    }),
);

// A user's own tool is told on the core's record with what it costs,
// and its way back is one unset of its setting, alone or with a Retry.
it.effect(
  "the queue's record says what the user's own tool costs, with a Use Arroxy's own that unsets it, and a task failed on its missing file offers that and a Retry in one fix",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const file = path.join(h.dir, "own", "yt-dlp");
      const setting = { _tag: "setting", key: "tools.yt-dlp" };
      yield* h.call("edit", { batch: [{ ref: setting, patch: { value: file } }] });
      // Hand-written, as Host's `own_tool` notice (host.ts, `ownNotices`).
      h.toolNotices.push({
        id: "own_tool:yt-dlp",
        code: "own_tool",
        params: { tool: "yt-dlp", path: file },
        at: 1_000_000,
        reset: "yt-dlp",
      });
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["notices"]).toMatchObject([
        {
          code: "own_tool",
          message:
            "Arroxy runs your own yt-dlp, which it didn't test and doesn't update: a site's change may break downloads until you update it",
          actions: [{ code: "reset_tool", message: "Use Arroxy's own yt-dlp" }],
        },
      ]);
      const reset = (
        (queue["notices"] as ReadonlyArray<Rec>)[0]!["actions"] as ReadonlyArray<Rec>
      )[0]!;
      yield* send(h, reset);
      expect((yield* h.call("get", { ref: setting }))["userSet"]).toBe(false);

      yield* h.call("edit", { batch: [{ ref: setting, patch: { value: file } }] });
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* f.end({
        _tag: "failed",
        failure: { code: "own_tool_missing", params: { tool: "yt-dlp", path: file } },
      });
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const failure = (yield* h.record(id))["state"]["failure"] as Rec;
      expect(failure["message"]).toBe(`Your own yt-dlp isn't at ${file}`);
      expect(codesOf(failure)).toEqual(["reset_tool_and_retry"]);
      const fix = (failure["actions"] as ReadonlyArray<Rec>)[0]!;
      expect(fix["message"]).toBe("Use Arroxy's own yt-dlp and retry");
      yield* send(h, fix);
      expect((yield* h.call("get", { ref: setting }))["userSet"]).toBe(false);
      yield* h.until(id, (r) => r["state"]["_tag"] !== "failed");
    }),
);

// An older own yt-dlp rejects flags Arroxy passes and fails as a raw
// engine error, so every engine or pass failure of a tool the user runs
// as their own offers Use Arroxy's own and a Retry in one fix.
it.effect(
  "a failed engine error or pass of a tool the user runs as their own offers Use Arroxy's own and retry, which retries that task, and one of another tool offers none",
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
              command:
                "arroxy setting set browser --value-name firefox --value-profile '~/ff/work'",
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

// A browser Arroxy can't read points to Firefox's profiles and
// a cookies.txt file, both on the core's computer, which only that
// computer may point Arroxy at.
it.effect(
  "a browser locked against Arroxy offers a Firefox profile and a cookies.txt file on its notice to the core's own computer alone, and Sign in and Dismiss to a paired device too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const signin = { _tag: "signin", site: "youtube" };
      const edit = (ref: Rec, patch: Rec) => h.call("edit", { batch: [{ ref, patch }] });
      h.browser.read = {
        _tag: "unreadable",
        reason: "Failed to decrypt with DPAPI",
        locked: {
          firefox: [
            { browser: "firefox", profile: "abc.default-release", label: "default-release" },
          ],
        },
      };
      yield* edit({ _tag: "setting", key: "browser" }, { value: { name: "chrome" } });
      yield* edit(signin, { mode: "browser" });
      const fixes = (r: Rec) =>
        ((r["notices"] as ReadonlyArray<Rec>)[0]!["actions"] as ReadonlyArray<Rec>).map(
          (a) => a["code"],
        );
      expect(fixes(yield* h.call("get", { ref: signin }))).toEqual([
        "sign_in",
        "use_browser_profile",
        "pick_cookies_file",
        "dismiss",
      ]);
      expect(fixes(yield* h.callFromPhone("get", { ref: signin }))).toEqual(["sign_in", "dismiss"]);
      // Once a cookies.txt file is set, the site is pointed at it alone.
      yield* edit(
        { _tag: "setting", key: "cookies_file" },
        { value: process.platform === "win32" ? "C:\\srv\\cookies.txt" : "/srv/cookies.txt" },
      );
      expect(fixes(yield* h.call("get", { ref: signin }))).toEqual([
        "sign_in",
        "use_browser_profile",
        "use_cookies_file",
        "dismiss",
      ]);
      expect(fixes(yield* h.callFromPhone("get", { ref: signin }))).toEqual(["sign_in", "dismiss"]);
    }),
);

// The `browser` setting's record offers each browser profile
// yt-dlp would read on the core's computer, so a client offers a pick,
// named as the browser names it, never by the account signed in to it.
// The folders and files are where Firefox and Chrome keep them, as yt-dlp
// looks for them (cookies.py, 2026.08.19), hand-written: `profiles.ini`'s
// sections as Firefox writes them, `Local State`'s `info_cache` as Chrome
// does.
it.effect(
  "the browser setting's record offers the core's own computer each browser profile, the one set too, and a paired device none; a pick sets the setting, and one read before the setting changed is skipped",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // The start's look finds none, before any profile is written.
      yield* Deferred.await(h.browsersLooked);
      const home = h.browserHome;
      const ref = { _tag: "setting", key: "browser" };
      const write = (file: string, text: string) => {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
      };
      const [firefox, profiles, chrome] =
        process.platform === "win32"
          ? [
              path.join(home, "AppData", "Roaming", "Mozilla", "Firefox"),
              "Profiles/",
              path.join(home, "AppData", "Local", "Google", "Chrome", "User Data"),
            ]
          : process.platform === "darwin"
            ? [
                path.join(home, "Library", "Application Support", "Firefox"),
                "Profiles/",
                path.join(home, "Library", "Application Support", "Google", "Chrome"),
              ]
            : [
                path.join(home, ".mozilla", "firefox"),
                "",
                path.join(home, ".config", "google-chrome"),
              ];
      write(
        path.join(firefox, "profiles.ini"),
        [
          "[Profile1]",
          "Name=Work",
          "IsRelative=1",
          `Path=${profiles}xyz.work`,
          "",
          "[General]",
          "StartWithLastProfile=1",
          "Version=2",
          "",
        ].join("\n"),
      );
      write(path.join(firefox, profiles, "xyz.work", "cookies.sqlite"), "");
      write(
        path.join(chrome, "Local State"),
        JSON.stringify({ profile: { info_cache: { Default: { name: "Jo" } } } }),
      );
      write(path.join(chrome, "Default", "Network", "Cookies"), "");

      // A read of the record a minute after the start's look starts the
      // next, which publishes the record once it finds them.
      yield* TestClock.adjust("1 minute");
      const from = h.hub.current();
      yield* h.call("get", { ref });
      yield* Effect.scoped(
        Effect.gen(function* () {
          const events = yield* h.hub.since(from);
          yield* Stream.runHead(
            events!.pipe(
              Stream.filter(
                (e) => "change" in e && e.change.type === "setting" && e.change.key === "browser",
              ),
            ),
          );
        }),
      );
      const pick = (revision: string, name: string, profile: string) => ({
        _tag: "edit",
        batch: [{ ref, revision, patch: { value: { name, profile } } }],
      });
      const read = yield* h.call("get", { ref });
      expect(read["actions"]).toEqual([
        {
          code: "use_browser_profile",
          params: { browser: "chrome", profile: "Default", label: "Jo" },
          message: "Use Chrome's sign-ins from Jo",
          call: pick("0", "chrome", "Default"),
        },
        {
          code: "use_browser_profile",
          params: { browser: "firefox", profile: "xyz.work", label: "Work" },
          message: "Use Firefox's sign-ins from Work",
          call: pick("0", "firefox", "xyz.work"),
        },
      ]);
      expect((yield* h.callFromPhone("get", { ref }))["actions"]).toEqual([]);

      const [chromePick, firefoxPick] = read["actions"] as ReadonlyArray<Rec>;
      // The one ref's report of the edit a pick sends.
      const sent = (a: Rec) => {
        const { method, payload } = forward(a["call"], []);
        return Effect.map(h.call(method, payload), (r) => (r["results"] as ReadonlyArray<Rec>)[0]!);
      };
      expect((yield* sent(chromePick!))["outcome"]).toBe("changed");
      const set = yield* h.call("get", { ref });
      expect(set["spec"]).toEqual({ value: { name: "chrome", profile: "Default" } });
      expect((set["actions"] as ReadonlyArray<Rec>).map((a) => [a["code"], a["params"]])).toEqual([
        ["unset", undefined],
        ["use_browser_profile", { browser: "chrome", profile: "Default", label: "Jo" }],
        ["use_browser_profile", { browser: "firefox", profile: "xyz.work", label: "Work" }],
      ]);
      // Read before Chrome was picked.
      expect(yield* sent(firefoxPick!)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since" }],
      });
      expect((yield* h.call("get", { ref }))["spec"]).toEqual({
        value: { name: "chrome", profile: "Default" },
      });
    }),
);

// The cookies.txt pick writes the file only from its slot, so one
// sent without a file, or read before another client set one, never
// unsets the file the setting names; file mode with no file waits for one.
it.effect(
  "Use a cookies.txt file sent without a file points the site at the cookies.txt file and leaves the cookies_file setting as it is, set or unset; sent with one, it sets both",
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
      // The pick on the locked notice, read while no file is set.
      const pick = Effect.gen(function* () {
        yield* edit(signin, { mode: "browser" });
        const r = yield* h.call("get", { ref: signin });
        return ((r["notices"] as ReadonlyArray<Rec>)[0]!["actions"] as ReadonlyArray<Rec>).find(
          (a) => a["code"] === "pick_cookies_file",
        )!;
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
    }),
);

// What a person sends to get help, which Copy diagnostics copies and
// the CLI prints, leaves out who they are.
it.effect(
  "the diagnostics record carries the versions, the machine, the tools, the core's notices in words and Host's recent setups, the home folder read as ~ and a link's password left out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const home = path.join(h.dir, "home");
      h.toolRows.push({ tool: "yt-dlp", version: "2026.11.01", state: "failed" });
      h.toolNotices.push({
        id: "tool_blocked:yt-dlp",
        code: "tool_blocked",
        params: { tool: "yt-dlp", version: "2026.11.01", path: `${home}/arroxy/tools` },
        at: 2_000_000,
        needsPerson: true,
        fix: { retryTool: "yt-dlp" },
        show: `${home}/arroxy/tools`,
      });
      h.setupLines.push({
        at: 1_000_000,
        tool: "yt-dlp",
        version: "2026.11.01",
        kind: "first",
        tries: 2,
        outcome: "failed",
        elapsed: 1_500_000,
        manifest: "built_in",
        firstFailure: "network",
        error: `connect ECONNREFUSED via http://me:secret@proxy.lan:8080 for ${home}/arroxy/tools`,
      });
      const ref = { _tag: "diagnostics" };
      const r = yield* h.call("get", { ref });
      expect(r).toEqual({
        _tag: "diagnostics",
        ref,
        revision: expect.any(String),
        message: "Arroxy 0.0.0 on linux-x64",
        notices: [],
        actions: [],
        app: "0.0.0",
        contract: 1,
        platform: { os: "linux", release: "6.8.0", arch: "x64", runtime: "Node 24.11.0" },
        tools: [{ tool: "yt-dlp", version: "2026.11.01", state: "failed" }],
        told: [
          {
            code: "tool_blocked",
            message: "Something on this computer removes yt-dlp from ~/arroxy/tools",
            at: "1970-01-01T00:00:02.000000Z",
          },
        ],
        setups: [
          {
            at: "1970-01-01T00:00:01.000000Z",
            tool: "yt-dlp",
            version: "2026.11.01",
            kind: "first",
            outcome: "failed",
            tries: 2,
            seconds: 1.5,
            error: "connect ECONNREFUSED via http://…@proxy.lan:8080 for ~/arroxy/tools",
          },
        ],
      });
      // Its revision is the same while it says the same, and moves with it.
      expect((yield* h.call("get", { ref }))["revision"]).toBe(r["revision"]);
      h.setupLines.push({ ...h.setupLines[0]!, at: 3_000_000, outcome: "started", tries: 3 });
      expect((yield* h.call("get", { ref }))["revision"]).not.toBe(r["revision"]);
    }),
);

// A step waiting for a tool's setup shows how far the setup has come.
it.effect("a task held on a tool being set up shows the setup's progress on its hold", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    h.holdProgress.set("tool_setup", { done: 40, total: 100, unit: "bytes" });
    yield* heldAt(h, id, heldBy("tool_setup", false));
    const r = yield* h.record(id);
    expect(r["state"]["wait"]["hold"]).toMatchObject({
      code: "tool_setup",
      message: "Preparing",
      progress: { done: 40, total: 100, unit: "bytes" },
    });
  }),
);

// A failure the site gave a reason for keeps it; while the site's
// sign-in is Off its fix turns the sign-in on, else it is what an account
// that can't see the item can do, unless no account tried it: then
// Retry, the task's own verb, is all. A row an older release wrote has no
// `signedIn` and keeps both fixes.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["age_restricted", "off", {}, ["turn_on_sign_in"]],
  ["members_only", "off", {}, ["turn_on_sign_in"]],
  ["age_restricted", "off", { signedIn: false }, ["turn_on_sign_in"]],
  ["age_restricted", "auto", {}, ["get_access", "sign_in_other_account"]],
  ["members_only", "auto", {}, ["get_access", "sign_in_other_account"]],
  ["age_restricted", "auto", { signedIn: true }, ["get_access", "sign_in_other_account"]],
  ["age_restricted", "auto", { signedIn: false }, []],
  ["members_only", "auto", { signedIn: false }, []],
] as const)(
  "a task failed %s while its site's sign-in is %s, met with %j, offers %j",
  ([code, mode, extra, fixes]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "signin", site: "fake" }, patch: { mode } }],
      });
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* f.end({ _tag: "failed", failure: { code, params: { site: "fake", ...extra } } });
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const record = yield* h.record(id);
      const failure = record["state"]["failure"] as Rec;
      expect(failure["code"]).toBe(code);
      expect(codesOf(failure)).toEqual(fixes);
      // No account tried: Retry, the task's own verb, is what is left.
      if ((extra as Rec)["signedIn"] === false) expect(codesOf(record)).toContain("retry");
    }),
);

// An age-restricted video met anonymous while the sign-in was Off:
// turning the sign-in on offers Retry, not Get access, since no account
// ever tried.
it.effect("a failure no account tried offers only Retry once its site's sign-in is turned on", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.call("edit", {
      batch: [{ ref: { _tag: "signin", site: "fake" }, patch: { mode: "off" } }],
    });
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* f.end({
      _tag: "failed",
      failure: { code: "age_restricted", params: { site: "fake", signedIn: false } },
    });
    const fixes = (r: Rec) => codesOf(r["state"]["failure"] ?? { actions: [] });
    yield* h.until(id, (r) => fixes(r).includes("turn_on_sign_in"));
    const next = yield* h.watch({ of: { _tag: "task", id } });
    while ((yield* next)["_tag"] !== "live");
    yield* h.call("edit", {
      batch: [{ ref: { _tag: "signin", site: "fake" }, patch: { mode: "auto" } }],
    });
    let shown: Rec | undefined;
    while (shown === undefined || fixes(shown).length > 0) {
      const e = yield* next;
      if (e["_tag"] === "record") shown = e["record"] as Rec;
    }
    expect(fixes(shown)).toEqual([]);
    expect(codesOf(shown)).toContain("retry");
  }),
);

// The fixes follow the site's sign-in mode as it changes, its own or
// the setting every site without one follows, and a watching client hears
// of it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["its own mode", { ref: { _tag: "signin", site: "fake" }, patch: { mode: "off" } }],
  [
    "the setting every site follows",
    { ref: { _tag: "setting", key: "sign_in_mode" }, patch: { value: "off" } },
  ],
] as const)("a failed task's fixes follow its site's sign-in mode as %s changes", ([, edit]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* f.end({ _tag: "failed", failure: { code: "age_restricted", params: { site: "fake" } } });
    const fixes = (r: Rec) => codesOf(r["state"]["failure"] ?? { actions: [] });
    yield* h.until(id, (r) => fixes(r).includes("get_access"));
    const next = yield* h.watch({ of: { _tag: "task", id } });
    while ((yield* next)["_tag"] !== "live");
    yield* h.call("edit", { batch: [edit] });
    // Told by the watch, not read again.
    let shown: ReadonlyArray<unknown> = [];
    while (shown.join() !== "turn_on_sign_in") {
      const e = yield* next;
      if (e["_tag"] === "record") shown = fixes(e["record"]);
    }
    expect(shown).toEqual(["turn_on_sign_in"]);
  }),
);

// A sign-in fix names where the site's sign-in comes from, so a
// watching client hears of it again when the browser setting changes, for
// any failure whose fix carries the source.
it.effect(
  "a failed task's sign-in fix shows the new browser when the browser setting changes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const edit = (ref: Rec, patch: Rec) => h.call("edit", { batch: [{ ref, patch }] });
      yield* edit({ _tag: "signin", site: "fake" }, { mode: "browser" });
      yield* edit({ _tag: "setting", key: "browser" }, { value: { name: "firefox" } });
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      yield* f.end({ _tag: "failed", failure: { code: "no_access", params: { site: "fake" } } });
      const browserOf = (r: Rec) => r["state"]["failure"]?.["actions"]?.[0]?.["params"]?.["source"];
      yield* h.until(id, (r) => browserOf(r)?.["browser"] === "firefox");
      const next = yield* h.watch({ of: { _tag: "task", id } });
      while ((yield* next)["_tag"] !== "live");
      // A write of a setting that moves no sign-in's source tells the task
      // nothing; the browser's does.
      yield* edit({ _tag: "setting", key: "load_limit" }, { value: 2 });
      yield* edit({ _tag: "setting", key: "browser" }, { value: { name: "chrome" } });
      // Told by the watch, not read again.
      let shown: unknown;
      let records = 0;
      while (shown !== "chrome") {
        const e = yield* next;
        if (e["_tag"] === "record") {
          records += 1;
          shown = browserOf(e["record"])?.["browser"];
        }
      }
      expect({ shown, records }).toEqual({ shown: "chrome", records: 1 });
    }),
);

// ---- Edits, started values and editability.

// An edit to a choice its running fetch read never changes what
// that fetch makes; it is written, reported not made, and the started
// value stays on top.
it.effect("holds what the fetch started with through an edit", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { "quality.height": 1080 } });
    yield* h.add({
      inputs: [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://fake.test/two" },
      ],
    });
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    expect(formatsOf(f.picks)).toEqual(["a", "v1080"]);
    const r = yield* h.write(id, { choices: { "quality.height": 720, kind: "audio" } });
    expect(r.layer).toBe("add"); // an add's only task writes its add's layer
    expect(r.skipped).toEqual(
      expect.arrayContaining([
        { code: "started", ids: [id], path: ["patch", "choices", "quality.height"] },
        { code: "started", ids: [id], path: ["patch", "choices", "kind"] },
      ]),
    );
    const rec = yield* h.record(id);
    expect(rec["resolved"]["quality.height"]).toMatchObject({ value: 1080, layer: "started" });
    expect(rec["resolved"]["kind"]).toMatchObject({ value: "as_served", layer: "started" });
    yield* h.fetched(f);
    const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(
      h.passes
        .at(-1)
        ?.files.map((x) => path.basename(x.path))
        .sort(),
    ).toEqual(["a.part-file", "v1080.part-file"]);
    expect(done["resolved"]["quality.height"]).toMatchObject({
      value: 1080,
      editable: { code: "fixed", params: { why: "delivered" } },
    });
  }),
);

it.effect("drops what a fetch started with when it holds before any file", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    expect((yield* h.record(id))["resolved"]["quality.height"]["editable"]).toMatchObject({
      code: "fixed",
    });
    yield* f.end({
      _tag: "hold",
      hold: {
        code: "cooldown",
        params: { site: "fake" },
        since: 0,
        keys: ["never"],
        startNow: false,
        tryNow: true,
      },
    });
    const r = yield* h.until(id, (x) => x["resolved"]["quality.height"]["layer"] !== "started");
    expect(r["resolved"]["quality.height"]["editable"]).toEqual({
      code: "changes_now",
      message: "Changes now",
    });
    expect(r["resolved"]["folder"]["editable"]["code"]).toBe("changes_now");
  }),
);

const toolHold: Hold = {
  code: "tool_setup",
  params: { tool: "ffmpeg" },
  since: 0,
  keys: ["never"],
  startNow: false,
  tryNow: false,
};

// Bug: a fetch that held the moment it was offered kept what its steps
// started with, read stale before `begin` recorded them.
it.effect("drops what a fetch started with when it holds as it is offered", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    h.fetchHolds.next = toolHold;
    yield* h.probe(separate);
    for (;;) {
      const o = yield* Queue.take(h.offered);
      if (o.step.task === id && o.step.kind === "fetch") {
        expect(o).toMatchObject({ tag: "hold", code: "tool_setup" });
        break;
      }
    }
    const r = yield* h.record(id);
    expect(r["resolved"]["quality.height"]["layer"]).not.toBe("started");
    expect(r["resolved"]["folder"]["editable"]["code"]).toBe("changes_now");
  }),
);

// A fetch held as it is offered, until the test offers it again.
const heldBy = (
  code: "cooldown" | "no_answer" | "tool_setup" | "tool_retry" | "no_connection",
  tryNow: boolean,
): Hold => ({
  ...(code === "cooldown" || code === "no_answer"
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

// Try now: one table says when it applies, which the task's own actions,
// a set's actions and a write all read.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a cooldown", heldBy("cooldown", true), true],
  ["a tool's setup backoff", heldBy("tool_retry", true), true],
  ["a tool being set up", heldBy("tool_setup", false), false],
  ["a tool's download getting no answer", heldBy("no_connection", true), true],
  ["a site that gives no answer", heldBy("no_answer", true), true],
] as const)("Try now on a step held by %s", ([, hold, passes]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* heldAt(h, id, hold);
    const r = yield* h.record(id);
    expect(codesOf(r).includes("try_now")).toBe(passes);
    // The task carries the action; its hold doesn't repeat it, or a client lists it twice.
    const holdActions = (r["state"]["wait"]["hold"]["actions"] ?? []) as ReadonlyArray<Rec>;
    expect(holdActions.map((a) => a["code"])).not.toContain("try_now");
    const set = yield* h.call("find", { of: { _tag: "task", where: { ids: [id] } } });
    expect((set["actions"] as ReadonlyArray<Rec>).some((a) => a["code"] === "try_now")).toBe(
      passes,
    );
    expect(yield* h.write(id, { tryAt: true })).toMatchObject(
      passes
        ? { changed: [id], paths: [["tryAt"]] }
        : { skipped: [{ code: "not_settable", ids: [id] }] },
    );
  }),
);

// A download that got no answer may need a VPN or proxy: its wait, a
// tool's or a site's, and the notice of a tool Arroxy can't download lead
// to the route, which the app opens in Settings and the CLI names.
it.effect(
  "a wait on a download that got no answer, a tool's or a site's, and the notice of a tool Arroxy can't download offer Settings at the route",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const route = [["show_setting", { setting: "route" }]];
      const fixes = (r: Rec) =>
        ((r["actions"] ?? []) as ReadonlyArray<Rec>).map((a) => [a["code"], a["params"]]);
      for (const hold of [heldBy("no_connection", true), heldBy("no_answer", true)]) {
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

// A task-set watch works its actions out again on every event it
// matches, so planning each task there made a few hundred tasks minutes
// behind.
it.effect(
  "a set's actions plan none of its tasks, and its Try now reaches only the task Try now passes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const passes = yield* h.add();
      yield* heldAt(h, passes.id, heldBy("cooldown", true));
      const not = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/two" }] });
      yield* heldAt(h, not.id, heldBy("tool_setup", false), "two");
      const where = { ids: [passes.id, not.id] };
      const reads = h.layerReads.n;
      expect((yield* h.tasks.setCounts(where)).counts.split(",")).toContain("try_now:1");
      const { actions } = yield* h.tasks.setActions(where);
      const tryNow = actions.find((x) => x["code"] === "try_now") as Rec;
      expect(
        yield* h.tasks.select({ reach: tryNow["reach"]["of"]["where"]["reach"] }),
      ).toMatchObject({
        rows: [{ t: { id: passes.id } }],
      });
      expect(h.layerReads.n).toBe(reads);
    }),
);

it.effect(
  "a Rework without Retry in a task's edit is skipped on its own, and a want beside it still applies",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      expect(yield* h.write(id, { rework: ["media"], want: "paused" })).toMatchObject({
        changed: [id],
        skipped: [{ code: "not_settable", ids: [id], path: ["patch", "rework"] }],
      });
      expect((yield* h.record(id))["want"]).toBe("paused");
    }),
);

it.effect("Try now applies to a paused task only once it is resumed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* heldAt(h, id, heldBy("cooldown", true));
    yield* h.write(id, { want: "paused" });
    expect(codesOf(yield* h.record(id))).not.toContain("try_now");
    expect(yield* h.write(id, { tryAt: true })).toMatchObject({
      skipped: [{ code: "not_settable", ids: [id] }],
    });
    // Resumed, its fetch is offered again and holds again: Try now is back.
    h.fetchHolds.next = heldBy("cooldown", true);
    yield* h.write(id, { want: "go" });
    yield* h.until(id, (r) => codesOf(r).includes("try_now"));
    expect(yield* h.write(id, { tryAt: true })).toMatchObject({ changed: [id] });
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
        skipped: [{ code: "not_opened", params: { why: "shown" } }],
      });
      expect(h.opener.started).toEqual([]);
      expect(h.opener.revealed).toEqual([file]);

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

      // Deleted outside Arroxy: its record no longer offers the file.
      fs.rmSync(file);
      expect(yield* openIt(h.call)).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "not_opened", params: { why: "no_file" } }],
      });
    }),
);

it.effect(
  "offers Open and Show in folder at its main file first, then Download again, on a done task, and marks only its Remove as deleting, on the task and on its set",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(codesOf(r)).toEqual(["open_file", "show_folder", "download_again", "remove"]);
      // Finding the file is the everyday job after a download: the file the
      // record names as its media, shown in its folder.
      const media = (r["outputs"] as ReadonlyArray<Rec>).find((o) => o["output"] === "media")!;
      expect(r["actions"][1]).toMatchObject({ params: { path: media["files"][0] } });
      const set = yield* h.call("find", { of: { _tag: "task", where: { ids: [id] } } });
      const again = (set["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "download_again",
      );
      expect(again).toMatchObject({ reach: { count: 1 } });
      // Clients set what deletes apart: Remove does, Download again doesn't.
      const deleting = (as: ReadonlyArray<Rec>) =>
        as.map((a) => [a["code"], a["deletes"] === true]);
      expect(deleting(r["actions"])).toEqual([
        ["open_file", false],
        ["show_folder", false],
        ["download_again", false],
        ["remove", true],
      ]);
      // A set's actions are its verbs: one folder per task is no set's to show.
      expect(deleting(set["actions"])).toEqual(deleting(r["actions"]).slice(2));
      const { _tag, ...payload } = again!["call"];
      const out = yield* h.call(_tag, payload);
      expect(out["results"][0]).toMatchObject({ outcome: "changed" });
      expect((yield* h.record(id))["resolved"]["duplicates"]).toMatchObject({ value: "again" });
    }),
);

// Bug: a task its probe answered but that ended before its download, as
// one cancelled at its question, showed its bare link while Retry probed
// it again, Library having recorded its item only at its download.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { ended: "a done video", choices: {}, verb: "Download again", by: "download_again" },
  {
    ended: "a video cancelled at its question",
    choices: { "*": "ask" },
    verb: "Retry",
    by: "retry",
  },
] as const)(
  "$ended's row keeps its title while $verb probes it again, until the new probe answers",
  ({ choices, by }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices });
      yield* h.probe(separate);
      let ended: Rec;
      if (by === "download_again") {
        yield* h.fetched(yield* Queue.take(h.fetches));
        ended = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      } else {
        yield* h.until(id, (x) => x["summary"]?.["title"] === "One");
        yield* h.write(id, { want: "cancelled" });
        ended = yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      }
      expect(ended["summary"]).toEqual({ link: "https://fake.test/one", title: "One" });
      const again = (ended["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === by)!;
      const { _tag, ...payload } = again["call"];
      yield* h.call(_tag, payload);
      expect((yield* h.record(id))["summary"]).toEqual(ended["summary"]);
      // The new probe's title, once it answers, wins over what was kept.
      yield* h.probe({ ...separate, catalog: { title: "One (remastered)" } });
      yield* h.until(id, (x) => x["summary"]["title"] === "One (remastered)");
    }),
);

// A page whose video is embedded from another site: the task's row says
// that site beside the page's, which the link pasted keeps (the add bar's
// "A page · 1 video (embedded from youtube.com)").  yt-dlp's offer for such a
// page links the video's own page (`webpage_url`), as its generic reader
// reports an embedded YouTube video.
it.effect(
  "a looked-up page whose video's own link is at another site says that site and its word for its media, and a video at the pasted link's site or its own short link's says none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { "*": "ask" } });
      yield* h.probe({ ...separate, link: "https://www.youtube.com/watch?v=jNQXAC9IVRw" });
      const row = yield* h.until(id, (x) => x["summary"]?.["title"] === "One");
      expect(row["summary"]).toMatchObject({
        embeddedFrom: {
          site: "youtube",
          host: "youtube.com",
          entryWord: "videos",
          page: "fake.test",
        },
      });
      const other = yield* h.add({ choices: { "*": "ask" } });
      yield* h.probe(separate);
      const own = yield* h.until(other.id, (x) => x["summary"]?.["title"] === "One");
      expect(own["summary"]).not.toHaveProperty("embeddedFrom");
      // SoundCloud's own short link, which no rule's host names, leads to a
      // track at soundcloud.com: the same site, no embed.
      const short = yield* h.add({
        inputs: [{ _tag: "link", url: "https://on.soundcloud.com/AbCd1" }],
        choices: { "*": "ask" },
      });
      yield* h.probe({ ...separate, link: "https://soundcloud.com/someone/a-track" });
      const track = yield* h.until(short.id, (x) => x["summary"]?.["title"] === "One");
      expect(track["summary"]).not.toHaveProperty("embeddedFrom");
    }),
);

// What a probe got is in the library before any download of it.
it.effect(
  "an item probed twice and never downloaded is in the library with its latest probe's title and no result",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { "*": "ask" } });
      // Probed, cancelled at its question, Retried and probed again under a
      // new title, cancelled again.
      for (const title of ["One", "One (remastered)"]) {
        if (title !== "One") yield* h.write(id, { retry: true });
        yield* h.probe({ ...separate, catalog: { title } });
        yield* h.until(id, (x) => x["summary"]?.["title"] === title);
        yield* h.write(id, { want: "cancelled" });
        yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      }
      const ref = { _tag: "item", site: "fake", id: "one" };
      expect(yield* h.call("get", { ref })).toMatchObject({
        _tag: "item",
        link: "https://fake.test/one",
        catalog: { title: "One (remastered)" },
        gone: false,
        results: [],
      });
      const found = yield* h.call("find", { of: { _tag: "item", where: { result: ["none"] } } });
      expect((found["records"] as ReadonlyArray<Rec>).map((r) => r["ref"])).toEqual([ref]);
    }),
);

// An ended task keeps what its downloader kept from the item's probe, so
// the library can learn the item's fields later: no way of ending drops it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([{ ended: "done" }, { ended: "failed" }, { ended: "cancelled" }] as const)(
  "a task that ends $ended keeps the data its downloader kept for fetching",
  ({ ended }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      // Hand-written, modeled on the fake downloader's probe result.
      const fetchData = {
        downloader: "fake",
        version: "1",
        route: "direct",
        identity: "anonymous",
        who: "[]",
        link: "https://fake.test/one",
        data: { uploader: "someone" },
      } as const;
      yield* (yield* Queue.take(h.probes)).end({
        _tag: "done",
        value: { item: { site: "fake", id: "one" }, offer: separate, fetchData },
      });
      const f = yield* Queue.take(h.fetches);
      if (ended === "done") yield* h.fetched(f);
      else if (ended === "failed")
        yield* f.end({
          _tag: "failed",
          failure: { code: "needs_user_agent", params: { site: "fake" } },
        });
      else yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === ended);
      const [row] = yield* h.sql<{
        fetch_data: string | null;
      }>`SELECT fetch_data FROM tasks_tasks WHERE id = ${id}`;
      expect(JSON.parse(row!.fetch_data!)).toEqual(fetchData);
    }),
);

// Only an item task that ends done is a finished download, which
// Host counts toward asking for feedback.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { ended: "done", counted: 1 },
  { ended: "failed", counted: 0 },
  { ended: "cancelled", counted: 0 },
] as const)("a task that ends $ended counts $counted finished downloads", ({ ended, counted }) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    if (ended === "done") yield* h.fetched(f);
    else if (ended === "failed")
      yield* f.end({
        _tag: "failed",
        failure: { code: "needs_user_agent", params: { site: "fake" } },
      });
    else yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (r) => r["state"]["_tag"] === ended);
    expect(h.finishedCount.n).toBe(counted);
  }),
);

// A finished download counts once: Download again on a done task, a duplicate
// (done, with nothing downloaded) and a rework's remake of the file add none.
it.effect("a done item task counts once; Download again and a duplicate count nothing more", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const choices = { folder, "embed.cover": false };
    const first = yield* h.add({ choices });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
    expect(h.finishedCount.n).toBe(1);
    const downloadAgain = ((yield* h.record(first.id))["actions"] as ReadonlyArray<Rec>).find(
      (x) => x["code"] === "download_again",
    )!;
    yield* send(h, downloadAgain);
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(first.id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "done");
    expect(h.finishedCount.n).toBe(1);
    const second = yield* h.add({ choices });
    yield* h.probe(rich());
    const dup = yield* h.until(second.id, (r) => r["state"]["_tag"] === "done");
    expect(noticeCodes(dup)).toContain("duplicate");
    expect(h.finishedCount.n).toBe(1);
  }),
);

// Under Convert, a copy whose picture isn't in Convert's codec isn't had:
// the task makes its own beside it rather than ending as a duplicate.
it.effect("a download under a TV built-in makes its own file beside a copy in another codec", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const first = yield* h.add({ choices: { folder } });
    yield* h.probe(separate);
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
    const tv = yield* h.add({ profile: "builtin.tv_720p", choices: { folder } });
    yield* h.probe(separate);
    yield* h.fetched(yield* Queue.take(h.fetches));
    const done = yield* h.until(tv.id, (r) => r["state"]["_tag"] === "done");
    expect(noticeCodes(done)).not.toContain("duplicate");
  }),
);

// A restart drops the data its downloader kept, and one that ends before
// its probe answers ends without it.
it.effect(
  "a Retry that ends before it probes again ends without the data its downloader kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      yield* h.write(id, { retry: true });
      yield* Queue.take(h.probes);
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "cancelled");
      const [row] = yield* h.sql<{
        fetch_data: string | null;
      }>`SELECT fetch_data FROM tasks_tasks WHERE id = ${id}`;
      expect(row!.fetch_data).toBeNull();
    }),
);

// Bug: a fetch that asked for a fresh probe kept what its steps started with.
it.effect("drops what a fetch started with when it asks for a fresh probe before any file", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* f.end({ _tag: "reprobe" });
    yield* Queue.take(h.probes);
    const r = yield* h.record(id);
    expect(r["resolved"]["quality.height"]["layer"]).not.toBe("started");
    expect(r["resolved"]["folder"]["editable"]["code"]).toBe("changes_now");
    expect(fs.existsSync(f.work)).toBe(false);
  }),
);

// A fetch's fresh probe asks for the item the task already found, at its
// own link: a link it was added with that leads there, such as a share
// link, isn't followed again.
it.effect(
  "probes the item it found again by its own link when a fetch asks for a fresh probe",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/s/abc" }] });
      const first = yield* h.probe(separate);
      expect([first.link, first.item]).toEqual(["https://fake.test/s/abc", undefined]);
      yield* (yield* Queue.take(h.fetches)).end({ _tag: "reprobe" });
      const again = yield* Queue.take(h.probes);
      expect([again.link, again.item]).toEqual([
        "https://fake.test/one",
        { site: "fake", id: "one" },
      ]);
    }),
);

// Bug: an edit to an ended task's choices sent no event for it.
it.effect("tells a watcher when an ended task's choices change", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* f.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    const from = h.hub.current();
    expect((yield* h.write(id, { choices: { "quality.frameRate": 30 } })).changed).toEqual([id]);
    expect(yield* h.changesSince(from)).toContain(`task:${id}`);
  }),
);

// A watch reads on a read-only connection of its own the moment an event
// wakes it, so the event must not go out before what it tells commits.
it.effect(
  "a task's event goes out once the write it tells of commits, and never for one rolled back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      const from = h.hub.current();
      const inside = yield* h.sql.withTransaction(
        Effect.andThen(h.tasks.held(f.step, Effect.void), h.changesSince(from)),
      );
      expect(inside).not.toContain(`task:${id}`);
      expect(yield* h.changesSince(from)).toContain(`task:${id}`);
      const after = h.hub.current();
      yield* Effect.exit(
        h.sql.withTransaction(
          Effect.andThen(h.tasks.held(f.step, Effect.void), Effect.fail("rolled back")),
        ),
      );
      expect(yield* h.changesSince(after)).toEqual([]);
    }),
);

// Bug: an add's edit read and wrote its tasks without their locks, so it
// landed between an offer reading the plan and its fetch starting: the
// edit was reported made while the fetch took the old value.
it.effect("never lands an add's edit between an offer's plan and its fetch", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add({ choices: { "quality.height": 1080 } });
    const g = yield* h.holdBegin;
    yield* h.probe(separate);
    yield* Deferred.await(g.entered);
    // The edit runs at once, as far as it goes before it waits.
    const writer = yield* Effect.forkChild(
      h.tasks.writeAdd(key, { choices: { "quality.height": 720 } }, undefined, h.session, false),
      { startImmediately: true },
    );
    yield* Deferred.succeed(g.go, undefined);
    const r = yield* Fiber.join(writer);
    const f = yield* Queue.take(h.fetches);
    expect(formatsOf(f.picks)).toEqual(["a", "v1080"]);
    expect(r.skipped).toContainEqual({
      code: "started",
      ids: [id],
      path: ["patch", "choices", "quality.height"],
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
    // As served, its offer's picture and sound make a video.
    expect(yield* ids({ kind: ["audio", "video"] })).toEqual([a.id, b.id]);
    expect(yield* ids({ text: "MORNING" })).toEqual([a.id]);
    expect(yield* ids({ text: "ada lake" })).toEqual([a.id]);
    expect(yield* ids({ text: b.id.toUpperCase() })).toEqual([b.id]);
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

// TaskWhere (tasks.ts): a task's site is its item's once probed, else its
// link's, as its holds name it, so the downloads one site holds before any
// is read are that site's; a person names it by its key, a host, a link or
// the name messages show it by (sites.ts `siteOfWord`).
it.effect(
  "reaches a site's tasks by its key, a host, a link or its name, those not read yet by their link's site: in a site filter, a count by site, Find's text and a trouble about the site",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const at = (url: string) =>
        Effect.map(h.add({ inputs: [{ _tag: "link", url }] }), (t) => t.id);
      h.probeHolds.next = {
        code: "cooldown",
        params: { site: "fixture-c" },
        since: 0,
        until: 600_000_000,
        keys: ["never"],
        startNow: false,
        tryNow: true,
      };
      const cinder = yield* at("https://c.fixture.test/item/h001");
      yield* h.until(cinder, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "cooldown");
      const bramble = yield* at("https://b.fixture.test/item/h001");
      const ids = (w: TaskWhere) =>
        Effect.map(h.tasks.select(w), ({ rows }) => rows.map((r) => r.t.id));
      for (const word of [
        "fixture-c",
        "Cinder Trail",
        "cinder trail",
        "cindertrail.video",
        "https://c.fixture.test/item/h002",
      ])
        expect(yield* ids({ site: [word] })).toEqual([cinder]);
      expect(yield* ids({ site: ["Cinder"] })).toEqual([]);
      expect(yield* ids({ text: "cinder TRAIL" })).toEqual([cinder]);
      const groups = (yield* h.call("find", {
        of: { _tag: "task", where: { ids: [cinder, bramble] } },
        groupBy: ["site"],
      }))["groups"] as ReadonlyArray<Rec>;
      expect(groups.map((g) => [g["key"], g["count"]])).toEqual([
        [{ site: "fixture-c" }, 1],
        [{ site: "fixture-b" }, 1],
      ]);
      const cooling = (about: string) => ({ of: "hold" as const, code: "cooldown", about });
      for (const about of ["fixture-c", "Cinder Trail"])
        expect(yield* ids({ trouble: [cooling(about)] })).toEqual([cinder]);
      expect(yield* ids({ trouble: [cooling("Bramble Clips")] })).toEqual([]);
    }),
);

// A page token marks where a page ended in the set's order, so a task
// that leaves or joins the set between pages never skips or repeats one.
it.effect(
  "pages a task set from where the last page ended, whatever left it meanwhile, refusing a token that names no place in the set",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids: Array<string> = [];
      for (let i = 0; i < 3; i++) ids.push((yield* h.add()).id);
      const of = { _tag: "task", where: { ids } };
      const first = yield* h.call("find", { of, page: { limit: 1 } });
      expect(first["records"].map((r: Rec) => r["ref"]["id"])).toEqual([ids[0]]);
      yield* h.write(ids[0]!, { remove: true });
      const second = yield* h.call("find", { of, page: { after: first["next"], limit: 1 } });
      expect(second["records"].map((r: Rec) => r["ref"]["id"])).toEqual([ids[1]]);
      const third = yield* h.call("find", { of, page: { after: second["next"], limit: 1 } });
      expect(third["records"].map((r: Rec) => r["ref"]["id"])).toEqual([ids[2]]);
      expect(third["next"]).toBeUndefined();
      // A token that names no place in the set is refused, never read as the first page.
      const bad = yield* Effect.flip(h.call("find", { of, page: { after: "1", limit: 1 } }));
      expect(bad).toMatchObject({ _tag: "invalid", problems: [{ path: ["page", "after"] }] });
    }),
);

// Every other set's token marks a place in its order too: the page's last
// row leaving the set, or a row joining it before that row, never makes
// the next page skip or repeat one.
const refsOf = (page: Rec) => (page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]);
const madeFrom = (h: Effect.Success<typeof setup>, name: string) =>
  Effect.gen(function* () {
    const url = `https://fake.test/${name}`;
    const { id } = yield* h.add({
      inputs: [{ _tag: "link", url }],
      choices: { folder: h.drive.point, "embed.cover": false },
    });
    yield* h.probe(rich({ link: url, catalog: { title: name } }), "fake", name);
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
        const of = { _tag: "signin", where: {} };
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

// A bulk Cancel ends many tasks at one time: paging one at a time through
// tasks that ended together still lists each once.
it.effect(
  "a task set sorted by when it ended pages through tasks that ended at once, each once",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids = [(yield* h.add()).id, (yield* h.add()).id, (yield* h.add()).id];
      yield* h.call("edit", {
        batch: ids.map((id) => ({ ref: { _tag: "task", id }, patch: { want: "cancelled" } })),
      });
      for (const id of ids) yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      const of = { _tag: "task", where: {} };
      const seen: Array<string> = [];
      let after: unknown = undefined;
      do {
        const page: Rec = yield* h.call("find", {
          of,
          sort: "ended",
          page: { limit: 1, ...(after ? { after } : {}) },
        });
        seen.push(...(page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]));
        after = page["next"];
      } while (after !== undefined);
      expect(seen.toSorted()).toEqual(ids.toSorted());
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

// Explore's Home lists the sites a person downloads from by how many of
// Done's finished downloads each has.
it.effect(
  "a task set counted by site gives each task's site with its count and the task that ended last: its item's, or its link's while its item isn't known",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [a, b, c, unknown] = [
        yield* h.add(),
        yield* h.add(),
        yield* h.add(),
        yield* h.add(),
      ].map((x) => x.id) as [string, string, string, string];
      yield* h.probe(separate, "fake", "one");
      yield* h.probe(separate, "fake", "two");
      yield* h.probe(separate, "other", "three");
      for (const id of [a, b, c]) yield* h.until(id, (r) => r["offer"] !== undefined);
      // Ended last though listed first.
      for (const id of [b, a]) {
        yield* TestClock.adjust("1 second");
        yield* h.write(id, { want: "cancelled" });
        yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      }
      const where = { ids: [a, b, c, unknown] };
      const groups = (yield* h.call("find", { of: { _tag: "task", where }, groupBy: ["site"] }))[
        "groups"
      ] as ReadonlyArray<Rec>;
      expect(groups.map((g) => [g["key"], g["count"], g["latest"]?.["task"]])).toEqual([
        [{ site: "fake" }, 2, a],
        [{ site: "other" }, 1, undefined],
        [{ site: "fake.test" }, 1, undefined],
      ]);
      expect(groups[0]!["of"]).toEqual({ _tag: "task", where: { ...where, site: ["fake"] } });
      expect(String(groups[0]!["latest"]["ended"])).toMatch(/^\d{4}-\d\d-\d\dT/);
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

// A set's filter runs in the database, where one statement takes at most
// 32,766 parameters: a set naming more tasks than that, as a reach of a
// large view does, still answers.
it.effect("answers a set that names more tasks than a statement takes parameters", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    const ids = [...Array.from({ length: 40_000 }, (_, i) => `t_none${i}`), id];
    const { rows } = yield* h.tasks.select({ ids });
    expect(rows.map((r) => r.t.id)).toEqual([id]);
  }),
);

// Progress is sent again with the next report, so a client that missed
// only progress missed nothing to start over for.
it.effect("goes on with a watch whose client missed only progress", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    const next = yield* h.watch({ of: { _tag: "task", where: { state: ["queued", "active"] } } });
    for (;;) if ((yield* next)["_tag"] === "live") break;
    for (let i = 0; i <= KEEP; i++)
      yield* h.hub.publish({ type: "task", key: `other${i}`, progress: true });
    yield* h.write(id, { want: "paused" });
    expect(yield* next).toMatchObject({ _tag: "record", record: { ref: { id } } });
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
        Array.from({ length: 50 }, (_, i) => ({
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
      const listed = (yield* h.call("find", { of, page: { limit: 50 } }))["records"] as Array<Rec>;
      expect(listed).toHaveLength(50);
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
          return kept.size === 50;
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
      for (const cut of [0, 25, missed.length - 2]) {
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

// The log keeps a record's newest progress alone, so progress never pushes
// a change out of it: a cursor from before more progress than the log
// keeps still resumes, reading each change and the newest progress.
it.effect(
  "resumes a cursor from before more progress than the log keeps, reading each record's newest",
  () =>
    Effect.gen(function* () {
      const hub = yield* makeHub;
      const from = hub.current();
      yield* hub.publish({ type: "task", key: "a" });
      for (let i = 0; i <= KEEP; i++)
        yield* hub.publish({ type: "task", key: "b", progress: true });
      yield* hub.publish({ type: "task", key: "c" });
      // A record's later change brings its progress too.
      yield* hub.publish({ type: "task", key: "d", progress: true });
      yield* hub.publish({ type: "task", key: "d" });
      const events = yield* hub.since(from);
      expect(events).toBeDefined();
      const read = yield* Stream.runCollect(Stream.take(events!, 4));
      expect(
        [...read].map((e) =>
          isBehind(e)
            ? "behind"
            : `${e.change.key}${e.change.progress === true ? " progress" : ""}`,
        ),
      ).toEqual(["a", "b progress", "c", "d"]);
    }).pipe(Effect.scoped),
);

// Bug: a task's end was logged after the slow work that follows its
// commit, so a watch resumed in between read the task as already out of the
// set and its event as one the client never held: no `left` went out, and
// the client kept showing an ended task among the unended ones.
it.effect(
  "tells a resumed watch of a task whose end committed before it resumed and was logged after",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      const of = { _tag: "task", where: { state: ["queued", "active"] } };
      const first = yield* h.watch({ of });
      let cursor = "";
      for (;;) {
        const e = yield* first;
        if (e["_tag"] === "live") {
          cursor = e["cursor"];
          break;
        }
      }
      // The task ends; the watch resumes after the end committed, before it was logged.
      const g = yield* h.holdAt("ended");
      yield* Effect.forkChild(
        f.end({
          _tag: "failed",
          failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
        }),
      );
      yield* Deferred.await(g.entered);
      const resumed = yield* h.watch({ of, cursor });
      yield* Deferred.succeed(g.go, undefined);
      expect(yield* resumed).toMatchObject({ _tag: "left", ref: { _tag: "task", id } });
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

// The queue's pause moves every unended task, each logged once brought in
// line, its lock let go by then: a watch resumed in between reads such a
// task as one its client may hold.
it.effect(
  "tells a resumed watch of a task the queue's pause moved before it resumed and logged after",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* pauseQueue(h, "paused");
      // Its probe runs in the question lane, past the queue's pause, so
      // Resume readies nothing of it.
      const { id } = yield* interactive(h);
      for (;;) {
        const o = yield* Queue.take(h.offered);
        if (o.step.task === id && o.tag === "started") break;
      }
      const of = { _tag: "task", where: { pausedBy: ["queue"] } };
      const cursor = yield* liveCursor(h, of);
      const g = yield* h.holdLog((c) => c.type === "task" && c.key === id);
      yield* Effect.forkChild(pauseQueue(h, "go"));
      yield* Deferred.await(g.entered);
      // Its change is the one logged after the watch resumes, and its
      // lock no longer says it is changing.
      expect(yield* loggedSince(h, cursor)).not.toContain(`task:${id}`);
      expect(h.hub.changingNow().keys).not.toContain(`task:${id}`);
      const resumed = yield* h.watch({ of, cursor });
      yield* Deferred.succeed(g.go, undefined);
      expect(yield* resumed).toMatchObject({ _tag: "left", ref: { _tag: "task", id } });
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

it.effect(
  "an add set by device and offersDownload holds that device's pastes waiting for their Download, until a Download, an answer or its removal leaves none to cover",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const mine = { device: [h.device], offersDownload: true };
      // Still being looked up, a paste waits for its Download.
      const downloaded = yield* paste(h.call, "https://fake.test/one");
      expect(yield* addKeysOf(h, mine)).toEqual([downloaded.key]);
      yield* send(h, (yield* addAction(h, downloaded.key, "accept"))!);
      const answered = yield* paste(h.call, "https://fake.test/two");
      expect(yield* addKeysOf(h, mine)).toEqual([answered.key]);
      yield* probeEach(h, [answered.id]);
      const asked = yield* h.until(answered.id, asking);
      yield* send(h, actionOf(asked, "accept"));
      expect(yield* addKeysOf(h, mine)).toEqual([]);
      // Cleared from the paste, its look-up takes its add along.
      const removed = yield* paste(h.call, "https://fake.test/five");
      const row = yield* h.until(removed.id, () => true);
      yield* send(
        h,
        (row["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "remove")!,
      );
      expect(yield* addKeysOf(h, mine)).toEqual([]);
      const waiting = yield* paste(h.call, "https://fake.test/three");
      const phone = yield* paste(h.callFromPhone, "https://fake.test/four");
      const plain = yield* interactive(h);
      expect(yield* addKeysOf(h, mine)).toEqual([waiting.key]);
      expect(yield* addAction(h, waiting.key, "accept")).toBeDefined();
      expect(yield* addAction(h, downloaded.key, "accept")).toBeUndefined();
      expect(yield* addAction(h, answered.key, "accept")).toBeUndefined();
      expect(yield* addKeysOf(h, { device: [h.device], offersDownload: false })).toEqual([
        downloaded.key,
        answered.key,
        plain.key,
      ]);
      expect(yield* addKeysOf(h, { device: ["d_phone"], offersDownload: true })).toEqual([
        phone.key,
      ]);
    }),
);

it.effect(
  "a watch of a device's pastes waiting for Download tells it a paste left once its Download or its row's answer covers it, resumed or not",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const of = { _tag: "add", where: { device: [h.device], offersDownload: true } };
      const first = yield* paste(h.call, "https://fake.test/one");
      const live = yield* h.watch({ of });
      const keys: Array<string> = [];
      for (let e = yield* live; e["_tag"] !== "live"; e = yield* live)
        if (e["_tag"] === "record") keys.push(e["record"]["ref"]["key"]);
      expect(keys).toEqual([first.key]);
      yield* send(h, (yield* addAction(h, first.key, "accept"))!);
      let e = yield* live;
      while (e["_tag"] !== "left") e = yield* live;
      expect(e["ref"]).toEqual({ _tag: "add", key: first.key });
      // Of two links, so a row's answer lands in its task's own layer.
      const second = yield* paste(h.call, "https://fake.test/two", "https://fake.test/three");
      yield* probeEach(h, second.ids);
      const other = yield* h.until(second.ids[1]!, asking);
      yield* send(h, actionOf(other, "accept"));
      // Its row's own answer: the task's change, committed before the watch
      // resumed and logged after, is its add's too.
      const asked = yield* h.until(second.id, asking);
      const cursor = yield* liveCursor(h, of);
      const g = yield* h.holdLog((c) => c.type === "task" && c.key === second.id);
      yield* Effect.forkChild(send(h, actionOf(asked, "accept")));
      yield* Deferred.await(g.entered);
      expect(yield* loggedSince(h, cursor)).not.toContain(`add:${second.key}`);
      const resumed = yield* h.watch({ of, cursor });
      yield* Deferred.succeed(g.go, undefined);
      expect(yield* resumed).toMatchObject({ _tag: "left", ref: { _tag: "add", key: second.key } });
    }),
);

// Bug: Download pressed while a link was still being looked up called the
// person back ("A download needs you") as its look-up ended, though the
// Download answered its question as it opened.
it.effect(
  "a link's question that its paste's Download answers as it opens never needs a person, at any change of its task a watch is told of",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pasted = yield* paste(h.call, "https://fake.test/one");
      yield* send(h, (yield* addAction(h, pasted.key, "accept"))!);
      const fetching = yield* Deferred.make<void>();
      yield* Effect.forkChild(
        Effect.andThen(Queue.take(h.fetches), Deferred.succeed(fetching, undefined)),
      );
      // Each change of the task from its look-up's end to its download's
      // start, read as it is committed, before a watch is told of it.
      const needing: Array<[string | undefined, boolean]> = [];
      let g = yield* h.holdLog((c) => c.type === "task" && c.key === pasted.id);
      yield* Effect.forkChild(probeEach(h, [pasted.id]));
      while (
        yield* Effect.raceFirst(
          Effect.as(Deferred.await(g.entered), true),
          Effect.as(Deferred.await(fetching), false),
        )
      ) {
        const r = yield* h.record(pasted.id);
        needing.push([r["state"]["wait"]?.["_tag"], r["needsPerson"]]);
        const held = g;
        g = yield* h.holdLog((c) => c.type === "task" && c.key === pasted.id);
        yield* Deferred.succeed(held.go, undefined);
      }
      yield* Deferred.succeed(g.go, undefined);
      // Its question was open at one of them, waiting for the Accept.
      expect(needing).toContainEqual(["question", false]);
      expect(needing.map(([, n]) => n)).not.toContain(true);
    }),
);

it.effect(
  "an add offers Clear while a task of it waits looked up, one edit of the add at the revision it read that removes each such task, the downloads it started kept, and the add with its last task; an add that isn't a look-up offers none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const read = (ref: Rec) => Effect.map(h.call("get", { ref }), (r) => r["_tag"]);
      const pasted = yield* paste(h.call, "https://fake.test/one", "https://fake.test/two");
      const [started, waiting] = pasted.ids as [string, string];
      yield* probeEach(h, [started]);
      // One row's Download starts it; the other is still being looked up.
      yield* send(h, actionOf(yield* h.until(started, asking), "accept"));
      const clear = yield* addAction(h, pasted.key, "clear");
      const seen = (yield* h.call("get", { ref: { _tag: "add", key: pasted.key } }))["revision"];
      expect([clear?.["call"], clear?.["deletes"]]).toEqual([
        {
          _tag: "edit",
          batch: [
            { ref: { _tag: "add", key: pasted.key }, revision: seen, patch: { clear: true } },
          ],
        },
        true,
      ]);
      yield* send(h, clear!);
      expect(yield* read({ _tag: "task", id: waiting })).toBe("absent");
      expect(yield* read({ _tag: "task", id: started })).not.toBe("absent");
      expect(yield* addAction(h, pasted.key, "clear")).toBeUndefined();
      // The paste's Download, pressed before any link was probed, covers
      // every link: none is left to clear.
      const covered = yield* paste(h.call, "https://fake.test/four", "https://fake.test/five");
      yield* send(h, (yield* addAction(h, covered.key, "accept"))!);
      expect(yield* addAction(h, covered.key, "clear")).toBeUndefined();
      // With nothing started, the add goes with its last task.
      const only = yield* paste(h.call, "https://fake.test/three");
      yield* send(h, (yield* addAction(h, only.key, "clear"))!);
      expect(yield* read({ _tag: "add", key: only.key })).toBe("absent");
      // An add that isn't a look-up waits in Needs you: nothing to clear.
      const plain = yield* interactive(h);
      expect(yield* addAction(h, plain.key, "clear")).toBeUndefined();
    }),
);

it.effect(
  "a pasted link unticked, as a watch of its task hears, is left out of its paste's Download, which removes it as Clear does, a Download read before the tick included; Tick takes it back, a paste whose every link is unticked still waits with Clear and no Download, and only a link still looked up takes a tick or a saved answer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const read = (id: string) =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) => r["_tag"]);
      const pasted = yield* paste(
        h.call,
        "https://fake.test/one",
        "https://fake.test/two",
        "https://fake.test/three",
      );
      const [kept, left, back] = pasted.ids as [string, string, string];
      const before = (yield* addAction(h, pasted.key, "accept"))!;
      const cursor = yield* liveCursor(h, { _tag: "task", where: { add: [pasted.key] } });
      const tickOf = (id: string, code: string) =>
        Effect.map(h.record(id), (r) =>
          (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code),
        );
      for (const id of [left, back]) {
        expect(yield* tickOf(id, "tick")).toBeUndefined();
        yield* send(h, (yield* tickOf(id, "untick"))!);
      }
      yield* send(h, (yield* tickOf(back, "tick"))!);
      expect(yield* loggedSince(h, cursor)).toEqual(
        expect.arrayContaining([`task:${left}`, `task:${back}`]),
      );
      const records = yield* Effect.forEach([kept, left, back], h.record);
      expect(
        records.map((r) => [r["unticked"], codesOf(r).filter((c) => c.endsWith("tick"))]),
      ).toEqual([
        [undefined, ["untick"]],
        [true, ["tick"]],
        [undefined, ["untick"]],
      ]);
      expect((yield* addAction(h, pasted.key, "accept"))!["size"]).toEqual({
        ...before["size"],
        count: before["size"]["count"] - 1,
      });
      expect((yield* send(h, before))["results"][0]["outcome"]).toBe("changed");
      expect(yield* Effect.forEach([kept, left, back], read)).toEqual(["task", "absent", "task"]);
      // Covered by the Download, a link is no paste's to tick or save.
      expect((yield* h.write(kept, { ticked: false })).skipped).toEqual([
        { code: "not_settable", ids: [kept] },
      ]);
      expect((yield* h.write(kept, { savedAnswer: { pick: {} } })).skipped).toEqual([
        { code: "not_settable", ids: [kept] },
      ]);
      // Every link unticked, the paste still waits, to be ticked or cleared.
      const lone = yield* paste(h.call, "https://fake.test/six");
      yield* send(h, (yield* tickOf(lone.id, "untick"))!);
      expect(yield* addKeysOf(h, { device: [h.device], offersDownload: true })).toEqual([lone.key]);
      expect(yield* addAction(h, lone.key, "accept")).toBeUndefined();
      expect(yield* addAction(h, lone.key, "clear")).toBeDefined();
      // Nor is a link an add that isn't a look-up asks about.
      const plain = yield* interactive(h);
      expect((yield* h.write(plain.id, { ticked: false })).skipped).toEqual([
        { code: "not_settable", ids: [plain.id] },
      ]);
    }),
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

// Bug: a paste's task waiting for its Download read the defaults version
// its add read, so a folder changed from the paste bar's own dialog was
// shown and kept as the old one, and its Download delivered there.
it.effect(
  "a paste's task waiting for its Download follows a change to your defaults or its profile, reading no older version, and once its Download starts it a later change no longer reaches it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const p = yield* paste(h.call, "https://fake.test/one");
      const read = Effect.map(h.record(p.id), (r) => ({
        folder: r["resolved"]["folder"]["value"],
        older: r["versions"]?.["older"]?.length ?? 0,
      }));
      expect((yield* read).folder).not.toBe("music");
      const from = h.hub.current();
      // Written as a window writes it, atomically, through the front.
      yield* h.call("edit", {
        atomic: true,
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { folder: "music" } } }],
      });
      expect(yield* read).toEqual({ folder: "music", older: 0 });
      // Its row is sent again, so a window shows the folder it will use.
      expect(yield* h.changesSince(from)).toContain(`task:${p.id}`);
      // Its profile's new version alike, over your defaults.
      yield* h.settingsWrite([
        { ref: { _tag: "profile", key: "plain" }, patch: { choices: { folder: "pictures" } } },
      ]);
      expect(yield* read).toEqual({ folder: "pictures", older: 0 });
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key: p.key }, patch: { accept: {} } }],
      });
      yield* h.settingsWrite([
        { ref: { _tag: "profile", key: "plain" }, patch: { choices: { folder: "videos" } } },
      ]);
      expect(yield* read).toEqual({ folder: "pictures", older: 1 });
    }),
);

// A list's own choices alike: a pasted playlist's page is judged again
// under the new version, so the entries its row shows ticked are the ones
// its Download takes.
it.effect(
  "a pasted playlist waiting for its Download judges its listed entries again when your defaults' entry filter changes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 3 } }],
      });
      const p = yield* paste(h.call, "https://fake.test/PL");
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header);
      yield* c.walk!.entries(
        ["One", "Two", "Three"].map((title, i) => ({
          leadsTo: { site: "fake", id: `v${i + 1}` },
          isList: false,
          position: i + 1,
          link: `https://fake.test/v${i + 1}`,
          title,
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
      const open = (r: Rec) =>
        r["state"]["question"] !== undefined && r["state"]["question"]["pending"] === undefined;
      const q = (yield* h.until(p.id, open))["state"]["question"];
      const of = q["prompts"].find((x: Rec) => x["_tag"] === "entries")["listed"]["of"];
      const outs = Effect.map(h.call("find", { of }), (f) =>
        (f["records"] as ReadonlyArray<Rec>).map((r) => [r["title"], r["out"] !== undefined]),
      );
      expect(yield* outs).toEqual([
        ["One", false],
        ["Two", false],
        ["Three", false],
      ]);
      yield* h.defaults({ "filter.title": { excludes: ["Two"] } });
      expect(yield* outs).toEqual([
        ["One", false],
        ["Two", true],
        ["Three", false],
      ]);
    }),
);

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

// The replace reads as done once the new paste is stored, though removing
// the old one, under its tasks' locks, comes after: a window that saw both
// would take the old one's chooser for a paste of several and save its
// picks, setting that paste aside as changed.
it.effect(
  "a new paste is the device's only one from the moment it is added: while the old one's removal still waits for its lock, the device's pastes hold only the new one, and the old one is told of before its removal, so a watch drops it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const first = yield* paste(h.call, "https://fake.test/one");
      // The replace waits under the old paste's lock until `go`.
      const gate = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      h.lockScope.only = true;
      h.heldLocks.set(first.id, gate);
      const changes = (yield* h.hub.since(h.hub.current()))!;
      const adding = yield* Effect.forkChild(
        Effect.provideService(paste(h.call, "https://fake.test/two"), LocksHere, true),
      );
      yield* Deferred.await(gate.entered);
      const [second] = yield* addKeysOf(h, { device: [h.device] }).pipe(
        Effect.map((keys) => keys.filter((k) => k !== first.key)),
      );
      expect(yield* pastesOf(h)).toEqual([second]);
      // Told before its removal, which waits for the lock: only the new add's batch tells it.
      yield* changes.pipe(
        Stream.filter(
          (e) => "change" in e && e.change.type === "add" && e.change.key === first.key,
        ),
        Stream.runHead,
      );
      yield* Deferred.succeed(gate.go, undefined);
      yield* Fiber.join(adding);
      expect(yield* presence(h, [first.id])).toEqual(["absent"]);
      expect(yield* pastesOf(h)).toEqual([second]);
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

// Bug: a paste's tasks, added in one stamp, were listed, and took their
// turns, by their random ids or by which look-up ended first, not in the
// order their links were pasted.
it.effect("lists a paste's tasks in the order their links were pasted", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const urls = ["a", "b", "c", "d", "e", "f"].map((x) => `https://fake.test/${x}`);
    const pasted = yield* paste(h.call, ...urls);
    const page = yield* h.call("find", { of: { _tag: "task", where: { add: [pasted.key] } } });
    expect((page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"])).toEqual(pasted.ids);
  }),
);

// Bug: a task still looked up could be cancelled, and cancelled it stayed
// quiet, so it left every section and, alone in its add, every view.
it.effect(
  "a task still looked up offers Remove, not Cancel, and a write that would cancel it is skipped, until its Download offers Cancel",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* paste(h.call, "https://fake.test/one");
      const codes = codesOf(yield* h.record(id));
      expect([codes.includes("cancel"), codes.includes("remove")]).toEqual([false, true]);
      const r = yield* h.write(id, { want: "cancelled" });
      expect(r.skipped).toEqual([{ code: "not_settable", ids: [id] }]);
      expect((yield* h.record(id))["want"]).toBe("go");
      yield* send(h, (yield* addAction(h, key, "accept"))!);
      expect(codesOf(yield* h.record(id))).toContain("cancel");
    }),
);

it.effect("refuses a find or a watch of adds by a filter this core doesn't serve yet", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const of = { _tag: "add", where: { client: ["cli"] } };
    const refused = { _tag: "not_built", problems: [{ path: ["of", "where", "client"] }] };
    expect(yield* Effect.flip(h.call("find", { of }))).toMatchObject(refused);
    expect(yield* Effect.flip(yield* h.watch({ of }))).toMatchObject(refused);
  }),
);

// Bug: each watch kept its own queue of every event it hadn't read, so a
// client that stopped reading grew the daemon's memory without limit.  A
// watch now reads the log from its place, and once the log drops events it
// hadn't read, it starts over as a too-old cursor does.
it.effect("starts a watch over once its client fell behind the log", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    const next = yield* h.watch({ of: { _tag: "task", where: { state: ["queued", "active"] } } });
    const until = (tag: string) =>
      Effect.gen(function* () {
        const seen: Array<string> = [];
        for (;;) {
          const e = yield* next;
          seen.push(e["_tag"] === "record" ? `record:${e["record"]["ref"]["id"]}` : e["_tag"]);
          if (e["_tag"] === tag) return seen;
        }
      });
    yield* until("live");
    // The client reads nothing while more is logged than the log keeps.
    for (let i = 0; i <= KEEP; i++) yield* h.hub.publish({ type: "task", key: "other" });
    expect(yield* until("live")).toEqual(["reset", `record:${id}`, "actions", "live"]);
    // Then it goes on.
    yield* h.write(id, { want: "paused" });
    expect(yield* until("record")).toEqual([`record:${id}`]);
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
      // A cursor from a core before cursors carried a time: from the
      // start of time.
      expect((yield* resumed("elsewhere:3")).seen).toEqual([
        "reset",
        failed,
        old,
        live,
        endsLater,
        "actions",
        "live",
      ]);
    }),
);

// A set that names tasks or adds asks for exactly those, so its
// watch starts with them all; any other set, a Done section's included,
// starts without Done's history, which `find` pages, and a task its client
// holds still hears it leave.
it.effect(
  "a watch of named tasks or of one add's tasks starts with them all, ended or not, a watch of Done starts with none of its history, and a task its client holds, sent or paged, hears it leave",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const cancel = (id: string) =>
        Effect.gen(function* () {
          yield* h.write(id, { want: "cancelled" });
          yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
        });
      const done = (yield* h.add()).id;
      const other = yield* h.add();
      yield* cancel(done);
      yield* cancel(other.id);
      for (const [where, ids] of [
        [{ ids: [done] }, [done]],
        [{ add: [other.key] }, [other.id]],
        [{ section: ["done"] }, []],
      ] as const) {
        const next = yield* h.watch({ of: { _tag: "task", where } });
        expect((yield* readWatch(next)).seen, JSON.stringify(where)).toEqual([
          "reset",
          ...ids,
          "actions",
          "live",
        ]);
      }
      // Done's history, which its client pages with `find`, hears a task
      // leave though the watch never sent it.
      const history = yield* h.watch({ of: { _tag: "task", where: { section: ["done"] } } });
      yield* readWatch(history);
      yield* h.write(done, { remove: true });
      let gone = yield* history;
      while (gone["_tag"] === "live" || gone["_tag"] === "actions") gone = yield* history;
      expect(gone).toMatchObject({ _tag: "left", ref: { _tag: "task", id: done } });
      // Held from before its cursor, though a start of this set leaves it
      // out: resumed within the log, the watch still counts it held.
      const held = (yield* h.add()).id;
      const all = yield* h.watch({ of: { _tag: "task", where: {} } });
      yield* readWatch(all);
      yield* cancel(held);
      let cursor: string | undefined;
      while (cursor === undefined) {
        const e = yield* all;
        if (e["_tag"] === "record" && e["record"]["state"]["_tag"] === "cancelled")
          cursor = e["cursor"] as string;
      }
      const back = yield* h.watch({ of: { _tag: "task", where: {} }, cursor });
      yield* h.write(held, { remove: true });
      let e = yield* back;
      while (e["_tag"] === "live") e = yield* back;
      expect(e).toMatchObject({ _tag: "left", ref: { _tag: "task", id: held } });
    }),
);

// A cursor's time bounds every task end logged after its event, so
// while a change is marked, and may commit with an earlier end, the time
// stays at the mark's start.
it.effect("a cursor's time is no later than when a change still marked began", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const markedAt = yield* now;
    const entered = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    yield* Effect.forkChild(
      h.hub.changing(
        { type: "task", key: "marked" },
        Effect.andThen(Deferred.succeed(entered, undefined), Deferred.await(release)),
      ),
    );
    yield* Deferred.await(entered);
    yield* TestClock.adjust("1 second");
    yield* h.hub.publish({ type: "task", key: "other" });
    const cursor = yield* liveCursor(h, { _tag: "task", where: {} });
    expect(Number(cursor.split(":")[2])).toBe(markedAt);
    yield* Deferred.succeed(release, undefined);
  }),
);

// Bug: reading a task's record recorded whether it read an older version,
// so a read between a Settings write and the recheck swallowed the flip.
it.effect(
  "tells a watcher a queued or active task reads an older version, whoever read it meanwhile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const active = (yield* h.add()).id;
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      const queued = (yield* h.add()).id;
      // Delivery reads the names, so they still change on both.
      yield* h.settings.write(
        [{ ref: { _tag: "defaults" }, patch: { choices: { "names.item": "{title}" } } }],
        { dryRun: false, who: h.session, at: 5_000_000 },
      );
      for (const [id, state] of [
        [active, "active"],
        [queued, "queued"],
      ] as const) {
        const r = yield* h.record(id);
        expect(r["state"]["_tag"]).toBe(state);
        expect(r["versions"]["older"]).toHaveLength(1);
      }
      const from = h.hub.current();
      yield* h.tasks.recheckVersions;
      expect(yield* h.changesSince(from)).toEqual(
        expect.arrayContaining([`task:${active}`, `task:${queued}`]),
      );
    }),
);

it.effect("says per choice whether it changes now, at Retry, or is fixed and why", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    const editable = (r: Rec, k: string) => r["resolved"][k]?.["editable"];
    const queued = yield* h.record(id);
    expect(editable(queued, "kind")).toMatchObject({ code: "changes_now" });
    expect(editable(queued, "quality.height")).toMatchObject({ code: "changes_now" });
    // A choice this core doesn't act on has no value and no editability.
    expect(queued["resolved"]["extras.transcript"]).toMatchObject({
      reason: { code: "not_built" },
    });
    expect(editable(queued, "extras.transcript")).toBeUndefined();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* h.fetched(f);
    h.fail.next = true;
    const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    // A failed task's carried files fix the fetch's choices and the folder;
    // the rest applies at Retry.
    expect(editable(failed, "quality.height")).toMatchObject({
      code: "fixed",
      params: { why: "downloaded_part" },
    });
    expect(editable(failed, "folder")).toMatchObject({
      code: "fixed",
      params: { why: "downloaded_part" },
    });
    expect(editable(failed, "kind")).toMatchObject({ code: "at_retry" });
  }),
);

// planner.ts, `firstReaders`: `begin` reads the kind and the folder, the
// fetch the quality, the pass the embedding, delivery the names.
it.effect("mid-fetch, fixes the kind, folder and quality, and still edits tags and names", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    const fetching = yield* h.record(id);
    const editable = (k: string) => fetching["resolved"][k]?.["editable"];
    for (const k of ["kind", "folder", "quality.height"])
      expect(editable(k), k).toMatchObject({ code: "fixed", params: { why: "started" } });
    for (const k of ["embed.tags", "names.item"])
      expect(editable(k), k).toMatchObject({ code: "changes_now" });
    const r = yield* h.write(id, { choices: { "names.item": "{title}", "embed.tags": false } });
    expect(r.skipped).toEqual([]);
    const edited = yield* h.record(id);
    expect(edited["resolved"]["names.item"]).toMatchObject({ value: "{title}", source: "set" });
    expect(edited["resolved"]["embed.tags"]).toMatchObject({ value: false, source: "set" });
  }),
);

it.effect("starts a task holding files over, in the folder its choices give now", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "A") } });
    yield* h.probe(separate);
    yield* h.fetched(yield* Queue.take(h.fetches));
    h.fail.next = true;
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { choices: { folder: path.join(h.dir, "B") } });
    expect((yield* h.write(id, { startOver: true })).changed).toEqual([id]);
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    expect(path.dirname(f.work)).toBe(path.join(h.dir, "B"));
    expect(fs.existsSync(path.join(h.dir, "A", `.arroxy-${id}`))).toBe(false);
  }),
);

it.effect("offers again a step begin held, once an edit changes what it holds on", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const first = yield* h.add();
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    const second = yield* h.add();
    yield* h.probe(separate);
    for (;;) {
      const o = yield* Queue.take(h.offered);
      if (o.step.task === second.id && o.step.kind === "fetch") {
        expect(o).toMatchObject({ tag: "hold", code: "same_parts" });
        break;
      }
    }
    expect(first.id).not.toBe(second.id);
    yield* h.write(second.id, { choices: { kind: "audio" } });
    const f = yield* Queue.take(h.fetches);
    expect(f.step.task).toBe(second.id);
    expect(formatsOf(f.picks)).toEqual(["a"]);
  }),
);

// A pass waiting for the processor's slot says how many conversions are in
// front of it: those running now and those that began waiting before it.
it.effect(
  "a pass waiting for a free processor slot says how many conversions run or wait ahead of it, and nothing when none does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const hold = (since: number) => ({
        code: "slot" as const,
        params: { resource: "cpu" as const },
        since,
        keys: ["slot:cpu"],
        startNow: true,
        tryNow: false,
      });
      const waitOf = (id: string) =>
        Effect.map(h.record(id), (r) => r["state"]["wait"] as Rec | undefined);
      const held = (id: string) =>
        h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "slot");
      h.converting.cpu = 1;
      const first = yield* h.add();
      yield* h.probe(separate);
      // Held later than the second's: the queue's order counts, not the time of a hold.
      h.passHolds.next = hold(9);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* held(first.id);
      const second = yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/two" }] });
      yield* h.probe(separate, "fake", "two");
      h.passHolds.next = hold(2);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* held(second.id);
      // One runs, and the first waits ahead of the second.
      expect((yield* waitOf(first.id))?.["ahead"]).toBe(1);
      expect((yield* waitOf(second.id))?.["ahead"]).toBe(2);
      h.converting.cpu = 0;
      expect((yield* waitOf(first.id))?.["ahead"]).toBeUndefined();
      expect((yield* waitOf(second.id))?.["ahead"]).toBe(1);
    }),
);

// A same_parts hold names the task it waits on; what moves that task is
// that task's own verbs, offered on the hold.
it.effect(
  "a task held behind another making the same result offers what moves that task, and hears of its changes only when those change",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const first = yield* h.add();
      yield* h.probe(separate);
      // Its files fetched, its pass waits for a CPU slot: it keeps making.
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
      const second = yield* h.add();
      yield* h.probe(separate);
      // The hold offers exactly the first task's own actions that move it.
      const heldBy = (...codes: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const own = (yield* h.record(first.id))["actions"] as ReadonlyArray<Rec>;
          const moves = codes.map((code) => own.find((a) => a["code"] === code));
          expect(
            moves.every((a) => a !== undefined),
            codes.join(),
          ).toBe(true);
          const r = yield* h.until(
            second.id,
            (x) => x["state"]["wait"]?.["hold"]?.["code"] === "same_parts",
          );
          expect(r["state"]["wait"]["hold"]["actions"]).toEqual(moves);
        });
      yield* heldBy("start_now");
      // A change of the other that leaves its moves and its mover as they
      // were is no change of the waiting task.
      const still = h.hub.current();
      // Its pass, offered again as a CPU slot frees, is held again, twice:
      // the Dispatcher makes the second offer only once the first hold's
      // change has been told, so the log below holds all the first one sent.
      for (const since of [2, 3]) {
        h.passHolds.next = {
          code: "slot",
          params: { resource: "cpu" },
          since,
          keys: ["slot:cpu"],
          startNow: true,
          tryNow: false,
        };
        yield* h.wake("slot:cpu");
        yield* h.until(first.id, (r) => r["state"]["wait"]?.["hold"]?.["since"] === rfc3339(since));
      }
      const changes = yield* h.changesSince(still);
      expect(changes).toContain(`task:${first.id}`);
      expect(changes).not.toContain(`task:${second.id}`);
      // A watcher of the waiting task hears of it when the other one changes.
      const from = h.hub.current();
      yield* h.write(first.id, { want: "paused" });
      expect(yield* h.changesSince(from)).toContain(`task:${second.id}`);
      yield* heldBy("resume", "start_now");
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
      const second = yield* h.add();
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
      expect((yield* h.record(second.id))["state"]["wait"]["hold"]["movedBy"]).toBe("person");
    }),
);

// ARCHITECTURE.md, Waits: what needs a person is what asks them to act,
// which every client shows as Needs you; a pause they set asks nothing, nor
// does a hold on another task, which leaves the count to that task.  The
// core sums Needs you once, its own notices included.
it.effect(
  "the queue counts the tasks that need a person: a failure, a question and a hold of its own only a person lifts, never a pause, a hold on another task or a cancelled task; its Needs you, which its message says, adds the core's own notices that need a person",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      expect((yield* h.call("get", { ref: { _tag: "queue" } }))["message"]).toBe("Downloading");
      // A notice of the core's own that only a person can get past, alone;
      // hand-written, as Host's tools make it (tools.ts, `toolNotice`).
      h.toolNotices.push({
        id: "no_tool_for_platform:gallery-dl",
        code: "no_tool_for_platform",
        params: { tool: "gallery-dl" },
        tool: "gallery-dl",
        at: 0,
        needsPerson: true,
      });
      const alone = yield* h.call("get", { ref: { _tag: "queue" } });
      expect([alone["needsPerson"]["count"], alone["needsYou"], alone["message"]]).toEqual([
        0,
        1,
        "Downloading; 1 needs you",
      ]);
      const failed = yield* h.add();
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      h.fail.next = true;
      yield* h.until(failed.id, (r) => r["state"]["_tag"] === "failed");
      // A task paused by the user, and one held behind it.
      const paused = yield* h.add();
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
      yield* h.until(paused.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "slot");
      const behind = yield* h.add();
      yield* h.probe(separate);
      yield* h.write(paused.id, { want: "paused" });
      yield* h.until(
        behind.id,
        (r) =>
          r["state"]["wait"]?.["hold"]?.["code"] === "same_parts" &&
          r["state"]["wait"]["hold"]["movedBy"] === "person",
      );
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
      const asking = yield* interactive(h);
      yield* h.probe(separate);
      yield* h.until(asking.id, (r) => r["state"]["wait"]?.["_tag"] === "question");

      const needing = [failed.id, signIn.id, asking.id];
      for (const t of [failed, paused, behind, signIn, asking])
        expect((yield* h.record(t.id))["needsPerson"]).toBe(needing.includes(t.id));
      // The count's ref lists them, as `task list --needs-person` does.
      const listed = (of: Rec) =>
        Effect.map(h.call("find", { of }), (set) =>
          (set["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]).sort(),
        );
      // The core's own notices: one only a person can get past, one not.
      h.toolNotices.push({
        id: "tool_unreachable:ffmpeg",
        code: "tool_unreachable",
        params: { tool: "ffmpeg" },
        tool: "ffmpeg",
        at: 0,
      });
      const queue = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(queue["needsPerson"]["count"]).toBe(3);
      expect(yield* listed(queue["needsPerson"]["of"])).toEqual([...needing].sort());
      expect(queue["needsYou"]).toBe(4);
      expect(queue["message"]).toBe("Downloading; 4 need you");
      // Paused, the task held for a sign-in waits on its pause, and leaves the count.
      yield* h.write(signIn.id, { want: "paused" });
      const after = yield* h.call("get", { ref: { _tag: "queue" } });
      expect(after["needsPerson"]["count"]).toBe(2);
      expect(after["needsYou"]).toBe(3);
      expect(yield* listed(after["needsPerson"]["of"])).toEqual([failed.id, asking.id].sort());
      // An ended task that didn't fail needs no one.
      const cancelled = yield* h.add();
      yield* h.write(cancelled.id, { want: "cancelled" });
      yield* h.until(cancelled.id, (r) => r["state"]["_tag"] === "cancelled");
      expect((yield* h.record(cancelled.id))["needsPerson"]).toBe(false);
      expect((yield* h.call("get", { ref: { _tag: "queue" } }))["needsPerson"]["count"]).toBe(2);
    }),
);

// A wait for a sign-in Arroxy only guessed at is passed by Try now, which is
// trying without one, so its card offers both: the sign-in and Try now.
it.effect(
  "a sign-in wait Try now passes still lists the sign-in as its fix, beside the task's Try now",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.probeHolds.next = {
        code: "sign_in",
        params: { site: "fake.test", why: "unknown", tried: [] },
        since: 0,
        keys: ["signin:fake.test"],
        startNow: false,
        tryNow: true,
      };
      const t = yield* h.add();
      yield* h.until(t.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "sign_in");
      const r = yield* h.record(t.id);
      expect(r["state"]["wait"]["hold"]["passes"]).toMatchObject({ tryNow: true });
      expect(r["state"]["wait"]["hold"]["actions"].map((a: Rec) => a["code"])).toEqual(["sign_in"]);
      expect(r["actions"].map((a: Rec) => a["code"])).toContain("try_now");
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

// Down a chain: a task held behind one that is itself held behind a
// third takes the third's mover through the middle one, and hears of it.
// Library holds each task behind the first making its result, so the
// chain is built of hand-written `same_parts` holds on the fetches of
// tasks on other sites, keyed to nothing that lifts them.
it.effect("a task at the end of a chain of holds waits on a person while its head is paused", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const head = yield* h.add();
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
    yield* h.until(head.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "slot");
    const behind = (task: string, site: string) =>
      Effect.gen(function* () {
        const t = yield* h.add();
        h.fetchHolds.next = {
          code: "same_parts",
          params: { task },
          since: 1,
          keys: [`chain:${site}`],
          startNow: false,
          tryNow: false,
        };
        yield* h.probe(separate, site);
        yield* h.until(t.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "same_parts");
        return t;
      });
    const middle = yield* behind(head.id, "middle");
    const end = yield* behind(middle.id, "end");
    const moverOf = (id: string) =>
      Effect.map(h.record(id), (r) => r["state"]["wait"]["hold"]["movedBy"]);
    expect(yield* moverOf(end.id)).toBe("arroxy");
    const from = h.hub.current();
    yield* h.write(head.id, { want: "paused" });
    expect(yield* h.changesSince(from)).toContain(`task:${end.id}`);
    expect(yield* moverOf(middle.id)).toBe("person");
    expect(yield* moverOf(end.id)).toBe("person");
    yield* h.write(head.id, { want: "go" });
    expect(yield* moverOf(end.id)).toBe("arroxy");
  }),
);

// The contract's `WaitAnswer`: groups keyed by state and, where a task has
// one, its failure's or its hold's code, else its wait's kind, each
// listing its tasks.
it.effect("wait groups its tasks by state and by their failure's or hold's code, or wait", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const failed = yield* h.add();
    yield* h.probe(separate);
    yield* h.fetched(yield* Queue.take(h.fetches));
    h.fail.next = true;
    yield* h.until(failed.id, (r) => r["state"]["_tag"] === "failed");
    h.probeHolds.next = {
      code: "sign_in",
      params: { site: "fake.test", why: "unknown", tried: [] },
      since: 0,
      keys: ["signin:fake.test"],
      startNow: false,
      tryNow: false,
    };
    const held = yield* h.add();
    yield* h.until(held.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "sign_in");
    const paused = yield* h.add();
    yield* h.write(paused.id, { want: "paused" });
    const waited = yield* h.call("wait", {
      ref: { _tag: "task", where: { ids: [failed.id, held.id, paused.id] } },
    });
    expect(waited["settled"]).toBe(true);
    expect(waited["groups"]).toHaveLength(3);
    expect(waited["groups"]).toEqual(
      expect.arrayContaining([
        {
          key: { state: "failed", failure: "pass_failed" },
          count: 1,
          of: { _tag: "task", where: { ids: [failed.id] } },
        },
        {
          key: { state: "queued", hold: "sign_in" },
          count: 1,
          of: { _tag: "task", where: { ids: [held.id] } },
        },
        {
          key: { state: "queued", wait: "paused" },
          count: 1,
          of: { _tag: "task", where: { ids: [paused.id] } },
        },
      ]),
    );
  }),
);

// ARCHITECTURE.md, Failures: a hold only a person lifts carries the
// action that lifts it.  A full folder's is Pick a folder: an edit of the
// folder while nothing was downloaded, Start over in the new folder once
// a downloaded part fixes it.  A client fills the folder in where the
// action's slot says and sends its call.
const pickFolderIn = (h: Effect.Success<typeof setup>, held: Rec, folder: string) =>
  Effect.gen(function* () {
    const pick = structuredClone(held["state"]["wait"]["hold"]["actions"][0]) as Rec;
    const at = pick["slots"][0]["at"] as ReadonlyArray<string | number>;
    let into: { [k: string]: any } = pick["call"];
    for (const k of at.slice(0, -1)) into = into[k];
    into[at.at(-1)!] = folder;
    const sent = yield* send(h, pick);
    expect(sent["results"][0]["skipped"]).toEqual([]);
  });
const pickOf = (held: Rec) =>
  (held["state"]["wait"]["hold"]["actions"] as ReadonlyArray<Rec>).map((a) => [
    a["code"],
    a["call"]["batch"][0]["patch"],
  ]);

// An offline folder's too, for a drive gone for good.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["folder_full", "folder_offline"] as const)(
  "a task held on %s before its first byte moves to the folder picked",
  (code) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [A, B] = [path.join(h.dir, "A"), path.join(h.dir, "B")];
      fs.mkdirSync(A);
      fs.mkdirSync(B);
      // Sites finds the folder full or offline as the fetch starts, before
      // any byte.
      h.fetchHolds.next = code === "folder_full" ? fullHold(A) : folderOffline(A, 1);
      const { id } = yield* h.add({ choices: { folder: A } });
      yield* h.probe(separate);
      const held = yield* h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === code);
      expect(pickOf(held)).toEqual([["pick_folder", { choices: { folder: A } }]]);
      yield* pickFolderIn(h, held, B);
      const f = yield* Queue.take(h.fetches);
      expect(path.dirname(f.work)).toBe(B);
    }),
);

// The drive that is offline holds the user's own tool, not the
// download's folder, so another folder can't help.
it.effect(
  "a task held on the offline folder of the user's own tool offers Use Arroxy's own, never another folder",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const drive = path.join(h.dir, "usb", "bin");
      h.fetchHolds.next = folderOffline(drive, 1, "yt-dlp");
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const held = yield* h.until(
        id,
        (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline",
      );
      expect(pickOf(held)).toEqual([["reset_tool", { value: null }]]);
      expect(held["state"]["wait"]["hold"]["actions"][0]["call"]["batch"][0]["ref"]).toEqual({
        _tag: "setting",
        key: "tools.yt-dlp",
      });
    }),
);

it.effect(
  "a task held on a full folder with a downloaded part starts over in the folder picked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [A, B] = [path.join(h.dir, "A"), path.join(h.dir, "B")];
      fs.mkdirSync(A);
      fs.mkdirSync(B);
      const { id } = yield* h.add({ choices: { folder: A } });
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      fs.writeFileSync(path.join(f.work, "v.part"), "v");
      yield* f.end({ _tag: "hold", hold: fullHold(A) });
      const held = yield* h.until(
        id,
        (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_full",
      );
      expect(pickOf(held)).toEqual([["pick_folder", { choices: { folder: A }, startOver: true }]]);
      yield* pickFolderIn(h, held, B);
      yield* h.probe(separate);
      const again = yield* Queue.take(h.fetches);
      expect(path.dirname(again.work)).toBe(B);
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

// Starting over deletes a downloaded part, so only a write that says Start
// over does it (as a set's Pick a folder says it, above): Retry beside a new
// folder alone leaves the part where it is and the download held.
it.effect(
  "Retry beside a new folder alone never starts over a download a part fixed to its folder: the part stays and the download stays held",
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
      expect((yield* h.record(part.id))["state"]["wait"]["hold"]["code"]).toBe("folder_full");
    }),
);

// File names too long for one folder fail every download saved there: Pick
// a folder on their trouble retries each in the folder picked, in one action.
it.effect(
  "a set named by the trouble of a folder whose file names don't fit offers Pick a folder over the set, and the folder picked retries each there",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const [A, B] = [path.join(h.dir, "A"), path.join(h.dir, "B")];
      fs.mkdirSync(A);
      fs.mkdirSync(B);
      const ids: Array<string> = [];
      for (const item of ["one", "two"]) {
        const { id } = yield* h.add({ choices: { folder: A } });
        yield* h.probe(separate, "fake", item);
        yield* (yield* Queue.take(h.fetches)).end({
          _tag: "failed",
          failure: { code: "path_too_long", params: { path: A } },
        });
        yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
        ids.push(id);
      }
      const set = yield* h.call("find", {
        of: {
          _tag: "task",
          where: { trouble: [{ of: "failure", code: "path_too_long", about: A }] },
        },
      });
      const pick = structuredClone(
        (set["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "pick_folder"),
      ) as Rec;
      expect(pick["reach"]["count"]).toBe(2);
      // Failed downloads keep no part to lose: nothing to ask first.
      expect(pick["deletes"]).toBeUndefined();
      const at = pick["slots"][0]["at"] as ReadonlyArray<string | number>;
      let into: { [k: string]: any } = pick["call"];
      for (const k of at.slice(0, -1)) into = into[k];
      into[at.at(-1)!] = B;
      yield* send(h, pick);
      for (const id of ids)
        yield* h.until(
          id,
          (r) => r["state"]["_tag"] !== "failed" && r["resolved"]["folder"]["value"] === B,
        );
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

// Bug: a fetch whose links expired went to the back of the queue: its probe
// took a new turn, so its download waited behind adds made after it.
it.effect(
  "a download whose links expired keeps its place in the queue, an edit meanwhile too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const first = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      // No network slot is free for the fetches offered from here on.
      h.fetchHolds.byKind = {
        fetch: {
          code: "slot",
          params: { resource: "network" },
          since: 1,
          keys: ["slot:network"],
          startNow: true,
          tryNow: false,
        },
      };
      const heldFetch = (id: string) =>
        Effect.gen(function* () {
          for (;;) {
            const o = yield* Queue.take(h.offered);
            if (o.step.task === id && o.step.kind === "fetch" && o.code === "slot") return;
          }
        });
      // Another download, of another result, added after it.
      const later = yield* h.add({ choices: { kind: "audio" } });
      yield* h.probe(separate);
      yield* heldFetch(later.id);
      // Its fresh probe waits a while, and an edit meanwhile offers it again.
      h.probeHolds.next = cooldown();
      yield* f.end({ _tag: "reprobe" });
      yield* h.until(first.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "cooldown");
      yield* h.write(first.id, { choices: { "names.item": "{title}" } });
      yield* h.probe(separate);
      yield* heldFetch(first.id);
      delete h.fetchHolds.byKind;
      yield* h.wake("slot:network");
      const order: Array<string> = [];
      while (order.length < 2) {
        const o = yield* Queue.take(h.offered);
        if (o.step.kind === "fetch" && o.tag === "started") order.push(o.step.task);
      }
      expect(order).toEqual([first.id, later.id]);
    }),
);

it.effect(
  "skips a choice this core doesn't act on, and writes the rest; a write of only such a choice is refused, to an add, a task or a set",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add();
      const only = yield* h.tasks.writeAdd(
        key,
        { choices: { "extras.transcript": true } },
        undefined,
        h.session,
        false,
      );
      expect([only.outcome, only.skipped.map((x) => x.code)]).toEqual(["refused", ["not_built"]]);
      const r = yield* h.tasks.writeAdd(
        key,
        { choices: { "extras.transcript": true, "quality.height": 480 } },
        undefined,
        h.session,
        false,
      );
      expect(r.skipped).toEqual([
        { code: "not_built", ids: [], path: ["patch", "choices", "extras.transcript"] },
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
        const unbuilt = (yield* edit({ "extras.transcript": true }))["results"][0];
        expect([unbuilt["outcome"], unbuilt["skipped"].map((x: Rec) => x["code"])]).toEqual([
          "refused",
          ["not_built"],
        ]);
        const mixed = (yield* edit({ "extras.transcript": true, "quality.height": 720 }))[
          "results"
        ][0];
        expect([mixed["outcome"], mixed["skipped"].map((x: Rec) => x["code"])]).toEqual([
          "changed",
          ["not_built"],
        ]);
        yield* edit({ "quality.height": 480 });
      }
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

it.effect("keeps the pick through a restart, and picks again after an edit to the type", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* f.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    const pick = () =>
      Effect.map(
        h.sql<{ library_type: string | null }>`SELECT library_type FROM tasks_tasks`,
        (r) => r[0]?.library_type,
      );
    yield* h.write(id, { retry: true });
    expect(yield* pick()).toBe("general");
    yield* h.tasks.writeAdd(
      key,
      { choices: { libraryType: "music" } },
      undefined,
      h.session,
      false,
    );
    expect(yield* pick()).toBeNull();
  }),
);

it("knows a YouTube video by its id on each of YouTube's hosts, typing Music's as music", () => {
  expect(rules.recognize("https://music.youtube.com/watch?v=dQw4w9WgXcQ")).toMatchObject({
    site: "youtube",
    item: { site: "youtube", id: "dQw4w9WgXcQ" },
    libraryType: "music",
  });
  expect(rules.recognize("https://youtu.be/dQw4w9WgXcQ")).toMatchObject({
    item: { site: "youtube", id: "dQw4w9WgXcQ" },
  });
  expect(rules.recognize("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).not.toHaveProperty(
    "libraryType",
  );
  // Bug: a phone link probed under a site of its own.
  expect(rules.recognize("https://m.youtube.com/watch?v=dQw4w9WgXcQ")).toMatchObject({
    site: "youtube",
    item: { site: "youtube", id: "dQw4w9WgXcQ" },
  });
});

it.effect("takes the site rules' type for a YouTube Music link, waiting on no probe", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const p = yield* h.tasks.preview(
      {
        _tag: "links",
        inputs: [
          { _tag: "link", url: "https://music.youtube.com/watch?v=dQw4w9WgXcQ" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
      },
      h.session,
    );
    expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
    const [music, other] = p.planned as ReadonlyArray<Rec>;
    expect(music!["choices"]["libraryType"]).toMatchObject({ value: "music" });
    expect(music!["choices"]["libraryType"]["pending"]).toBeUndefined();
    expect(music!["choices"]["kind"]).toMatchObject({ value: "audio", source: "automatic" });
    expect(other!["choices"]["libraryType"]).toMatchObject({ value: "general", pending: true });
    expect(other!["needs"]).toEqual([{ code: "probe", message: "A probe of the link" }]);
  }),
);

// ---- Restarts.

// Bug: after a Retry carrying no files, the folder stayed the old work
// folder's parent; the fixed folder is recorded with the work folder now,
// and goes with it.
it.effect("takes the current folder at a Retry that carries no files", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.defaults({ folder: path.join(h.dir, "A") });
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    expect(path.dirname(f.work)).toBe(path.join(h.dir, "A"));
    yield* f.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.defaults({ folder: path.join(h.dir, "B") });
    yield* h.write(id, { retry: true });
    yield* h.probe(separate);
    const again = yield* Queue.take(h.fetches);
    expect(path.dirname(again.work)).toBe(path.join(h.dir, "B"));
  }),
);

// Bug: after a Retry carrying files, the plan took a newly set library
// type's kind, discarding the carried picture the work folder's type keeps.
it.effect("keeps the library type its carried files fix through a Retry", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    yield* h.fetched(yield* Queue.take(h.fetches));
    h.fail.next = true;
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { choices: { libraryType: "music" } });
    yield* h.write(id, { retry: true });
    expect((yield* h.record(id))["resolved"]["libraryType"]).toMatchObject({
      value: "general",
      layer: "started",
    });
    yield* h.probe(separate);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.passes.at(-1)?.made).toBe("video");
    expect(
      h.passes
        .at(-1)
        ?.files.map((x) => path.basename(x.path))
        .sort(),
    ).toEqual(["a.part-file", "v1080.part-file"]);
  }),
);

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

// Bug: the inputs a pass found corrupt were counted in memory, so a
// restart allowed another fetch of a file that came corrupt again.
it.effect(
  "fetches a corrupt input again once, and fails the pass at a second, across a restart",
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
        params: { tool: "ffmpeg", output: "media" },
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

// An older core stored Smart TV's `compatible` in the defaults; a profile
// it stored above that names AV1 meant AV1 as served, converting nothing.
it.effect(
  "a profile's codec above defaults an older core stored as compatible converts nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile", key: "mine" },
          patch: { new: true, name: "Mine", choices: { "quality.codec": "av1" } },
        },
      ]);
      yield* h.defaults({ "quality.codec": "compatible" });
      const { id } = yield* h.add({ profile: "mine" });
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(h.passes.at(-1)?.convert).toBeUndefined();
    }),
);

// Bug: after a Retry, complete files served their parts whatever the new
// plan picked, since the rule for a reprobe within an epoch applied across
// epochs.  A restart keeps a carried file only when its plan picks it.
it.effect("keeps a carried file at a Retry only when the new plan picks its format", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(combined("18", 360));
    const f = yield* Queue.take(h.fetches);
    yield* h.fetched(f);
    h.fail.next = true;
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    const old = path.join(f.work, "18.part-file");
    expect(fs.existsSync(old)).toBe(true);
    yield* h.write(id, { retry: true });
    yield* h.probe(combined("22", 720));
    const again = yield* Queue.take(h.fetches);
    expect(formatsOf(again.picks)).toEqual(["22"]);
    expect(fs.existsSync(old)).toBe(false);
  }),
);

it.effect("keeps a carried file the new plan picks, and fetches only what is missing", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    yield* h.fetched(yield* Queue.take(h.fetches));
    h.fail.next = true;
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { retry: true });
    yield* h.probe(separate);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(
      h.passes
        .at(-1)
        ?.files.map((x) => path.basename(x.path))
        .sort(),
    ).toEqual(["a.part-file", "v1080.part-file"]);
  }),
);

// Bug: a Retry read its work folder's drive as there, then took the fetched
// files it carries for gone when the drive left right after, dropping their
// records, so the next try fetched them again.
it.effect(
  "keeps the fetched files a Retry carries when their drive goes as it looks for them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: h.drive.point } });
      yield* h.probe(separate);
      yield* h.fetched(yield* Queue.take(h.fetches));
      h.fail.next = true;
      yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      const rows = h.sql<{
        path: string;
      }>`SELECT path FROM tasks_files WHERE task = ${id} ORDER BY path`;
      const before = yield* rows;
      expect(before.length).toBeGreaterThan(0);
      h.afterFreshAt.push(() => h.drive.unplug());
      yield* h.write(id, { retry: true });
      expect(yield* rows).toEqual(before);
      h.drive.plug();
      yield* TestClock.adjust("2 seconds");
      yield* h.probe(separate);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(
        h.passes
          .at(-1)
          ?.files.map((x) => path.basename(x.path))
          .sort(),
      ).toEqual(["a.part-file", "v1080.part-file"]);
      expect(yield* Queue.size(h.fetches)).toBe(0);
    }),
);

// The conversion's step reads as what it makes, "Convert the picture to
// H.264 and put both into MP4", while it runs and once it is done.
it.effect(
  "a pass converting the picture names the codec it makes and the file format it puts picture and sound into, running, once done and after a restart",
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
      yield* h.fetched(yield* Queue.take(h.fetches));
      const pass = yield* Queue.take(h.passRuns);
      const passOf = (r: Rec) =>
        (r["steps"] as ReadonlyArray<Rec>).find((s) => s["kind"] === "pass");
      const running = yield* h.until(id, (r) => passOf(r)?.["state"] === "running");
      expect(passOf(running)).toMatchObject({
        op: "convert_picture",
        to: "h264",
        into: "mp4",
        encoder: { on: "cpu", name: "x264" },
      });
      yield* pass.finish;
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(passOf(done)).toMatchObject({
        state: "done",
        op: "convert_picture",
        to: "h264",
        into: "mp4",
      });
      // After a restart, whose Media knows nothing of the pass, it still says so.
      h.passOps.clear();
      h.passEncoders.clear();
      yield* h.restart;
      expect(passOf(yield* h.record(id))).toMatchObject({
        op: "convert_picture",
        to: "h264",
        encoder: { on: "cpu", name: "x264" },
      });
    }),
);

// A finished download's pane says what file it made, which the core reads
// from the file itself, not from what the fetch asked for.
it.effect(
  "a done task's result names its one media file's size, height and codec as the file arrived",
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
      // A vertical video's quality is its shorter side.
      h.passArrived.next = { width: 1080, height: 1920, videoCodec: "h264" };
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect((done["result"] as Rec)["media"]).toMatchObject({ height: 1080, codec: "h264" });
      expect(((done["result"] as Rec)["media"] as Rec)["size"]).toBeGreaterThan(0);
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

// The notice that the processor converted because the graphics card failed
// leads to where each encoder's numbers are kept.
it.effect(
  "the graphics card's fallback notice offers Settings at the setting that keeps each encoder's numbers",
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
      h.passConverted.next = { before: 10, after: 8, notices: ["encoder_fallback"] };
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const notice = (done["notices"] as ReadonlyArray<Rec>).find(
        (n) => n["code"] === "encoder_fallback",
      )!;
      expect(notice["actions"]).toEqual([
        { code: "show_setting", params: { setting: "encoders" }, message: "Settings" },
      ]);
    }),
);

// An Automatic container Media replaces, such as for a styled subtitle, is the
// one the running step names, not the one the plan expected.
it.effect(
  "a running conversion names the container Media chose, not the one the plan expected",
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
      yield* h.fetched(yield* Queue.take(h.fetches));
      const pass = yield* Queue.take(h.passRuns);
      const passOf = (r: Rec) =>
        (r["steps"] as ReadonlyArray<Rec>).find((s) => s["kind"] === "pass");
      const running = yield* h.until(id, (r) => passOf(r)?.["state"] === "running");
      expect(passOf(running)).toMatchObject({ into: "mp4" });
      h.passContainers.set(Array.from(h.passOps.keys())[0]!, "mkv");
      expect(passOf(yield* h.record(id))).toMatchObject({ into: "mkv" });
      yield* pass.finish;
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
        { add: { inputs: [], choices: { "quality.hdr": "avoid", "extras.transcript": true } } },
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
            of: { _tag: "task", id: "nope" },
          },
        ],
      });
    }),
);

// The picker draws the file Convert makes from the plan, as an agent reads it.
it.effect("plan of a probed download under Convert lists the file each height gives", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    yield* h.until(id, (r) => r["item"] !== undefined);
    const of = {
      _tag: "edit",
      batch: [
        {
          ref: { _tag: "task", id },
          patch: { choices: { "quality.codec": "av1", "convert.missing": true } },
        },
      ],
    };
    const planned = (yield* h.call("plan", { of }))["planned"][0];
    expect(planned["converted"]["codec"]).toBe("av1");
    const cards = planned["converted"]["cards"] as ReadonlyArray<Rec>;
    expect(cards.length).toBeGreaterThan(0);
    for (const c of cards)
      expect(
        Object.keys(c).filter(
          (k) => !["height", "hdr", "source", "parts", "converts", "size"].includes(k),
        ),
      ).toEqual([]);
  }),
);

it.effect(
  "plan over a link gives the order of the reasons only; once probed, plan and get give each part's pick, its reasons judged, and find never does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const before = yield* h.call("plan", {
        of: { _tag: "links", inputs: [{ _tag: "link", url: "https://fake.test/one" }] },
      });
      const sampled = before["planned"][0]["picks"] as ReadonlyArray<Rec>;
      expect(sampled.length).toBeGreaterThan(0);
      for (const p of sampled) {
        expect(p).not.toHaveProperty("format");
        for (const r of p["reasons"]) {
          expect(r).toHaveProperty("message");
          expect(Object.keys(r).filter((k) => ["verdict", "by", "decided"].includes(k))).toEqual(
            [],
          );
        }
      }
      const { id } = yield* h.add({ choices: { "quality.height": 720 } });
      yield* h.probe(separate);
      yield* h.until(id, (r) => r["item"] !== undefined);
      const task = yield* h.call("get", { ref: { _tag: "task", id } });
      const picture = (task["picks"] as ReadonlyArray<Rec>).find((p) => p["kind"] === "picture")!;
      expect(picture).toMatchObject({ format: "v720", by: "ranked" });
      expect(picture["reasons"]).toContainEqual(
        expect.objectContaining({
          code: "height_cap",
          choice: "quality.height",
          verdict: "met",
          decided: true,
        }),
      );
      const planned = yield* h.call("plan", {
        of: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch: {} }] },
      });
      expect(planned["planned"][0]["picks"]).toEqual(task["picks"]);
      // Over the sample, the same order for the same choices; the probed
      // plan may add Arroxy's own tie-breaks where they decided.
      const sample = yield* h.call("plan", {
        of: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch: {} }] },
        offer: { _tag: "sample" },
      });
      const codes = (ps: ReadonlyArray<Rec>, kind: string) =>
        (ps.find((p) => p["kind"] === kind)!["reasons"] as ReadonlyArray<Rec>).map((r) => [
          r["code"],
          r["choice"],
        ]);
      for (const kind of ["picture", "sound"]) {
        const sampledCodes = codes(sample["planned"][0]["picks"], kind);
        expect(sampledCodes.length).toBeGreaterThan(0);
        expect(
          codes(task["picks"], kind).filter(([c]) => sampledCodes.some(([s]) => s === c)),
        ).toEqual(sampledCodes);
      }
      // `find` and `watch` carry no picks.
      const found = yield* h.call("find", { of: { _tag: "task", where: {} } });
      expect(found["records"][0]).not.toHaveProperty("picks");
      // The fetch the probe leads to starts once its work folder is made:
      // ending before then left that folder being made as the data folder
      // went.
      yield* Queue.take(h.fetches);
    }),
);

it.effect(
  "plans a draft of a task with its own offer, each choice's editability and, under a profile that sets nothing, the Save as new its draft makes, which saves the draft",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      const p = yield* h.tasks.preview(
        {
          _tag: "edit",
          items: [
            {
              ref: { _tag: "task", id },
              patch: { choices: { "quality.height": 720 } },
              checked: {
                invalid: { "quality.frameRate": { value: -1, code: "invalid", message: "a cap" } },
                notBuilt: [],
              },
            },
          ],
        },
        h.session,
      );
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      const planned = p.planned[0] as Rec;
      expect(planned["offer"]).toBe("task");
      expect(planned["task"]).toEqual({ _tag: "task", id });
      expect(planned["choices"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "started",
        editable: { code: "fixed", params: { why: "started" } },
      });
      expect(planned["choices"]["quality.frameRate"]["invalid"]).toEqual({
        value: -1,
        code: "invalid",
        message: "a cap",
      });
      // General's names over the task's offer, fitted under its folder,
      // whose state `plan` reads without making it.
      expect(planned["names"]).toEqual([
        {
          output: "media",
          segments: [
            { text: "One", field: "title", state: "present" },
            { text: " [" },
            { text: "one", field: "id", state: "present" },
            { text: "]" },
          ],
          path: path.join(h.homes.downloads, "One [one].mp4"),
        },
      ]);
      expect(planned["folder"]).toMatchObject({
        path: h.homes.downloads,
        state: { code: "ready" },
      });
      // The draft's height is a change the profile offers copy.
      const save = (planned["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "save_as_profile",
      )!;
      expect(save["changes"]).toEqual([
        { choice: "quality.height", before: { value: 1080, source: "automatic" }, after: 720 },
      ]);
      expect(save["call"]["batch"][0]["patch"]["copyOf"]).toEqual({
        task: id,
        draft: { "quality.height": 720 },
      });
      // Under a profile that sets nothing: Save as new, naming it, under a
      // name suggested from it, Update that profile, and Make this your default.
      expect(planned["profile"]).toMatchObject({ key: "plain" });
      expect(save["params"]).toEqual({ profile: "plain" });
      expect((planned["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).toEqual([
        "save_as_profile",
        "update_profile",
        "make_default",
      ]);
      expect(save["call"]["batch"][0]["patch"]["name"]).toEqual(expect.any(String));
      expect(save["slots"][1]).toMatchObject({
        at: ["batch", 0, "patch", "name"],
        need: "name",
        suggested: { code: "profile_edited", message: "Plain (edited)" },
      });
      // Sent, it saves the draft, which the task's layer doesn't hold.
      const made = (yield* send(h, save))["results"][0];
      expect((yield* h.call("get", { ref: made["ref"] }))["spec"]["choices"]).toEqual({
        "quality.height": 720,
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
          skipped: [{ code: "changed_since", path: ["review", row], of: { _tag: "task", id } }],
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

it.effect(
  "Save as new and Update leave the download's choices, its pin and this device's active profile as they are, so Update and Back drop out; Save as new's report offers Use for new downloads, which makes it the active one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add({
        profile: "builtin.720p",
        choices: { "quality.frameRate": 30 },
      });
      const offered = (code: string) =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) =>
          ((r["profileActions"] ?? []) as ReadonlyArray<Rec>).find((a) => a["code"] === code),
        );
      const active = () =>
        Effect.map(
          h.call("get", { ref: { _tag: "device", id: h.device } }),
          (d) => d["spec"]["activeProfile"],
        );
      const was = yield* active();
      const pin = () =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) => r["versions"]["pin"]);
      const pinned = yield* pin();
      const made = (yield* send(h, (yield* offered("save_as_profile"))!))["results"][0];
      const profile = made["ref"]["key"];
      expect(made["actions"]).toEqual([
        {
          code: "use_for_new_downloads",
          message: "Use for new downloads",
          params: { profile },
          call: {
            _tag: "edit",
            batch: [{ ref: { _tag: "device", id: h.device }, patch: { activeProfile: profile } }],
          },
        },
      ]);
      expect(yield* active()).toBe(was);
      // Update leaves the download's own 30 fps, so nothing differs after it.
      yield* send(h, (yield* offered("update_profile"))!);
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["spec"]["choices"]).toEqual({
        "quality.frameRate": 30,
      });
      expect(yield* offered("update_profile")).toBeUndefined();
      // The saved 30 matches the profile now: Back has nothing to undo.
      expect(yield* offered("back_to_profile")).toBeUndefined();
      expect(yield* active()).toBe(was);
      expect(yield* pin()).toBe(pinned);
      yield* send(h, made["actions"][0]);
      expect(yield* active()).toBe(profile);
    }),
);

it.effect(
  "A choice Update ‹profile› saved reads as the profile's once a task's pin reaches the saved version, so a later profile edit reaches it after a Retry, while a task pinned before keeps the value, which stays stored, is offered the edit as Use current versions, and is the only one the add's Back counts, and one reading another profile keeps it too",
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
      const other = (yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE id != ${id}`)[0]!
        .id;
      const task = yield* h.call("get", { ref: { _tag: "task", id } });
      const update = (task["profileActions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "update_profile",
      )!;
      yield* send(h, update);
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "profile", key: "builtin.720p" },
            patch: { choices: { "quality.height": 480 } },
          },
        ],
      });
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      expect((yield* h.record(id))["resolved"]["quality.height"]).toMatchObject({
        value: 480,
        layer: "profile",
      });
      const kept = yield* h.record(other);
      expect(kept["resolved"]["quality.height"]).toMatchObject({ value: 1080, layer: "add" });
      expect(kept["versions"]["older"]).toEqual([
        { layer: "profile", profile: "builtin.720p", choices: ["quality.height"] },
      ]);
      const add = yield* h.call("get", { ref: { _tag: "add", key } });
      expect(add["spec"]["choices"]).toEqual({ "quality.height": 1080 });
      expect(add["profileActions"][0]["changes"]).toEqual([
        { choice: "quality.height", before: { value: 720, source: "built_in" }, after: 1080 },
      ]);
      // Reading another profile, retried past the save, it keeps it too.
      yield* h.write(other, { profile: "builtin.1080p" });
      yield* h.write(other, { want: "cancelled" });
      yield* h.until(other, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.write(other, { retry: true });
      expect((yield* h.record(other))["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "add",
      });
    }),
);

it.effect(
  "A choice Update ‹profile› saved from a task's own layer reads as the profile's over its add's value for that choice too, which the add's other task, retried as well, keeps",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        profile: "builtin.720p",
        choices: { "quality.height": 1080 },
      });
      const other = (yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE id != ${id}`)[0]!
        .id;
      yield* h.write(id, { choices: { "quality.height": 1440 } });
      const update = (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "update_profile")!;
      yield* send(h, update);
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "profile", key: "builtin.720p" },
            patch: { choices: { "quality.height": 480 } },
          },
        ],
      });
      for (const t of [id, other]) {
        yield* h.write(t, { want: "cancelled" });
        yield* h.until(t, (r) => r["state"]["_tag"] === "cancelled");
        yield* h.write(t, { retry: true });
      }
      expect((yield* h.record(id))["resolved"]["quality.height"]).toMatchObject({
        value: 480,
        layer: "profile",
      });
      expect((yield* h.record(other))["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "add",
      });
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
  "A later write of a choice Update ‹profile› saved, even one restating its value, makes it the download's own again",
  () =>
    Effect.gen(function* () {
      const { height, rate } = yield* afterUpdate({
        meanwhile: (h, _id, _updated, key) =>
          Effect.asVoid(
            h.call("edit", {
              batch: [
                { ref: { _tag: "add", key }, patch: { choices: { "quality.height": 1080 } } },
              ],
            }),
          ),
      });
      expect(height).toMatchObject({ value: 1080, layer: "add" });
      expect(rate).toMatchObject({ value: 25, layer: "profile" });
      // Still on the task's layer, yet the profile's: nothing its Clear unsets.
      expect(rate.own).toBeUndefined();
    }),
);

it.effect(
  "A choice Update ‹profile› left unticked stays the download's own, while a ticked one follows the profile",
  () =>
    Effect.gen(function* () {
      const { height, rate } = yield* afterUpdate({ omit: ["quality.frameRate"] });
      expect(height).toMatchObject({ value: 480, layer: "profile" });
      expect(rate).toMatchObject({ value: 30, layer: "task", own: {} });
    }),
);

it.effect(
  "An edit's preview reads a choice Update ‹profile› saved as the edit would leave it: restated, the download's own",
  () =>
    Effect.gen(function* () {
      const { h, id, rate } = yield* afterUpdate();
      expect(rate).toMatchObject({ value: 25, layer: "profile" });
      const p = yield* h.call("plan", {
        of: {
          _tag: "edit",
          batch: [{ ref: { _tag: "task", id }, patch: { choices: { "quality.frameRate": 30 } } }],
        },
      });
      expect(p["planned"][0]["choices"]["quality.frameRate"]).toMatchObject({
        value: 30,
        layer: "task",
      });
    }),
);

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
  "Update's Undo leaves a choice a later Update saved again following the profile, while it still makes its other choices the download's own",
  () =>
    Effect.gen(function* () {
      const { height, rate } = yield* afterUpdate({
        meanwhile: (h, id, updated) =>
          Effect.gen(function* () {
            yield* h.call("edit", {
              batch: [
                {
                  ref: { _tag: "profile", key: "builtin.720p" },
                  patch: { choices: { "quality.height": 600 } },
                },
              ],
            });
            // The add's other task, pinned before the first Update, saves
            // its 1080 again.
            const other = (yield* h.sql<{
              id: string;
            }>`SELECT id FROM tasks_tasks WHERE id != ${id}`)[0]!.id;
            const again = (
              (yield* h.call("get", { ref: { _tag: "task", id: other } }))[
                "profileActions"
              ] as ReadonlyArray<Rec>
            ).find((a) => a["code"] === "update_profile")!;
            yield* send(h, again);
            const undo = (updated["actions"] as ReadonlyArray<Rec>).find(
              (a) => a["code"] === "undo",
            )!;
            const r = (yield* send(h, undo))["results"] as ReadonlyArray<Rec>;
            expect(r.find((x) => x["ref"]["_tag"] === "add")).toMatchObject({
              outcome: "refused",
              skipped: [{ code: "changed_since", path: ["review"] }],
            });
            expect(r.find((x) => x["ref"]["_tag"] === "task")).toMatchObject({
              outcome: "changed",
            });
          }),
      });
      expect(height).toMatchObject({ value: 480, layer: "profile" });
      expect(rate).toMatchObject({ value: 30, layer: "task" });
    }),
);

// A download of two links, one with 1080 on its add (`key`) and, on its
// own layer, 30 fps, reading `profile` (none: your defaults), Make this your
// default sent, `meanwhile`, an edit of your defaults to 480 and 25 fps, and
// a Retry.
const afterMakeDefault = (
  o: {
    readonly profile?: string;
    readonly omit?: ReadonlyArray<string>;
    readonly meanwhile?: (
      h: Effect.Success<typeof setup>,
      id: string,
      made: Rec,
    ) => Effect.Effect<void, unknown, never>;
  } = {},
) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add({
      inputs: [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://fake.test/two" },
      ],
      ...(o.profile === undefined ? {} : { profile: o.profile }),
      choices: { "quality.height": 1080 },
    });
    yield* h.write(id, { choices: { "quality.frameRate": 30 } });
    const offer = structuredClone(
      (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "make_default")!,
    );
    if (o.omit !== undefined) offer["call"]["batch"][0]["patch"]["copyOf"]["omit"] = o.omit;
    const made = (yield* send(h, offer))["results"][0];
    if (o.meanwhile !== undefined) yield* o.meanwhile(h, id, made);
    yield* h.defaults({ "quality.height": 480, "quality.frameRate": 25 });
    yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
    yield* h.write(id, { retry: true });
    const resolved = (yield* h.record(id))["resolved"];
    return {
      h,
      id,
      key,
      offer,
      made,
      height: resolved["quality.height"],
      rate: resolved["quality.frameRate"],
    };
  });

it.effect(
  "Make this your default writes the download's own rows to your defaults and hands each over, so a task reads your defaults' value once its pin reaches the version, a later edit of your defaults reaches it after a Retry, while the add's other task, pinned before, keeps its value",
  () =>
    Effect.gen(function* () {
      const { h, id, key, offer, height, rate } = yield* afterMakeDefault({
        meanwhile: (h, id) =>
          Effect.gen(function* () {
            expect(
              (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
            ).toEqual({ "quality.height": 1080, "quality.frameRate": 30 });
            // Their values stay stored; each record says which of its layer's keys were
            // handed over, and that a task pinned before the hand-over still reads its own.
            expect((yield* h.call("get", { ref: { _tag: "task", id } }))["handed"]).toEqual([
              { choice: "quality.frameRate", to: "defaults", waits: true },
            ]);
          }),
      });
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["handed"]).toEqual([
        { choice: "quality.height", to: "defaults" },
      ]);
      // Against your defaults alone: what Arroxy picks is the row's before.
      expect(offer["changes"]).toEqual([
        { choice: "quality.height", before: { source: "automatic", value: 1080 }, after: 1080 },
        { choice: "quality.frameRate", before: { source: "automatic", value: "any" }, after: 30 },
      ]);
      expect(height).toMatchObject({ value: 480, layer: "defaults" });
      expect(rate).toMatchObject({ value: 25, layer: "defaults" });
      // Once its pin reaches the version it waits no more.
      expect((yield* h.record(id))["handed"]).toEqual([
        { choice: "quality.frameRate", to: "defaults" },
      ]);
      const other = (yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE id != ${id}`)[0]!
        .id;
      expect((yield* h.record(other))["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "add",
      });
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
  "Make this your default planned from a draft of the open paste leaves the paste's add as it was when it stores another value, and another device's paste, and its Undo restates the add it handed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = (id: string) => ({ _tag: "link", url: `https://www.youtube.com/watch?v=${id}` });
      const lookUp = (call: typeof h.call, input: Rec, choices: Rec): Effect.Effect<string, Rec> =>
        Effect.gen(function* () {
          const look = (yield* call("plan", {
            of: { _tag: "add", inputs: [input], choices },
          }))["actions"].find((x: Rec) => x["code"] === "look_up")!;
          const { _tag, ...payload } = look["call"];
          return (yield* call("add", payload))["add"]["key"] as string;
        });
      const makeDefault = Effect.gen(function* () {
        const planned = yield* h.call("plan", {
          of: { _tag: "add", inputs: [link("9bZkp7q19f0")], choices: { "quality.height": 720 } },
        });
        return yield* send(
          h,
          (planned["planned"][0]["actions"] as ReadonlyArray<Rec>).find(
            (x) => x["code"] === "make_default",
          )!,
        );
      });
      const undo = (made: Rec) =>
        send(
          h,
          (made["results"][0]["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === "undo")!,
        );
      const handed = (key: string) =>
        h.call("get", { ref: { _tag: "add", key } }).pipe(Effect.map((x) => x["handed"]));
      const phone = yield* lookUp(h.callFromPhone, link("kJQP7kiw5Fk"), { "quality.height": 720 });
      // 480 isn't what is made your default; the phone's paste isn't this device's.
      const other = yield* lookUp(h.call, link("jNQXAC9IVRw"), { "quality.height": 480 });
      yield* undo(yield* makeDefault);
      expect(yield* handed(other)).toBeUndefined();
      expect(yield* handed(phone)).toBeUndefined();
      const mine = yield* lookUp(h.call, link("dQw4w9WgXcQ"), { "quality.height": 720 });
      const made = yield* makeDefault;
      expect(yield* handed(mine)).toEqual([{ choice: "quality.height", to: "defaults" }]);
      expect(yield* handed(phone)).toBeUndefined();
      yield* undo(made);
      expect(yield* handed(mine)).toBeUndefined();
    }),
);

it.effect(
  "Make this your default leaves a row unticked out of your defaults and the download's own, while a ticked one follows them",
  () =>
    Effect.gen(function* () {
      const { height, rate } = yield* afterMakeDefault({
        omit: ["quality.frameRate"],
        meanwhile: (h) =>
          Effect.gen(function* () {
            const written = (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"][
              "choices"
            ];
            expect(written).toEqual({ "quality.height": 1080 });
          }),
      });
      expect(height).toMatchObject({ value: 480, layer: "defaults" });
      expect(rate).toMatchObject({ value: 30, layer: "task" });
    }),
);

it.effect(
  "Make this your default leaves out a row the download's profile sets, which your defaults could not change for it, and hands over the rest",
  () =>
    Effect.gen(function* () {
      const { offer, height, rate } = yield* afterMakeDefault({
        profile: "builtin.720p",
        meanwhile: (h) =>
          Effect.gen(function* () {
            expect(
              (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
            ).toEqual({ "quality.frameRate": 30 });
          }),
      });
      expect(offer["changes"].map((c: { choice: string }) => c.choice)).toEqual([
        "quality.frameRate",
      ]);
      expect(offer["changes"][0]).not.toHaveProperty("stays");
      // The profile's 720 still beats your defaults' 480, so the download
      // keeps its own 1080; the frame rate the profile leaves alone follows them.
      expect(height).toMatchObject({ value: 1080, layer: "add" });
      expect(rate).toMatchObject({ value: 25, layer: "defaults" });
    }),
);

it.effect(
  "Make this your default's hand-over is for the profile it was judged for: a download that reads another profile since keeps its own values",
  () =>
    Effect.gen(function* () {
      const { height, rate } = yield* afterMakeDefault({
        meanwhile: (h, id) => h.write(id, { profile: "builtin.720p" }),
      });
      expect(height).toMatchObject({ value: 1080, layer: "add" });
      expect(rate).toMatchObject({ value: 30, layer: "task" });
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
  "Make this your default keeps a row the download's own when any library type's defaults read another value, since the add's other tasks may have that type",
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
      const { id } = yield* h.add({ choices: { "quality.height": 1080 } });
      const offer = (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "make_default")!;
      expect(
        (offer["changes"] as ReadonlyArray<Rec>).find((x) => x["choice"] === "quality.height"),
      ).toMatchObject({ after: 1080, stays: "type_defaults" });
    }),
);

// An older core's `compatible` in your defaults or a library type's is
// H.264 with Convert on, so a download that sets those holds what they hold.
it.effect(
  "Make this your default reads your defaults and a library type's an older core stored as compatible as H.264 with Convert on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const tv = { "quality.codec": "h264", "convert.missing": true };
      const rows = (id: string) =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) =>
          (
            ((r["profileActions"] as ReadonlyArray<Rec>).find(
              (a) => a["code"] === "make_default",
            )?.["changes"] ?? []) as ReadonlyArray<Rec>
          ).map((x) => [x["choice"], x["stays"]]),
        );
      // Your defaults hold it already: only the library type is a row.
      yield* h.defaults({ "quality.codec": "compatible" });
      yield* h.defaults({ "quality.codec": "av1" }, "shows");
      const shows = yield* h.add({ choices: { libraryType: "shows", ...tv } });
      expect(yield* rows(shows.id)).toEqual([["libraryType", undefined]]);
      // A library type's that reads the same keeps no row the download's own.
      yield* h.defaults({ "quality.codec": null });
      yield* h.defaults({ "quality.codec": "compatible" }, "shows");
      const plain = yield* h.add({ choices: tv });
      expect(yield* rows(plain.id)).toEqual([
        ["quality.codec", undefined],
        ["convert.missing", undefined],
      ]);
    }),
);

it.effect(
  "Make this your default writes the library type to your defaults but never hands it over, since it decides which library type's defaults every other choice reads",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add({ choices: { libraryType: "shows" } });
      const offer = (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "make_default")!;
      expect(
        (offer["changes"] as ReadonlyArray<Rec>).map((x) => [x["choice"], x["after"]]),
      ).toEqual([["libraryType", "shows"]]);
      yield* send(h, offer);
      expect(
        (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
      ).toMatchObject({ libraryType: "shows" });
      const stored = (yield* h.sql<{
        saved: string | null;
      }>`SELECT saved FROM tasks_adds WHERE key = ${key}`)[0]!.saved;
      expect(JSON.parse(stored ?? "{}")).not.toHaveProperty("libraryType");
    }),
);

it.effect(
  "Make this your default is refused as changed since once a row it reviewed changed, writing nothing to your defaults",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { "quality.height": 1080 } });
      const offer = (
        (yield* h.call("get", { ref: { _tag: "task", id } }))[
          "profileActions"
        ] as ReadonlyArray<Rec>
      ).find((a) => a["code"] === "make_default")!;
      yield* h.write(id, { choices: { "quality.height": 720 } });
      const r = (yield* send(h, offer))["results"][0];
      expect(r).toMatchObject({
        outcome: "refused",
        skipped: [{ code: "changed_since", path: ["review", 0] }],
      });
      expect((yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]).toEqual({});
    }),
);

it.effect(
  "Make this your default's Undo takes its rows back out of your defaults and makes them the download's own again, leaving one the user changed since",
  () =>
    Effect.gen(function* () {
      const { height, rate } = yield* afterMakeDefault({
        meanwhile: (h, id, made) =>
          Effect.gen(function* () {
            yield* h.write(id, { choices: { "quality.frameRate": 24 } });
            const undo = (made["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "undo")!;
            const r = (yield* send(h, undo))["results"] as ReadonlyArray<Rec>;
            expect(r.find((x) => x["ref"]["_tag"] === "defaults")).toMatchObject({
              outcome: "changed",
            });
            expect(r.find((x) => x["ref"]["_tag"] === "task")).toMatchObject({
              outcome: "refused",
              skipped: [{ code: "changed_since", path: ["review"] }],
            });
            expect((yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]).toEqual({});
          }),
      });
      // The height is the add's own again, though your defaults now say 480.
      expect(height).toMatchObject({ value: 1080, layer: "add" });
      expect(rate).toMatchObject({ value: 24, layer: "task" });
    }),
);

// Hand-written: the marker as an earlier core stored it, before markers
// named any layer: `profile` and `version`, which Update ‹profile› wrote,
// here naming `named`; what the height resolves to after the profile it
// was handed to changes to 480.
const withOldMarker = (named: string) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add({
      profile: "builtin.720p",
      choices: { "quality.height": 1080 },
    });
    const update = (
      (yield* h.call("get", { ref: { _tag: "task", id } }))["profileActions"] as ReadonlyArray<Rec>
    ).find((a) => a["code"] === "update_profile")!;
    yield* send(h, update);
    const stored = (yield* h.sql<{
      saved: string;
    }>`SELECT saved FROM tasks_adds WHERE key = ${key}`)[0]!.saved;
    const [version] = Object.values(JSON.parse(stored) as Record<string, { version: number }>);
    const old = JSON.stringify({
      "quality.height": { profile: named, version: version!.version },
    });
    yield* h.sql`UPDATE tasks_adds SET saved = ${old} WHERE key = ${key}`;
    yield* h.call("edit", {
      batch: [
        {
          ref: { _tag: "profile", key: "builtin.720p" },
          patch: { choices: { "quality.height": 480 } },
        },
      ],
    });
    yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
    yield* h.write(id, { retry: true });
    return (yield* h.record(id))["resolved"]["quality.height"];
  });

it.effect(
  "reads a marker an earlier core stored as the profile and version, as that profile's, and keeps the value of a download that reads another",
  () =>
    Effect.gen(function* () {
      expect(yield* withOldMarker("builtin.720p")).toMatchObject({ value: 480, layer: "profile" });
      expect(yield* withOldMarker("builtin.1080p")).toMatchObject({ value: 1080, layer: "add" });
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
      // A profile that sets nothing: Back to it.
      const plain = yield* h.add({ choices: { "quality.frameRate": 30 } });
      expect(yield* backOf(plain.id)).toMatchObject({
        code: "back_to_profile",
        message: "Back to Plain",
        changes: [rows[0]],
      });
    }),
);

it.effect(
  "Back to ‹profile› reads the profile and the user's defaults both at the task's pin, lists only choices that also differ from them now, and drops out once they match now; a removed profile reads as removed, in its English and its params",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const setDefault = (v: number) =>
        h.settingsWrite([
          { ref: { _tag: "defaults" }, patch: { choices: { "quality.height": v } } },
        ]);
      yield* setDefault(1080);
      const { id } = yield* h.add({ choices: { "quality.height": 720 } });
      const get = () => h.call("get", { ref: { _tag: "task", id } });
      const back = () =>
        Effect.map(get(), (r) =>
          ((r["profileActions"] ?? []) as ReadonlyArray<Rec>).find((a) =>
            String(a["code"]).startsWith("back_"),
          ),
        );
      // The defaults moved on since the add: Back still returns the task to
      // the 1080 it started with, and says so.
      yield* setDefault(480);
      expect((yield* back())!["changes"]).toEqual([
        { choice: "quality.height", before: { value: 1080, source: "set" }, after: 720 },
      ]);
      // A removed profile still has its versions: its row names it as removed.
      const named = yield* h.add({ profile: "builtin.720p", choices: { "quality.height": 1080 } });
      yield* h.call("remove", { batch: [{ ref: { _tag: "profile", key: "builtin.720p" } }] });
      const gone = (yield* h.call("get", { ref: { _tag: "task", id: named.id } }))[
        "profileActions"
      ].find((a: Rec) => a["code"] === "back_to_profile");
      expect(gone["message"]).toBe("Back to 720p video (removed)");
      // As a code its clients word: the profile, and that it was removed.
      expect(gone["params"]).toEqual({ profile: "builtin.720p", removed: true });
      // The defaults now give the download's own 720: nothing to undo.
      yield* setDefault(720);
      expect(yield* back()).toBeUndefined();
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
                { id: "v", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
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
  "Back to ‹profile› lists every rule a hand-picked format gives while any still differs from the profile now, since it undoes the whole pick",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ profile: "builtin.best" });
      yield* h.probe(
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "v720", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
        ]),
      );
      // Formats are picked from the offer the probe gave.
      yield* h.until(id, (r) => r["offer"] !== undefined);
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "task", id },
            patch: {
              choices: {
                "quality.formats": [
                  { format: "v720", parts: ["picture"] },
                  { format: "a", parts: ["sound"] },
                ],
              },
            },
          },
        ],
      });
      const get = () => h.call("get", { ref: { _tag: "task", id } });
      const rowsOf = (code: string) =>
        Effect.map(get(), (r) =>
          (
            (r["profileActions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)![
              "changes"
            ] as ReadonlyArray<Rec>
          ).map((c) => c["choice"]),
        );
      expect(yield* rowsOf("back_to_profile")).toEqual(["quality.height", "quality.codec"]);
      // Update saves only the codec rule: the height still differs from the
      // profile now, and Back lists the codec too, as it goes with the pick.
      const update = (yield* get())["profileActions"].find(
        (a: Rec) => a["code"] === "update_profile",
      );
      update["call"]["batch"][0]["patch"]["copyOf"]["omit"] = ["quality.height"];
      expect((yield* send(h, update))["results"][0]["outcome"]).toBe("changed");
      expect(yield* rowsOf("back_to_profile")).toEqual(["quality.height", "quality.codec"]);
    }),
);

it.effect(
  "Back to ‹profile› keeps a hand-picked format whole when any one of the rules it becomes is unticked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add({
        profile: "builtin.best",
        choices: { "quality.channels": "stereo" },
      });
      yield* h.probe(
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "v720", carries: ["picture"], height: 720, videoCodec: "h264", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
        ]),
      );
      // Formats are picked from the offer the probe gave.
      yield* h.until(id, (r) => r["offer"] !== undefined);
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "task", id },
            patch: {
              choices: {
                "quality.formats": [
                  { format: "v720", parts: ["picture"] },
                  { format: "a", parts: ["sound"] },
                ],
              },
            },
          },
        ],
      });
      const backOf = () =>
        Effect.map(h.call("get", { ref: { _tag: "task", id } }), (r) =>
          (r["profileActions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "back_to_profile")!,
        );
      const layer = () =>
        Effect.map(h.call("get", { ref: { _tag: "add", key } }), (a) => a["spec"]["choices"]);
      // One rule unticked: the whole pick stays, with the rules it gives.
      const pick = (yield* layer())["quality.formats"];
      const back = yield* backOf();
      const rows = back["changes"].map((r: Rec) => r["choice"]);
      back["call"]["batch"][0]["patch"]["back"]["omit"] = [
        rows.find((c: string) => c !== "quality.channels"),
      ];
      expect((yield* send(h, back))["results"][0]["outcome"]).toBe("changed");
      expect(yield* layer()).toEqual({ "quality.formats": pick });
      // None unticked: it goes.
      yield* send(h, yield* backOf());
      expect(yield* layer()).toBeUndefined();
    }),
);

it.effect(
  "an add of several links reads the user's defaults at its tasks' pin for Back's rows, as they are what its tasks get after Back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const setDefault = (v: number) =>
        h.settingsWrite([
          { ref: { _tag: "defaults" }, patch: { choices: { "quality.height": v } } },
        ]);
      yield* setDefault(1080);
      const { key } = yield* h.add({
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        choices: { "quality.height": 720 },
      });
      yield* setDefault(480);
      const add = yield* h.call("get", { ref: { _tag: "add", key } });
      expect(add["profileActions"][0]["changes"]).toEqual([
        { choice: "quality.height", before: { value: 1080, source: "set" }, after: 720 },
      ]);
    }),
);

// Cancelled and retried: a Retry reads the versions current then.
const restarted = (h: Effect.Success<typeof setup>, id: string) =>
  Effect.gen(function* () {
    yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
    yield* h.write(id, { retry: true });
  });
// Back's before is what a task returns to; where its readers sit at
// several pins, the row shows the newest, and a reader that ends or
// restarts since never makes the reviewed Back stale.
it.effect(
  "an add's Back over tasks at different pins shows a row against the newest of them, and a task ending since never refuses it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id: first, key } = yield* h.add({
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        profile: "builtin.720p",
        choices: { "quality.height": 1080 },
      });
      const { rows } = yield* h.tasks.select({ add: [key] });
      const second = rows.map((r) => r.t.id).find((t) => t !== first)!;
      // 720p's next version reads 480, and only the second task, retried, moves to it.
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "profile", key: "builtin.720p" },
            patch: { choices: { "quality.height": 480 } },
          },
        ],
      });
      yield* restarted(h, second);
      const back = (yield* h.call("get", { ref: { _tag: "add", key } }))["profileActions"][0];
      expect(back["changes"]).toMatchObject([
        { choice: "quality.height", before: { value: 480 }, after: 1080 },
      ]);
      // The task at the newer pin ends, leaving the row 720p's older 720 to
      // go back to: the Back reviewed before still goes.
      yield* h.write(second, { want: "cancelled" });
      yield* h.until(second, (r) => r["state"]["_tag"] === "cancelled");
      expect((yield* send(h, back))["results"][0]["outcome"]).toBe("changed");
      expect(
        (yield* h.call("get", { ref: { _tag: "add", key } }))["spec"]["choices"],
      ).toBeUndefined();
    }),
);

it.effect(
  "a list's task offers Back for a choice its own layer sets that differs only at the newer pin a task under it moved to",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const PL = { site: "fake", id: "PL" };
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      // 720 is 720p's own height at the list's pin: nothing to go back to there.
      const { id: list, key } = yield* h.add({
        inputs: [{ _tag: "link", url: header.link }],
        profile: "builtin.720p",
        choices: { "quality.height": 720 },
      });
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list(PL, header);
      yield* c.walk!.entries(
        [
          {
            leadsTo: { site: "fake", id: "v1" },
            isList: false,
            position: 1,
            link: "https://fake.test/v1",
            holds: ["picture", "sound"] as const,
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
      yield* Queue.take(h.probes);
      const { rows } = yield* h.tasks.select({ add: [key] });
      const entry = rows.map((r) => r.t.id).find((t) => t !== list)!;
      const backOf = () =>
        Effect.map(h.call("get", { ref: { _tag: "task", id: list } }), (r) =>
          ((r["profileActions"] ?? []) as ReadonlyArray<Rec>).find(
            (a) => a["code"] === "back_to_profile",
          ),
        );
      expect(yield* backOf()).toBeUndefined();
      // 720p's next version reads 480, and the entry's task, retried, moves to it.
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "profile", key: "builtin.720p" },
            patch: { choices: { "quality.height": 480 } },
          },
        ],
      });
      yield* restarted(h, entry);
      const back = (yield* backOf())!;
      expect(back["changes"]).toMatchObject([
        { choice: "quality.height", before: { value: 480 }, after: 720 },
      ]);
      expect((yield* send(h, back))["results"][0]["outcome"]).toBe("changed");
      expect(
        (yield* h.call("get", { ref: { _tag: "add", key } }))["spec"]["choices"],
      ).toBeUndefined();
    }),
);

it.effect(
  "an add of several links offers no Back once every task that has not ended has started, as none can take the row",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key } = yield* h.add({
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        profile: "builtin.720p",
        choices: { "quality.height": 1080 },
      });
      const offered = () =>
        Effect.map(h.call("get", { ref: { _tag: "add", key } }), (a) => a["profileActions"]);
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      expect(yield* offered()).toHaveLength(1);
      // The other one is cancelled, so the one that has started is all that reads it.
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "task", where: { add: [key], state: ["queued"] } },
            patch: { want: "cancelled" },
          },
        ],
      });
      expect(yield* offered()).toBeUndefined();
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

// A re-pasted link shows the unended tasks for its item: those that know
// it by its key, and those whose link names it while they wait on a probe.
it.effect("plans a link with the unended tasks for its item, probed or not", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const first = yield* h.add();
    const second = yield* h.add();
    const c = yield* Queue.take(h.probes);
    yield* c.end({
      _tag: "done",
      value: {
        item: { site: "fake.test", id: "/one" },
        offer: separate,
        fetchData: {
          downloader: "fake",
          version: "1",
          route: "direct",
          identity: "anonymous",
          who: "[]",
          link: separate.link,
          data: null,
        },
      },
    });
    yield* h.until(c.step.task, (r) => r["item"] !== undefined);
    const p = yield* h.call("plan", {
      of: { _tag: "links", inputs: [{ _tag: "link", url: "https://fake.test/one" }] },
    });
    expect(p["planned"][0]["input"]["item"]["tasks"]).toEqual([first.id, second.id]);
  }),
);

// A plan says what a task still needs, a sign-in among it.
it.effect(
  "plans a task waiting for a sign-in, or one whose offer needed a sign-in its site no longer has, as needing that sign-in",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const needsOf = (id: string) =>
        Effect.map(
          h.tasks.preview(
            {
              _tag: "edit",
              items: [
                { ref: { _tag: "task", id }, patch: {}, checked: { invalid: {}, notBuilt: [] } },
              ],
            },
            h.session,
          ),
          (p) =>
            ((p.planned[0] as Rec)["needs"] as ReadonlyArray<Rec>).map((n) => ({
              code: n["code"],
              ...(n["params"] === undefined ? {} : { params: n["params"] }),
            })),
        );
      // Its offer needed a sign-in, which the site doesn't have.
      const gated = (yield* h.add()).id;
      h.fetchHolds.next = toolHold;
      yield* h.probe({ ...separate, signInNeeded: true });
      for (;;) {
        const o = yield* Queue.take(h.offered);
        if (o.step.task === gated && o.step.kind === "fetch") break;
      }
      expect(yield* needsOf(gated)).toEqual([{ code: "sign_in", params: { site: "fake" } }]);
      expect((yield* h.record(gated))["offer"]).toMatchObject({ signInNeeded: true });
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
      expect(yield* needsOf(gated)).toEqual([]);
      // Signed out again, it needs one; ended, it needs nothing.
      yield* h.signIns.write(
        "fake",
        { push: { source: "explore", cookies: [] } },
        undefined,
        false,
        () => ({}),
        true,
      );
      expect(yield* needsOf(gated)).toEqual([{ code: "sign_in", params: { site: "fake" } }]);
      yield* h.write(gated, { want: "cancelled" });
      expect(yield* needsOf(gated)).toEqual([]);
      // A probe waiting for a sign-in, whatever its offer will say.
      h.probeHolds.next = {
        code: "sign_in",
        params: { site: "fake.test", why: "unknown", tried: [] },
        since: 0,
        keys: ["signin:fake.test"],
        startNow: false,
        tryNow: false,
      };
      const waiting = (yield* h.add()).id;
      for (;;) {
        const o = yield* Queue.take(h.offered);
        if (o.step.task === waiting && o.tag === "hold") break;
      }
      expect(yield* needsOf(waiting)).toEqual([
        { code: "probe" },
        { code: "sign_in", params: { site: "fake.test" } },
      ]);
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

it.effect(
  "a task's offer carries the item's length and its chapters, each ending where the next starts or the item ends, and no chapters without a length",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const timelineOf = (o: Partial<Offer>, item: string) =>
        Effect.gen(function* () {
          const { id } = yield* interactive(h);
          yield* h.probe({ ...separate, ...o }, "fake", item);
          const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
          const offer = asked["offer"] as Rec;
          return { duration: offer["duration"], chapters: offer["chapters"] };
        });
      expect(
        yield* timelineOf(
          {
            duration: 600_000,
            chapters: [
              { start: 0, title: "Intro" },
              { start: 60_000, end: 90_000, title: "" },
              { start: 90_000, end: 700_000, title: "Outro" },
              { start: 700_000, title: "Past the end" },
            ],
          },
          "timed",
        ),
      ).toEqual({
        duration: 600_000,
        chapters: [
          { start: 0, end: 60_000, title: "Intro" },
          { start: 60_000, end: 90_000 },
          { start: 90_000, end: 600_000, title: "Outro" },
        ],
      });
      expect(
        yield* timelineOf({ chapters: [{ start: 0, end: 60_000, title: "Intro" }] }, "untimed"),
      ).toEqual({ duration: undefined, chapters: undefined });
      expect(
        yield* timelineOf(
          { duration: 60_000, chapters: [{ start: 70_000, title: "Late" }] },
          "late",
        ),
      ).toEqual({ duration: 60_000, chapters: undefined });
      expect(
        yield* timelineOf({ duration: 0, chapters: [{ start: 0, title: "Intro" }] }, "zero"),
      ).toEqual({ duration: undefined, chapters: undefined });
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

// Bug: an item of the generic site is known by its link's path, which
// names showed whole, as `clip [_media_clip.mp4].mp4`.
it.effect("names an item of the generic site by its link's last path segment", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    const c = yield* Queue.take(h.probes);
    yield* c.end({
      _tag: "done",
      value: {
        item: { site: "fake.test", id: "/media/clip.mp4?x=1" },
        offer: { ...separate, catalog: { title: "clip" } },
        fetchData: {
          downloader: "fake",
          version: "1",
          route: "direct",
          identity: "anonymous",
          who: "[]",
          link: separate.link,
          data: null,
        },
      },
    });
    yield* Queue.take(h.fetches);
    const p = yield* h.tasks.preview(
      {
        _tag: "edit",
        items: [{ ref: { _tag: "task", id }, patch: {}, checked: { invalid: {}, notBuilt: [] } }],
      },
      h.session,
    );
    expect((p.planned[0] as Rec)["names"][0]["path"]).toBe(
      path.join(h.homes.downloads, "clip [clip].mp4"),
    );
  }),
);

// Bug: a folder written as a root with no drive (`/tmp/x`), which the
// contract takes on every OS, made the plan's answer a path its own schema
// refuses on Windows (`\tmp\x\…`), so every plan over the profile failed.
it.effect("plans a folder written as a root with no drive on the computer it is planned on", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const p = yield* h.tasks.preview(
      {
        _tag: "edit",
        items: [
          {
            ref: { _tag: "profile", key: "builtin.tv_1080p" },
            patch: { choices: { folder: "/tmp/arroxy-audio" } },
            checked: { invalid: {}, notBuilt: [] },
          },
        ],
      },
      h.session,
    );
    expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
    const planned = p.planned[0] as Rec;
    const drive = process.platform === "win32" ? /^[A-Za-z]:/ : /^\//;
    expect(planned["folder"]["path"]).toMatch(drive);
    expect(planned["names"][0]["path"]).toMatch(drive);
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

it.effect("plans a draft's subtitles over a sample with a track in each language it asks", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const p = yield* h.tasks.preview(
      {
        _tag: "edit",
        items: [
          {
            ref: { _tag: "defaults" },
            patch: { choices: { "extras.subtitles": true, "subtitles.languages": ["de"] } },
            checked: { invalid: {}, notBuilt: [] },
          },
        ],
      },
      h.session,
    );
    const planned = p.planned[0] as Rec;
    expect(planned["notices"]).toEqual([]);
    expect((planned["picks"] as ReadonlyArray<Rec>).map((x) => x["kind"])).toContain("subtitle");
  }),
);

it.effect(
  "plans a draft of the defaults over a sample item, whose name shows the item's id as present",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const p = yield* h.tasks.preview(
        {
          _tag: "edit",
          items: [
            {
              ref: { _tag: "defaults" },
              patch: { choices: { "names.item": "{title} [{id}]" } },
              checked: { invalid: {}, notBuilt: [] },
            },
          ],
        },
        h.session,
      );
      const segments = (p.planned[0] as Rec)["names"][0]["segments"] as ReadonlyArray<Rec>;
      expect(segments.find((g) => g["field"] === "id")).toMatchObject({
        state: "present",
        text: expect.stringMatching(/\S/),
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
  "offers Save as new and Update from an add draft that sets choices, each naming the profile, with its change list, the folder left out, and neither when nothing differs",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const draft = {
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
        profile: "builtin.720p",
        choices: { "quality.frameRate": 30, folder: "/once" },
      };
      const p = yield* h.tasks.preview(
        { _tag: "add", draft, checked: { invalid: {}, notBuilt: [] } },
        h.session,
      );
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      const planned = p.planned[0] as Rec;
      expect(planned["profile"]).toMatchObject({ key: "builtin.720p" });
      const acts = planned["actions"] as ReadonlyArray<Rec>;
      expect(acts.map((a) => a["code"])).toEqual([
        "save_as_profile",
        "update_profile",
        "make_default",
      ]);
      for (const a of acts.filter((x) => x["code"] !== "make_default"))
        expect(a["params"]).toEqual({ profile: "builtin.720p" });
      // 720p sets no frame rate, so the draft's is a change from Automatic.
      const rows = [
        { choice: "quality.frameRate", before: { value: "any", source: "automatic" }, after: 30 },
        {
          choice: "folder",
          before: { value: "downloads", source: "automatic" },
          after: "/once",
          leftOut: true,
        },
      ];
      for (const a of acts) expect(a["changes"]).toEqual(rows);
      const review = [
        { choice: "quality.frameRate", before: "any", after: 30 },
        { choice: "folder", before: "downloads", after: "/once" },
      ];
      expect(acts[0]!["call"]["batch"][0]).toEqual({
        ref: { _tag: "profile" },
        patch: {
          copyOf: { add: { _tag: "add", ...draft, pin: planned["pin"] }, omit: ["folder"] },
          name: "720p video (edited)",
        },
        review,
      });
      expect(acts[0]!["slots"]).toEqual([
        { at: ["batch", 0, "patch", "copyOf", "omit"], need: "omit" },
        {
          at: ["batch", 0, "patch", "name"],
          need: "name",
          suggested: {
            code: "profile_edited",
            params: { profile: "builtin.720p" },
            message: "720p video (edited)",
          },
        },
      ]);
      expect(acts[1]!["params"]).toEqual({ profile: "builtin.720p" });
      // Update writes onto the profile as it is now, so it names no revision.
      expect(acts[1]!["call"]["batch"]).toEqual([
        {
          ref: { _tag: "profile", key: "builtin.720p" },
          patch: {
            copyOf: { add: { _tag: "add", ...draft, pin: planned["pin"] }, omit: ["folder"] },
          },
          review,
        },
      ]);
      expect(acts[1]!["slots"]).toEqual([
        { at: ["batch", 0, "patch", "copyOf", "omit"], need: "omit" },
      ]);
      // A draft whose own values are the profile's offers neither of them, nor
      // Make this your default, whose row the profile sets.
      const same = yield* h.tasks.preview(
        {
          _tag: "add",
          draft: { ...draft, choices: { "quality.height": 720 } },
          checked: { invalid: {}, notBuilt: [] },
        },
        h.session,
      );
      expect(
        ((same.planned[0] as Rec)["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]),
      ).toEqual([]);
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

it.effect(
  "get offers Update against the profile as it is now, and Save as new against the profile as the task read it, both over the defaults as they are now, and neither when nothing differs",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        profile: "builtin.720p",
        choices: { "quality.frameRate": 30 },
      });
      yield* h.probe(separate);
      const offers = (r: Rec) =>
        ((r["profileActions"] ?? []) as ReadonlyArray<Rec>)
          .filter((a) => a["code"] !== "back_to_profile")
          .map((a) => [a["code"], a["changes"]]);
      const row = {
        choice: "quality.frameRate",
        before: { value: "any", source: "automatic" },
        after: 30,
      };
      expect(offers(yield* h.call("get", { ref: { _tag: "task", id } }))).toEqual([
        ["save_as_profile", [row]],
        ["update_profile", [row]],
        ["make_default", [row]],
      ]);
      // The user's defaults now give 30 fps: nothing differs from either.
      const defaults = (v: number | null) =>
        h.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices: { "quality.frameRate": v } } }],
        });
      yield* defaults(30);
      expect(yield* h.call("get", { ref: { _tag: "task", id } })).not.toHaveProperty(
        "profileActions",
      );
      yield* defaults(null);
      const found = yield* h.call("find", { of: { _tag: "task", where: {} } });
      expect(found["records"][0]).not.toHaveProperty("profileActions");
      // 720p now sets 30 fps too: nothing to update, while the version
      // the task reads still lacks it; and Make this your default isn't offered
      // for it, since the profile that sets it keeps it whatever your defaults
      // say.
      yield* h.call("edit", {
        batch: [
          {
            ref: { _tag: "profile", key: "builtin.720p" },
            patch: { choices: { "quality.frameRate": 30 } },
          },
        ],
      });
      expect(offers(yield* h.call("get", { ref: { _tag: "task", id } }))).toEqual([
        ["save_as_profile", [row]],
      ]);
    }),
);

// ---- Through the front: routing and the contract's strict encoding.

it.effect("serves and edits profiles, the defaults, settings and devices", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const tv = yield* h.call("get", { ref: { _tag: "profile", key: "builtin.tv_1080p" } });
    expect(tv).toMatchObject({ _tag: "profile", builtIn: "tv_1080p", state: "active" });
    const page = yield* h.call("find", { of: { _tag: "profile", where: {} } });
    expect(page["records"].map((r: Rec) => r["ref"]["key"])).toContain("builtin.audio");
    expect(page["total"]).toBe((yield* h.settings.profileKeys()).length);
    const route = yield* h.call("get", { ref: { _tag: "setting", key: "route" } });
    expect(route).toMatchObject({ _tag: "setting", shipped: { _tag: "system" } });
    const all = yield* h.call("find", { of: { _tag: "defaults", where: {} } });
    // The global defaults and each library type's, each named by its ref, so
    // a client can tell them apart and edit one.
    expect(all["records"].map((r: Rec) => r["ref"]["libraryType"] ?? "global").sort()).toEqual(
      ["global", ...libraryTypes].sort(),
    );
    const music = yield* h.call("get", { ref: { _tag: "defaults", libraryType: "music" } });
    expect(music["ref"]).toEqual({ _tag: "defaults", libraryType: "music" });
    const edited = yield* h.call("edit", {
      batch: [
        { ref: { _tag: "device", id: h.device }, patch: { activeProfile: "builtin.720p" } },
        {
          ref: { _tag: "defaults" },
          patch: { choices: { folder: "/media", "extras.transcript": true } },
        },
      ],
    });
    expect(edited["results"].map((r: Rec) => r["outcome"])).toEqual(["changed", "changed"]);
    expect(edited["results"][1]["skipped"]).toEqual([
      expect.objectContaining({
        code: "not_built",
        path: ["patch", "choices", "extras.transcript"],
      }),
    ]);
    const dev = yield* h.call("get", { ref: { _tag: "device", id: h.device } });
    expect(dev["spec"]["activeProfile"]).toBe("builtin.720p");
    // A profile made with a choice this core doesn't act on: the skip names
    // the profile it made.
    const made = (yield* h.call("edit", {
      batch: [
        {
          ref: { _tag: "profile" },
          patch: { name: "Talks", choices: { "extras.transcript": true } },
        },
      ],
    }))["results"][0];
    expect(made["outcome"]).toBe("created");
    expect(made["skipped"]).toEqual([
      expect.objectContaining({
        code: "not_built",
        path: ["patch", "choices", "extras.transcript"],
        of: made["ref"],
      }),
    ]);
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
  "Duplicate copies a profile's current choices, its built-in's own and its asks, into a new profile after it, named at its slot",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ref = { _tag: "profile", key: "builtin.tv_1080p" };
      yield* h.call("edit", {
        batch: [
          {
            ref,
            patch: {
              choices: { "quality.frameRate": 30, kind: "ask", "container.video": "inherit" },
            },
          },
        ],
      });
      const tv = yield* h.call("get", { ref });
      const dup = (tv["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "duplicate_profile",
      )!;
      // The name a client words: the core's suggestion, in English at the slot.
      expect(dup["slots"]).toEqual([
        expect.objectContaining({
          need: "name",
          suggested: expect.objectContaining({
            code: "profile_copy",
            params: { profile: "builtin.tv_1080p" },
          }),
        }),
      ]);
      // A client writes the person's name at the slot and sends the rest unread.
      const at = dup["slots"][0]["at"] as ReadonlyArray<string | number>;
      const { method, payload } = forward(dup["call"], [{ at, value: "Bedroom TV" }]);
      const made = yield* h.call(method, payload);
      expect(made["results"][0]["outcome"]).toBe("created");
      const key = made["results"][0]["ref"]["key"];
      const copy = yield* h.call("get", { ref: { _tag: "profile", key } });
      const values = (l: Rec) =>
        Object.fromEntries(Object.entries(l).map(([k, v]) => [k, (v as Rec)["value"]]));
      // `inherit` copies as nothing: the copy has no built-in to inherit from,
      // so the layers below give that choice in both.
      const { "container.video": _, ...given } = values(tv["layer"]);
      expect(values(copy["layer"])).toEqual(given);
      expect(values(copy["layer"])).toMatchObject({ "quality.frameRate": 30, kind: "ask" });
      expect(copy["spec"]["choices"]).not.toHaveProperty("container.video");
      expect(copy["builtIn"]).toBeUndefined();
      expect(copy["spec"]["name"]).toBe("Bedroom TV");
      // Left as the core wrote it, the slot holds the English suggestion.
      expect(at.reduce((o: Rec, k) => o[k], dup["call"])).toBe("1080p for TVs (copy)");
      const order = (yield* h.call("find", { of: { _tag: "profile", where: {} } }))["records"].map(
        (r: Rec) => r["ref"]["key"],
      );
      expect(order[order.indexOf("builtin.tv_1080p") + 1]).toBe(key);
    }),
);

it.effect(
  "finds sign-ins by state and source, every site the rules know and each one beyond them a sign-in was written for",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const cookie = (domain: string, name = "sid") => ({ name, value: "v", domain, path: "/" });
      const file = path.join(h.dir, "cookies.txt");
      fs.writeFileSync(file, cookiesTxt([cookie(".youtube.com", "SID")]));
      yield* h.call("edit", {
        batch: [
          { ref: { _tag: "setting", key: "cookies_file" }, patch: { value: file } },
          // Two sites no rule names: one pushed, one only given a mode.
          {
            ref: { _tag: "signin", site: "example.org" },
            patch: { push: { source: "explore", cookies: [cookie(".example.org")] } },
          },
          { ref: { _tag: "signin", site: "example.net" }, patch: { mode: "off" } },
        ],
      });
      const sites = (where: Rec) =>
        Effect.map(h.call("find", { of: { _tag: "signin", where } }), (page) =>
          (page["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["site"]),
        );
      expect(yield* sites({})).toEqual(
        expect.arrayContaining(["youtube", "fixture", "example.org", "example.net"]),
      );
      expect(yield* sites({ state: ["signed_in"] })).toEqual(["youtube", "example.org"]);
      expect(yield* sites({ source: ["explore"] })).toEqual(["example.org"]);
      expect(yield* sites({ source: ["file"] })).toEqual(["youtube"]);
      const none = yield* sites({ state: ["none"] });
      expect(none).toEqual(expect.arrayContaining(["fixture", "example.net"]));
      expect(none).not.toContain("youtube");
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
        ].sort(),
      );
      const music = schema["shipped"].find((s: Rec) => s["libraryType"] === "music");
      expect(music["choices"]["kind"]).toBe("audio");
      // What an edit skips `not_built` is listed as such, so a client can say so first.
      const edited = yield* h.call("edit", {
        batch: [{ ref: { _tag: "defaults" }, patch: { choices: { "extras.transcript": true } } }],
      });
      expect(edited["results"][0]["skipped"][0]).toMatchObject({
        code: "not_built",
        path: ["patch", "choices", "extras.transcript"],
      });
      expect(schema["notBuilt"]["choices"]).toContain("extras.transcript");
      expect(schema["codes"]).toContainEqual(
        expect.objectContaining({ kind: "action", code: "cancel" }),
      );
    }),
);

// A profile's editor narrows to its kind from the schema alone, never from
// a table of its own.
it.effect(
  "serves, for each kind a profile can name, the choices that can act on what it makes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const schema = yield* h.call("get", { ref: { _tag: "schema" } });
      const uses = new Map(
        (schema["uses"] as ReadonlyArray<Rec>).map((u) => [u["kind"], u["choices"] as string[]]),
      );
      expect([...uses.keys()].sort()).toEqual(
        ["audio", "documents", "images", "picture", "subtitles", "video"].sort(),
      );
      expect(uses.get("video")).toEqual(
        expect.arrayContaining(["quality.height", "quality.sound"]),
      );
      expect(uses.get("audio")).toContain("quality.sound");
      expect(uses.get("audio")).not.toContain("quality.height");
      expect(uses.get("documents")).not.toContain("quality.sound");
      expect(uses.get("documents")).toContain("folder");
    }),
);

// A client's Save to offers the core's own folders, not its device's.
it.effect(
  "serves its computer's usual folders by name, each with its path there, and a folder named by one downloads into it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const schema = yield* h.call("get", { ref: { _tag: "schema" } });
      // In no order the contract promises.
      expect(schema["places"]).toHaveLength(6);
      expect(schema["places"]).toEqual(
        expect.arrayContaining([
          { place: "downloads", path: h.homes.downloads },
          { place: "music", path: h.homes.music },
          { place: "videos", path: h.homes.videos },
          { place: "pictures", path: h.homes.pictures },
          { place: "documents", path: h.homes.documents },
          { place: "desktop", path: h.homes.desktop },
        ]),
      );
      yield* h.add({ choices: { folder: "videos/Talks" } });
      yield* h.probed(yield* Queue.take(h.probes), separate);
      const f = yield* Queue.take(h.fetches);
      expect(path.dirname(f.work)).toBe(path.join(h.homes.videos, "Talks"));
    }),
);

// A client that can't take a whole record, which can pass the MCP adapter's
// size, asks for a part of a field by its dotted path.
it.effect(
  "find answers a part of a field named by a dotted path, keyed by that path, and leaves out a part the record doesn't have",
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

// A client asks for the names alone, not the whole contract, and
// words a `site`, `tool` or `engine` param with them; Explore's Home opens
// a site at its home.
it.effect(
  "serves its sites' names and homes, and its tools' and own engines' names, on their own",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const page = yield* h.call("find", {
        of: { _tag: "schema" },
        fields: ["sites", "tools", "engines"],
      });
      const [names] = page["projected"] as [Rec];
      expect(Object.keys(names["fields"]).sort()).toEqual(["engines", "sites", "tools"]);
      expect(names["fields"]["engines"]).toEqual(
        expect.arrayContaining([
          { engine: "arroxy", name: "Arroxy" },
          { engine: "share", name: "Arroxy" },
          { engine: "thumbnails", name: "Arroxy" },
        ]),
      );
      expect(names["fields"]["sites"]).toEqual(
        expect.arrayContaining([
          { site: "youtube", name: "YouTube", home: "https://youtube.com/" },
          // No person visits SponsorBlock's API.
          { site: "sponsorblock", name: "SponsorBlock" },
          { site: "fixture", name: "Fixture site", home: "https://fixture.test/" },
        ]),
      );
      expect(names["fields"]["tools"]).toContainEqual({
        tool: "bgutils",
        name: "BgUtils",
        about: "Makes the site proofs YouTube asks for",
      });
      expect(names["fields"]["tools"]).toContainEqual(
        expect.objectContaining({ tool: "ffmpeg", name: "FFmpeg" }),
      );
    }),
);

// A client words a sign-in source a newer core adds by the core's own message,
// asked for beside the names, without the whole catalog.
it.effect(
  "serves the sign-in sources, in the order a client lists them, each with its message, on their own",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const page = yield* h.call("find", { of: { _tag: "schema" }, fields: ["enums"] });
      const [schema] = page["projected"] as [Rec];
      expect(schema["fields"]).toEqual({
        enums: [
          {
            enum: "SignInMode",
            values: [
              { value: "auto", message: "The best source with a working sign-in" },
              { value: "explore", message: "Explore, the desktop app's browser" },
              {
                value: "file",
                message: "The cookies.txt file the `cookies_file` setting names, never rewritten",
              },
              { value: "browser", message: "The local browser the `browser` setting names" },
              { value: "off", message: "Never signed in" },
            ],
          },
        ],
      });
    }),
);

// Explore's Home offers these past the sites a person downloads from,
// matching the two by key, so each is keyed as a link at its host is: a
// site with a rule by the rule's key, which it keeps its place under once
// it gains one, and one without by its host, with a name for people.
it.effect(
  "serves the popular sites on their own, in order, each keyed as a link at its host is, with its name and home",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const page = yield* h.call("find", { of: { _tag: "schema" }, fields: ["popular"] });
      const [schema] = page["projected"] as [Rec];
      expect(schema["fields"]).toEqual({
        popular: [
          { site: "youtube", name: "YouTube", home: "https://youtube.com/" },
          { site: "tiktok", name: "TikTok", home: "https://tiktok.com/" },
          { site: "instagram", name: "Instagram", home: "https://instagram.com/" },
          { site: "x", name: "X", home: "https://x.com/" },
          { site: "reddit", name: "Reddit", home: "https://reddit.com/" },
          { site: "soundcloud", name: "SoundCloud", home: "https://soundcloud.com/" },
          { site: "bandcamp", name: "Bandcamp", home: "https://bandcamp.com/" },
          { site: "vimeo", name: "Vimeo", home: "https://vimeo.com/" },
        ],
      });
    }),
);

// Make this your default on a profile's row, sent as a client sends its
// call, moves the value to your defaults and out of the profile, and offers
// no Undo, which would leave the value in neither.
it.effect(
  "Make this your default on a profile's row, sent through edit, moves its value from the profile to your defaults with no Undo",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile", key: "mine" },
          patch: {
            new: true,
            name: "Mine",
            choices: { folder: "~/V", "quality.height": 720 },
          },
        },
      ]);
      const profile = { _tag: "profile", key: "mine" };
      const rec = yield* h.call("get", { ref: profile });
      const act = (rec["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "make_default" && a["params"]?.["choice"] === "folder",
      )!;
      const { _tag: _edit, ...call } = act["call"] as Rec;
      const r = yield* h.call("edit", call);
      expect(
        (r["results"] as ReadonlyArray<Rec>).flatMap((x) =>
          ((x["actions"] ?? []) as ReadonlyArray<Rec>).map((a) => a["code"]),
        ),
      ).not.toContain("undo");
      expect((yield* h.call("get", { ref: profile }))["spec"]["choices"]).toEqual({
        "quality.height": 720,
      });
      expect(
        (yield* h.call("get", { ref: { _tag: "defaults" } }))["spec"]["choices"],
      ).toMatchObject({ folder: "~/V" });
    }),
);

it.effect("adds with the device's profile, reporting it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const r = yield* h.call("add", {
      inputs: [{ _tag: "link", url: "https://fake.test/one" }],
      profile: "builtin.1080p",
      pin: 0,
    });
    expect(r["profile"]).toEqual({ key: "builtin.1080p", version: 0, state: "active" });
    const missing = yield* h.call("add", {
      inputs: [{ _tag: "link", url: "https://fake.test/one" }],
      profile: "nope",
    });
    expect(missing).toMatchObject({
      outcome: "refused",
      skipped: [{ code: "not_found", path: ["profile"] }],
    });
  }),
);

// A link at a site the manifest refuses makes no task: an add skips
// it, and both its skip and its plan say Arroxy doesn't download from that
// site, with no reason.
it.effect("an add skips a link the manifest refuses, and its skip and its plan name the site", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    h.refusing.add("refused.test");
    const inputs = [
      { _tag: "link", url: "https://refused.test/film" },
      { _tag: "link", url: "https://fake.test/one" },
    ];
    const r = yield* h.call("add", { inputs });
    expect(r["tasks"]).toHaveLength(1);
    const refused = {
      code: "site_refused",
      params: { site: "refused.test" },
      message: "Arroxy doesn't download from refused.test",
    };
    expect(r["skipped"]).toMatchObject([
      {
        code: "ignored_input",
        params: { reason: { code: refused.code, params: refused.params } },
        message: refused.message,
        path: ["inputs", 0],
      },
    ]);
    const p = yield* h.call("plan", { of: { _tag: "links", inputs } });
    expect(p["planned"][0]["input"]["ignored"]).toEqual(refused);
  }),
);

// A client offers a link's adds as the core composes them, so every
// client offers the same ones; a video in a list offers the video and the
// list, each said outright, whatever the profile says of lists, and each
// add is the plan's draft for that link alone.
it.effect(
  "offers a link in a list its video alone and its list by kind, Choose first and Add paused, each added as offered under the draft's profile; a link to one video a plain Download; and a link no downloader takes nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Under `ask`, only what an add says outright decides item or list.
      yield* h.defaults({ itemOrList: "ask" });
      const mix = "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ";
      const inputs = [
        { _tag: "link", url: mix },
        { _tag: "link", url: "ftp://example.com/talk.mp4" },
        { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" },
      ];
      const p = yield* h.call("plan", { of: { _tag: "links", inputs } });
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      expect(p["planned"][1]["input"]["actions"]).toEqual([]);
      const codes = (q: Rec, i: number) =>
        (q["planned"][i]["input"]["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
      expect(codes(p, 2)).toEqual(["download", "download_ask", "download_paused"]);
      const drafted = yield* h.call("plan", {
        of: { _tag: "add", inputs: [inputs[0]], profile: "builtin.audio" },
      });
      expect(codes(drafted, 0)).toEqual([
        "download_item",
        "download_list",
        "download_ask",
        "download_paused",
      ]);
      const offered = drafted["planned"][0]["input"]["actions"] as ReadonlyArray<Rec>;
      expect(offered[1]).toMatchObject({ params: { kind: "mix" }, message: "Download the mix" });
      const added = (code: string) =>
        Effect.gen(function* () {
          const { _tag, ...payload } = offered.find((a) => a["code"] === code)!["call"];
          const r = yield* h.call("add", payload);
          const add = yield* h.tasks.addRecord(r["add"]["key"]);
          expect(add?.spec.profile).toBe("builtin.audio");
          return { add, task: yield* h.record(r["tasks"][0]["ref"]["id"]) };
        });
      expect((yield* added("download_item")).task["resolved"]["itemOrList"].value).toBe("item");
      expect((yield* added("download_list")).task["resolved"]["itemOrList"].value).toBe("list");
      expect((yield* added("download_ask")).add?.spec.choices).toMatchObject({ "*": "ask" });
      expect((yield* added("download_paused")).add?.want).toBe("paused");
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

// An add makes a task of each input it can and reports the rest by
// input with the core's reason, so a paste's box keeps them; a repeat names
// the task that makes its download.
it.effect(
  "every add reports each input it leaves out, by input, with its reason: a refused scheme, a link no downloader takes, a repeat naming the earlier input's task; its outcome partial",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.untaken.add("untaken.test");
      const video = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const ftp = { _tag: "link", url: "ftp://example.com/talk.mp4" };
      const untaken = { _tag: "link", url: "https://untaken.test/talk" };
      const r = yield* h.call("add", { inputs: [video, ftp, video, untaken] });
      expect(Result.isSuccess(decodeStrict(AddReport, r))).toBe(true);
      expect(r["outcome"]).toBe("partial");
      const tasks = r["tasks"] as ReadonlyArray<Rec>;
      expect(tasks.map((t) => t["input"])).toEqual([0]);
      const skipped = r["skipped"] as ReadonlyArray<Rec>;
      expect(skipped.map((s) => [s["path"], s["code"], s["params"]])).toEqual([
        [
          ["inputs", 1],
          "ignored_input",
          { reason: { code: "unsupported_scheme", params: { scheme: "ftp" } } },
        ],
        [["inputs", 2], "repeat", { of: 0 }],
        [["inputs", 3], "ignored_input", { reason: { code: "not_taken" } }],
      ]);
      expect(skipped[1]!["of"]).toEqual(tasks[0]!["ref"]);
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
      const paged = yield* h.call("add", { inputs, page: { limit: 10 } });
      expect(Result.isSuccess(decodeStrict(AddReport, paged))).toBe(true);
      const grouped = paged["skipped"] as ReadonlyArray<Rec>;
      expect(grouped.map((s) => [s["code"], s["path"], s["inputs"], s["count"]])).toEqual([
        ["ignored_input", ["inputs", 1], [1, 3], 1],
        ["repeat", ["inputs", 2], [2, 4], 1],
        ["ignored_input", ["inputs", 5], undefined, 1],
      ]);
      expect(grouped[1]!["of"]).toEqual(paged["tasks"][0]["ref"]);

      const plain = yield* setup;
      plain.untaken.add("untaken.test");
      const whole = yield* plain.call("add", { inputs });
      const each = whole["skipped"] as ReadonlyArray<Rec>;
      expect(each.map((s) => s["path"][1])).toEqual([1, 2, 3, 4, 5]);
      expect(each.some((s) => s["inputs"] !== undefined)).toBe(false);
    }),
);

// A new paste replaces the one still waiting, so links already waiting
// there are looked up afresh, never refused as repeats of that paste.
it.effect(
  "a Look up of links already waiting in its device's paste is offered and makes its own task, the waiting one going, the plan showing only a repeat of its own earlier input; another device's paste stays",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const video = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const plan = (inputs: ReadonlyArray<Rec>) =>
        Effect.gen(function* () {
          const p = yield* h.call("plan", { of: { _tag: "links", inputs } });
          expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
          return p;
        });
      const { _tag, ...payload } = ((yield* plan([video]))["actions"] as ReadonlyArray<Rec>)[0]![
        "call"
      ];
      const waiting = (yield* h.call("add", payload))["tasks"][0]["ref"];
      const phone = (yield* h.callFromPhone("add", payload))["tasks"][0]["ref"];
      const again = yield* plan([video, video]);
      expect((again["planned"] as ReadonlyArray<Rec>).map((x) => x["input"]["repeatOf"])).toEqual([
        undefined,
        0,
      ]);
      const look = (again["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === "look_up");
      const { _tag: _again, ...twice } = look!["call"];
      const r = yield* h.call("add", twice);
      expect(Result.isSuccess(decodeStrict(AddReport, r))).toBe(true);
      expect([r["outcome"], r["tasks"].length]).toEqual(["partial", 1]);
      expect(r["tasks"][0]["ref"]["id"]).not.toBe(waiting.id);
      expect(yield* h.tasks.taskRecord(waiting.id, false)).toBeUndefined();
      expect(yield* h.tasks.taskRecord(phone.id, false)).toBeDefined();
    }),
);

// `plan` shows what an add of its links would skip, the same way.
it.effect(
  "plans a link no downloader takes as left out, not taken, never as a repeat of an earlier one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.untaken.add("untaken.test");
      const untaken = { _tag: "link", url: "https://untaken.test/talk" };
      const p = yield* h.call("plan", { of: { _tag: "links", inputs: [untaken, untaken] } });
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      const inputs = (p["planned"] as ReadonlyArray<Rec>).map((x) => x["input"] as Rec);
      for (const ip of inputs) {
        expect(ip["ignored"]).toMatchObject({ code: "not_taken" });
        expect([ip["taken"], ip["repeatOf"]]).toEqual([false, undefined]);
      }
    }),
);

// Several links and `arroxy add --from` leave out the links no known site
// claims; the core marks them, so every client starts from the same ones.
it.effect(
  "plans a link no known site claims as unclaimed, the generic site's for its host, an address or a one-word host included, and a known site's link not, on any of its hosts, nor a magnet link, BitTorrent's; a light plan says the same of each link with no plan per link, and offers the same Look up",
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

// A paste's links are one look-up add, which asks item or list
// where a link names both, made of what the plan offers.
it.effect(
  "offers a paste's links one Look up, an add of every link and no file, a link naming both taking its list unasked; a paste of links no downloader takes offers none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.untaken.add("untaken.test");
      const video = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const mix = {
        _tag: "link",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ",
      };
      const ftp = { _tag: "link", url: "ftp://example.com/talk.mp4" };
      const untaken = { _tag: "link", url: "https://untaken.test/talk" };
      const file = { _tag: "file", path: path.join(os.tmpdir(), "talk.mp4") };
      const p = yield* h.call("plan", {
        of: { _tag: "links", inputs: [mix, ftp, file, video, video, untaken] },
      });
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      const [look] = p["actions"] as ReadonlyArray<Rec>;
      expect([(p["actions"] as ReadonlyArray<Rec>).length, look!["code"]]).toEqual([1, "look_up"]);
      const { _tag, ...payload } = look!["call"];
      const links = [mix, ftp, video, video, untaken];
      expect(payload["inputs"]).toEqual(links);
      const r = yield* h.call("add", payload);
      const add = yield* h.tasks.addRecord(r["add"]["key"]);
      expect(add?.spec.inputs).toEqual(links);
      expect(add?.facts).toEqual({ lookUp: true });
      // The look-up lists the list, its video one action away.
      const both = yield* h.record(r["tasks"][0]["ref"]["id"]);
      const asks = (x: Rec) =>
        ((x["state"]["question"]?.["prompts"] ?? []) as ReadonlyArray<Rec>).map((q) => q["choice"]);
      expect(both["resolved"]["itemOrList"].value).toBe("list");
      expect(asks(both)).not.toContain("itemOrList");
      const none = yield* h.call("plan", { of: { _tag: "links", inputs: [ftp, untaken] } });
      expect(none["actions"]).toBeUndefined();
    }),
);

// Files on disk are inputs no core of this release builds: an add refuses them whole, and so
// does the plan of that add, never a plan of what the add won't make.
it.effect(
  "an add and the plan of an add naming a file on disk are both refused as a file not built, at that input",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const file = { _tag: "file", path: path.join(os.tmpdir(), "talk.mp4") };
      for (const [method, payload, path_] of [
        ["add", { inputs: [link, file] }, ["inputs", 1]],
        ["plan", { of: { _tag: "add", inputs: [link, file] } }, ["of", "inputs", 1]],
      ] as const) {
        expect(yield* Effect.flip(h.call(method, payload as never))).toMatchObject({
          _tag: "not_built",
          problems: [{ path: path_, code: "file_not_built" }],
        });
      }
    }),
);

// The look-up's own defaults (an ask, a list for a link naming both) are the
// core's, so the add stores only what the client set.
it.effect(
  "an add made through the look-up action stores the bar's choices exactly, a bar's own itemOrList: list included",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const mix = {
        _tag: "link",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ",
      };
      const choices = { folder: "~/Videos", itemOrList: "list" };
      const p = yield* h.call("plan", { of: { _tag: "add", inputs: [mix], choices } });
      const look = (p["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "look_up")!;
      const { _tag, ...payload } = look["call"];
      expect(payload["choices"]).toEqual(choices);
      const r = yield* h.call("add", payload);
      const add = yield* h.tasks.addRecord(r["add"]["key"]);
      expect(add?.spec.choices).toEqual(choices);
      expect(add?.facts).toEqual({ lookUp: true });
    }),
);

// The paste bar plans its links with its options as an add's draft,
// and the paste starts with them rather than having them written after.
it.effect(
  "an add's draft offers a Look up that starts the paste with the draft's choices and profile, at the current versions rather than the draft's, still a look-up that asks, and taking the list of a link naming both unless the draft sets item or list; a subscription's draft offers none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Not the pin the plan read: a paste's waiting tasks read the current
      // versions, so the defaults' frame rate as it is when Look up runs.
      yield* h.defaults({ "quality.frameRate": 30 });
      const mix = {
        _tag: "link",
        url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=RDdQw4w9WgXcQ",
      };
      const video = { _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" };
      const p = yield* h.call("plan", {
        of: {
          _tag: "add",
          inputs: [mix, video],
          choices: { folder: "~/Videos", "*": "accepted" },
          profile: "builtin.audio",
        },
      });
      expect(Result.isSuccess(decodeStrict(PlanAnswer, p))).toBe(true);
      yield* h.defaults({ "quality.frameRate": 60 });
      const lookUp = (plan: Rec) =>
        Effect.gen(function* () {
          const look = (plan["actions"] as ReadonlyArray<Rec>).find(
            (a) => a["code"] === "look_up",
          )!;
          const { _tag, ...payload } = look["call"];
          return yield* h.call("add", payload);
        });
      const r = yield* lookUp(p);
      const add = yield* h.tasks.addRecord(r["add"]["key"]);
      expect([add?.spec.inputs, r["profile"]?.["key"], add?.facts]).toEqual([
        [mix, video],
        "builtin.audio",
        { lookUp: true },
      ]);
      // The draft's own "*": "accepted" isn't kept: the look-up still asks.
      expect(add?.spec.choices).toEqual({ folder: "~/Videos" });
      const both = yield* h.record(r["tasks"][0]["ref"]["id"]);
      expect(both["state"]["question"]).toBeDefined();
      expect([
        both["resolved"]["folder"].value,
        both["resolved"]["quality.frameRate"].value,
      ]).toEqual(["~/Videos", 60]);
      expect(both["resolved"]["itemOrList"].value).toBe("list");
      expect(
        ((both["state"]["question"]?.["prompts"] ?? []) as ReadonlyArray<Rec>).map(
          (x) => x["choice"],
        ),
      ).not.toContain("itemOrList");
      // The draft's own item or list is the user's pick: it stands.  Another
      // mix, since the first one's row still waits in the paste.
      const other = {
        _tag: "link",
        url: "https://www.youtube.com/watch?v=9bZkp7q19f0&list=RD9bZkp7q19f0",
      };
      const listed = yield* lookUp(
        yield* h.call("plan", {
          of: { _tag: "add", inputs: [other], choices: { itemOrList: "item" } },
        }),
      );
      const whole = yield* h.record(listed["tasks"][0]["ref"]["id"]);
      expect(whole["resolved"]["itemOrList"].value).toBe("item");
      expect(
        ((whole["state"]["question"]?.["prompts"] ?? []) as ReadonlyArray<Rec>).map(
          (x) => x["choice"],
        ),
      ).not.toContain("itemOrList");
      const sub = yield* h.call("plan", {
        of: { _tag: "add", inputs: [mix], schedule: { _tag: "repeat" } },
      });
      expect(sub["actions"]).toBeUndefined();
    }),
);

// codes.ts, `download`: each of a link's adds is under the plan's profile
// and pin, so a button pressed later adds what its plan showed.
it.effect(
  "adds a link's Download as its plan showed it, after the defaults and the active profile changed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const active = (profile: string) =>
        h.settingsWrite([
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: profile } },
        ]);
      // 720p sets no frame rate, so the defaults' is the one the task gets.
      yield* active("builtin.720p");
      yield* h.defaults({ "quality.frameRate": 30 });
      const inputs = [{ _tag: "link", url: "https://www.youtube.com/watch?v=9bZkp7q19f0" }];
      const p = yield* h.call("plan", { of: { _tag: "links", inputs } });
      const download = (p["planned"][0]["input"]["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "download",
      )!;
      yield* h.defaults({ "quality.frameRate": 60 });
      yield* active("builtin.audio");
      const { _tag, ...payload } = download["call"];
      const r = yield* h.call("add", payload);
      expect((yield* h.tasks.addRecord(r["add"]["key"]))?.spec.profile).toBe("builtin.720p");
      const task = yield* h.record(r["tasks"][0]["ref"]["id"]);
      expect(task["resolved"]["quality.frameRate"].value).toBe(30);
    }),
);

// An add draft's Save as new copies the profile its plan showed, not
// the one active when it is pressed.
it.effect(
  "saves an add draft's Save as new from the profile its plan showed, after the active profile changed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const made = yield* h.call("edit", {
        batch: [
          { ref: { _tag: "profile" }, patch: { name: "Mine", choices: { "quality.height": 480 } } },
        ],
      });
      const mine = made["results"][0]["ref"]["key"] as string;
      const active = (profile: string) =>
        h.settingsWrite([
          { ref: { _tag: "device", id: h.device }, patch: { activeProfile: profile } },
        ]);
      yield* active(mine);
      const inputs = [{ _tag: "link", url: "https://fake.test/one" }];
      const p = yield* h.call("plan", {
        of: { _tag: "add", inputs, choices: { "quality.frameRate": 30 } },
      });
      const save = (p["planned"][0]["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "save_as_profile",
      )!;
      yield* active("builtin.audio");
      const saved = (yield* send(h, save))["results"][0];
      expect(saved["outcome"]).toBe("created");
      expect((yield* h.call("get", { ref: saved["ref"] }))["spec"]["choices"]).toEqual({
        "quality.height": 480,
        "quality.frameRate": 30,
      });
    }),
);

// Bug: a value this core doesn't act on yet, such as `kind: transcript`,
// was taken and not acted on.
it.effect("answers not built for a value this core doesn't act on, in an add and an edit", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const refused = yield* Effect.flip(
      h.call("add", {
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
        choices: { kind: "transcript" },
      }),
    );
    expect(refused).toMatchObject({
      _tag: "not_built",
      problems: [{ path: ["choices", "kind"], code: "not_built" }],
    });
    const { id } = yield* h.add();
    const r = yield* h.write(id, { choices: { "container.images": "cbz", kind: "audio" } });
    expect(r.skipped).toEqual([
      { code: "not_built", ids: [], path: ["patch", "choices", "container.images"] },
    ]);
    expect(r.paths).toEqual([["choices", "kind"]]);
  }),
);

// One restart at a time, and no want or Try now beside one: Tasks' rule,
// skipped as not settable there; the front only routes the patch.
it.effect("skips a want, Try now or a second restart beside a restart as not settable", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.write(id, { want: "cancelled" });
    const r = yield* h.call("edit", {
      batch: [
        {
          ref: { _tag: "task", id },
          patch: { retry: true, startOver: true, want: "paused", tryAt: "now" },
        },
      ],
    });
    expect(r["results"][0]).toMatchObject({ outcome: "changed", changed: [["retry"]] });
    expect(
      (r["results"][0]["skipped"] as ReadonlyArray<Rec>).map((x) => [x["code"], x["path"]]),
    ).toEqual(
      expect.arrayContaining([
        ["not_settable", ["patch", "startOver"]],
        ["not_settable", ["patch", "want"]],
        ["not_settable", ["patch", "tryAt"]],
      ]),
    );
  }),
);

it.effect("plans a draft per choice: invalid, not built, and an unknown key refused", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const p = yield* h.call("plan", {
      of: {
        _tag: "add",
        inputs: [{ _tag: "link", url: "https://fake.test/one" }],
        choices: { "quality.height": -5, "extras.transcript": true, kind: "audio" },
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
    expect(c["extras.transcript"]).toMatchObject({ layer: "add", reason: { code: "not_built" } });
    expect(c["extras.transcript"]["value"]).toBeUndefined();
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

// A relative folder is no folder on any machine.
it.effect(
  "refuses a relative folder in a plan, an add and an edit, taking one under the home",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const relative = yield* h.call("plan", {
        of: {
          _tag: "add",
          inputs: [{ _tag: "link", url: "https://fake.test/one" }],
          choices: { folder: "Downloads" },
        },
      });
      expect(relative["planned"][0]["choices"]["folder"]["invalid"]).toMatchObject({
        value: "Downloads",
      });
      expect(
        yield* Effect.flip(
          h.call("add", {
            inputs: [{ _tag: "link", url: "https://fake.test/one" }],
            choices: { folder: "./Downloads" },
          }),
        ),
      ).toMatchObject({ _tag: "invalid" });
      for (const [ref, more] of [
        [
          { _tag: "profile", key: "mine" },
          { new: true, name: "Mine" },
        ],
        [{ _tag: "defaults" }, {}],
        [{ _tag: "defaults", libraryType: "music" }, {}],
      ] as const)
        expect(
          yield* Effect.flip(
            h.call("edit", {
              batch: [{ ref, patch: { ...more, choices: { folder: "Music" } } }],
            }),
          ),
        ).toMatchObject({
          _tag: "invalid",
          problems: [expect.objectContaining({ path: ["batch", 0, "patch", "choices", "folder"] })],
        });
      expect(
        (yield* h.call("edit", {
          batch: [{ ref: { _tag: "defaults" }, patch: { choices: { folder: "~/Music" } } }],
        }))["results"][0],
      ).toMatchObject({ outcome: "changed" });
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

it.effect(
  "a probed task's row in the task list reads its title, who made it (the artist before the uploader, and no uploader that only repeats the title) and its link at its site on every read, a page's as well as get's, while only get carries its offer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const listed = (id: string) =>
        Effect.map(
          h.call("find", { of: { _tag: "task", where: { ids: [id] } } }),
          (set) => set["records"][0] as Rec,
        );
      const rowOf = (catalog: Offer["catalog"]) =>
        Effect.gen(function* () {
          const { id } = yield* h.add();
          expect((yield* listed(id))["summary"]).toBeUndefined();
          // The site names the item by a link of its own, not the one added.
          yield* h.probe(video(separate.formats, { link: "https://fake.test/watch/one", catalog }));
          yield* h.until(id, (r) => r["offer"] !== undefined);
          const row = yield* listed(id);
          expect(row["offer"]).toBeUndefined();
          expect((yield* h.record(id))["summary"]).toEqual(row["summary"]);
          return row["summary"];
        });
      expect(yield* rowOf({ title: "One", artist: "Band", uploader: "Label" })).toEqual({
        link: "https://fake.test/watch/one",
        title: "One",
        by: "Band",
      });
      // A channel's uploader is the channel itself.
      expect(yield* rowOf({ title: "Chan", uploader: "Chan" })).toEqual({
        link: "https://fake.test/watch/one",
        title: "Chan",
      });
      // A self-titled song keeps its artist.
      expect(yield* rowOf({ title: "Weezer", artist: "Weezer", uploader: "Label" })).toEqual({
        link: "https://fake.test/watch/one",
        title: "Weezer",
        by: "Weezer",
      });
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
          patch: { choices: { "quality.height": 480, "extras.transcript": true } },
        },
      ],
    });
    expect(edit["results"][0]).toMatchObject({
      outcome: "changed",
      layer: "add",
      changed: [["choices", "quality.height"]],
      skipped: [{ code: "not_built", path: ["patch", "choices", "extras.transcript"] }],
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
      skipped: [{ code: "not_found", path: ["patch", "copyOf", "task"] }],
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

it.effect(
  "refuses a names edit a begun task's fixed folder can't fit, and takes one that fits",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = tightFolder(h.dir);
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      const refused = yield* h.write(id, { choices: { "names.item": tooLongNames } });
      expect(refused).toMatchObject({
        changed: [],
        skipped: [{ code: "path_too_long", ids: [id], params: { path: folder } }],
      });
      expect((yield* h.record(id))["resolved"]["names.item"]).toMatchObject({ layer: "shipped" });
      // Bug: only the item's level was checked; every level's names make the path.
      const level = yield* h.write(id, { choices: { "names.list": tooLongNames } });
      expect(level).toMatchObject({
        changed: [],
        skipped: [{ code: "path_too_long", ids: [id], params: { path: folder } }],
      });
      const taken = yield* h.write(id, { choices: { "names.item": "{id} {title}" } });
      expect(taken).toMatchObject({ changed: [id], skipped: [] });
      expect((yield* h.record(id))["resolved"]["names.item"]).toMatchObject({
        value: "{id} {title}",
        layer: "add",
      });
    }),
);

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

it.effect("makes an add's names edit for its only task too, which keeps its old names", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = tightFolder(h.dir);
    const { id, key } = yield* h.add({ choices: { folder } });
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    const out = yield* h.tasks.writeAdd(
      key,
      { choices: { "names.item": tooLongNames } },
      undefined,
      h.session,
      false,
    );
    expect(out).toMatchObject({
      outcome: "changed",
      skipped: [],
      notices: [{ code: "path_too_long", params: { count: 1 } }],
    });
    expect((yield* h.record(id))["resolved"]["names.item"]).toMatchObject(keptNames);
  }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["with its own layer", 2],
  ["that is its add's only task", 1],
] as const)("Use current moves a begun task %s, keeping the names its folder fits", ([, n]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = tightFolder(h.dir);
    const added = yield* h.tasks.add(
      {
        inputs: Array.from({ length: n }, (_, i) => ({
          _tag: "link",
          url: `https://fake.test/${i}`,
        })),
        choices: { folder },
      },
      h.session,
    );
    if (added._tag !== "created") return expect.fail(added._tag);
    const id = added.tasks[0]!.id;
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    yield* h.defaults({ "names.item": tooLongNames });
    const pin = yield* h.settings.currentPin;
    const moved = yield* h.write(id, { versions: { to: pin } });
    expect(moved).toMatchObject({
      changed: [id],
      notices: [{ code: "path_too_long", params: { count: 1 } }],
    });
    const rec = yield* h.record(id);
    expect(rec["versions"]["pin"]).toBe(pin);
    expect(rec["resolved"]["names.item"]).toMatchObject(keptNames);
  }),
);

it.effect("a profile switch moves every task, a begun one keeping the names its folder fits", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = tightFolder(h.dir);
    const { id, key } = yield* h.add({ choices: { folder } });
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    yield* h.settingsWrite([
      {
        ref: { _tag: "profile", key: "long" },
        patch: { new: true, name: "Long", choices: { "names.item": tooLongNames } },
      },
    ]);
    // Switched together with a names edit: the task is counted once.
    const out = yield* h.tasks.writeAdd(
      key,
      { profile: "long", choices: { "names.item": `${tooLongNames} x` } },
      undefined,
      h.session,
      false,
    );
    expect(out).toMatchObject({
      outcome: "changed",
      notices: [{ code: "path_too_long", params: { count: 1 } }],
    });
    expect(out.paths).toContainEqual(["profile"]);
    const rec = yield* h.record(id);
    expect(rec["versions"]["pin"]).toBe(yield* h.settings.currentPin);
    expect(rec["resolved"]["names.item"]).toMatchObject(keptNames);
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

// The preview of a task's own profile write, or of its going back to its
// add's, reads the choices as the write would leave them, as an add's
// switch's preview does.
it.effect(
  "the preview of a task's own profile, and of following its add's again, reads that profile's choices",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.settingsWrite([
        {
          ref: { _tag: "profile", key: "small" },
          patch: { new: true, name: "Small", choices: { "quality.height": 480 } },
        },
        {
          ref: { _tag: "profile", key: "tiny" },
          patch: { new: true, name: "Tiny", choices: { "quality.height": 240 } },
        },
      ]);
      const added = yield* h.tasks.add(
        {
          inputs: [0, 1].map((i) => ({ _tag: "link", url: `https://fake.test/${i}` })),
          profile: "tiny",
        },
        h.session,
      );
      if (added._tag !== "created") return expect.fail(added._tag);
      const id = added.tasks[0]!.id;
      const height = (patch: Obj) =>
        Effect.map(
          h.call("plan", { of: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch }] } }),
          (p) => p["planned"][0]["choices"]["quality.height"],
        );
      expect(yield* height({ profile: "small" })).toMatchObject({ value: 480, layer: "profile" });
      yield* h.write(id, { profile: "small" });
      expect(yield* height({ inheritProfile: true })).toMatchObject({
        value: 240,
        layer: "profile",
      });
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
): Effect.Effect<{ readonly [kind: string]: Call<SiteEnded<ReadonlyArray<Fetched>>> }> =>
  Effect.gen(function* () {
    const out: { [kind: string]: Call<SiteEnded<ReadonlyArray<Fetched>>> } = {};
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
const actionOfNotice = (r: Rec, code: string, action: string) =>
  ((r["notices"] as ReadonlyArray<Rec>).find((n) => n["code"] === code)?.["actions"] ?? []).find(
    (a: Rec) => a["code"] === action,
  ) as Rec;
// Sends an action's call as a client does.
const send = (h: Effect.Success<typeof setup>, action: Rec) => {
  const { _tag, ...payload } = action["call"];
  return h.call(_tag, payload);
};

// An older core's `compatible`, which an agent may still send, is stored as
// H.264 with Convert on, so turning Convert back to Automatic on that layer
// stays, and the layer shows values the options name.
it.effect("stores an older core's quality.codec compatible as H.264 with Convert on", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { "quality.codec": "compatible" } });
    yield* h.probe(rich());
    const choicesOf = (r: Rec) => r["planned"][0]["choices"] as { [k: string]: Rec };
    const draft = { of: { _tag: "edit", batch: [{ ref: { _tag: "task", id }, patch: {} }] } };
    const stored = choicesOf(yield* h.call("plan", draft));
    expect(stored["quality.codec"]).toMatchObject({ value: "h264", layer: "add" });
    expect(stored["convert.missing"]).toMatchObject({ value: true, layer: "add" });
    // Convert on this layer again Automatic: the layer gives way to what is beneath.
    yield* h.write(id, { choices: { "convert.missing": null } });
    const unset = choicesOf(yield* h.call("plan", draft));
    expect(unset["quality.codec"]).toMatchObject({ value: "h264" });
    expect(unset["convert.missing"]).toMatchObject({ value: false });
    // A write to the task's own layer is read the same way.
    yield* h.write(id, { choices: { "quality.codec": "compatible" } });
    const written = choicesOf(yield* h.call("plan", draft));
    expect(written["quality.codec"]).toMatchObject({ value: "h264" });
    expect(written["convert.missing"]).toMatchObject({ value: true });
  }),
);

// A premiere's offer says so and when it ends.
it.effect("a task's offer and record say a premiere is one, its offer when available", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(rich({ live: "premiere", availableAt: "2026-12-01T10:00:00.000000Z" }));
    yield* h.until(id, (x) => x["item"] !== undefined);
    const r = yield* h.call("get", { ref: { _tag: "task", id } });
    expect(r["offer"]).toMatchObject({
      live: "premiere",
      availableAt: "2026-12-01T10:00:00.000000Z",
    });
    expect(r["offer"]).not.toHaveProperty("entries");
    // The record itself says it, which a client reads when no question carries the offer.
    expect(r["live"]).toBe("premiere");
  }),
);

it.effect("a task's record has no live field for an ordinary video's offer", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(rich());
    yield* h.until(id, (x) => x["item"] !== undefined);
    const r = yield* h.call("get", { ref: { _tag: "task", id } });
    expect(r).not.toHaveProperty("live");
  }),
);

it.effect(
  "a task's record names the download by the link it was added from until its offer's title does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      const added = yield* h.call("get", { ref: { _tag: "task", id } });
      expect(added["name"]).toBe("https://fake.test/one");
      yield* h.probe(rich({ catalog: { title: "Morning walk" } }));
      const titled = yield* h.until(id, (x) => x["name"] === "Morning walk");
      expect(titled["message"]).toMatch(/^Morning walk: /);
    }),
);

it.effect("a task's record names the download by its link when its offer's title is empty", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(rich({ catalog: { title: "" } }));
    yield* h.until(id, (x) => x["item"] !== undefined);
    const r = yield* h.call("get", { ref: { _tag: "task", id } });
    expect(r["name"]).toBe("https://fake.test/one");
  }),
);

it.effect("crops an audio download's cover square when its shape says so", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { kind: "audio", "cover.shape": "square" } });
    yield* h.probe(rich());
    const f = yield* takeFetches(h, ["fetch", "thumbnail"]);
    yield* h.fetched(f["fetch"]!);
    yield* h.fetched(f["thumbnail"]!);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.passes.at(-1)?.made).toBe("audio");
    expect(h.passes.at(-1)?.embed?.cover).toEqual({
      path: expect.stringMatching(/thumbnail\.big$/),
      square: true,
    });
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

it.effect(
  "splits a download with chapters after its pass into one file per chapter, in a folder named after it, and having it split is having it",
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
      // Clients see the split as a pass after the main one.
      expect(
        (done["steps"] as ReadonlyArray<Rec>).filter((x) => x.kind === "pass").map((x) => x.state),
      ).toEqual(["done", "done"]);
      // A download of it without Split has it already.
      const again = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(rich());
      const dup = yield* h.until(again.id, (r) => r["state"]["_tag"] === "done");
      expect(noticeCodes(dup)).toContain("duplicate");
    }),
);

it.effect("keeps the whole file beside a split download's chapters only when asked", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "embed.cover": false, "split.chapters": true, "split.keepWhole": true },
    });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(tree(folder)).toEqual([
      "One [one].mp4",
      path.join("One [one]", "01 - A.mp4"),
      path.join("One [one]", "02 - B.mp4"),
    ]);
  }),
);

it.effect("delivers an item without chapters whole under Split, with no split", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "embed.cover": false, "split.chapters": true },
    });
    yield* h.probe(rich({ chapters: [] }));
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.splits).toEqual([]);
    expect(tree(folder)).toEqual(["One [one].mp4"]);
  }),
);

it.effect("gets each extra in a step of its own and delivers it beside the media", () =>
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
    expect(f["subtitles"]!.more).toEqual({ request: "subtitles" });
    expect(f["thumbnail"]!.picks).toEqual([{ thumbnail: "big" }]);
    const waiting = yield* h.record(id);
    expect(
      (waiting["steps"] as ReadonlyArray<Rec>).map((s) => [s.kind, s.outputs, s.state]),
    ).toEqual([
      ["probe", [], "done"],
      ["fetch", ["media"], "running"],
      ["fetch", ["subtitles", "media"], "running"],
      ["fetch", ["thumbnail", "media"], "running"],
      ["pass", ["media"], "planned"],
      ["pass", ["subtitles", "thumbnail", "description", "metadata"], "planned"],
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
    expect((done["outputs"] as ReadonlyArray<Rec>).map((o) => [o.output, o.part, o.state])).toEqual(
      [
        ["media", undefined, "delivered"],
        ["subtitles", "subtitle:en", "delivered"],
        ["subtitles", "subtitle:en-x-auto", "delivered"],
        ["thumbnail", undefined, "delivered"],
        ["description", undefined, "delivered"],
        ["metadata", undefined, "delivered"],
      ],
    );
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
        actions: [{ code: "remove" }],
      });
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
      // A file the user deleted outside Arroxy reads as not found.
      fs.rmSync(media);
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
  "a watch of results hears a delivery, and a result's files read offline, leaving a watch of present ones, while their drive is unplugged and where it is mounted again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const opened = (of: Rec) => openedOn(h, of);
      const old = h.drive.point;
      const { id } = yield* h.add({ choices: { folder: old, "embed.cover": false } });
      yield* h.probe(rich());
      const fetch = yield* Queue.take(h.fetches);
      // Opened once the item is known, so only the delivery can tell it.
      const before = yield* opened({ _tag: "result", where: {} });
      yield* h.fetched(fetch);
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(yield* before.next).toMatchObject({ _tag: "record", record: { state: "present" } });
      // Its task taken out of the history: only the drive can tell a watch.
      yield* h.call("remove", { batch: [{ ref: { _tag: "task", id } }] });
      const { next, records } = yield* opened({ _tag: "result", where: {} });
      expect(records).toMatchObject([
        { state: "present", files: [{ path: path.join(old, "One [one].mp4") }] },
      ]);
      const ref = records[0]!["ref"];
      const present = yield* opened({ _tag: "result", where: { state: ["present"] } });
      expect(present.records).toMatchObject([{ ref }]);
      h.drive.unplug();
      yield* TestClock.adjust("2 seconds");
      expect(yield* next).toMatchObject({
        _tag: "record",
        record: { ref, state: "offline", files: [{ state: "offline" }] },
      });
      // Offline, it is no longer among the present ones.
      expect(yield* present.next).toMatchObject({ _tag: "left", ref });
      h.drive.plug(`${old} 1`);
      yield* TestClock.adjust("2 seconds");
      expect(yield* next).toMatchObject({
        _tag: "record",
        record: {
          ref,
          state: "present",
          files: [{ state: "present", path: path.join(`${old} 1`, "One [one].mp4") }],
        },
      });
    }),
);

it.effect(
  "a task's record names the newest result it made once ended, with that result's state and the bytes its files got, which a watch of its set and one of it alone send again as its drive goes and comes back and as the user removes it, offering Show in folder only while that result is present; a duplicate's names none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const get = () => h.call("get", { ref: { _tag: "task", id } });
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
      const again = yield* h.add({ choices: { folder: h.drive.point, "embed.cover": false } });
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
      // Deleted outside Arroxy: not found.
      fs.rmSync(path.join(h.drive.point, "One [one].mp4"));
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
  "a finished post's files list and its task's Open it start at its first image and keep the images in order past nine, whatever their file names sort as, and a file attached to it comes after the first image",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: h.drive.point } });
      const parts = Array.from({ length: 12 }, (_, i) => `image:${i + 1}`);
      yield* h.probe({
        link: "https://fake.test/gallery",
        catalog: { title: "Gallery", uploader: "Up" },
        parts: parts.map((p) => ({ id: p, kind: "image" as const })),
        formats: parts.map((p, i) => ({ id: `i${i + 1}`, carries: [p], container: "jpg" })),
        outputs: ["media"],
      });
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const record = yield* h.call("get", { ref: (done["result"] as Rec)["ref"] });
      const names = (record["files"] as ReadonlyArray<Rec>).map((f) =>
        path.basename(f["path"] as string),
      );
      // As downloaded: the first image has no number, the rest count from 2.
      const expected = [
        "Gallery [one].part-file",
        ...Array.from({ length: 11 }, (_, i) => `Gallery [one] ${i + 2}.part-file`),
      ];
      expect(names).toEqual(expected);
      const first = (record["files"] as ReadonlyArray<Rec>)[0]!["path"] as string;
      // No app takes these files, so Open it shows the file it would have opened.
      h.opener.noApp = true;
      yield* h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch: { open: true } }] });
      expect(h.opener.revealed).toEqual([first]);
      expect(done["actions"]).toContainEqual(
        expect.objectContaining({ code: "show_folder", params: { path: first } }),
      );

      // A post with a file attached second: the image, the file, the other image.
      const withFile = yield* h.add({ choices: { folder: h.drive.point } });
      yield* h.probe({
        link: "https://fake.test/attached",
        catalog: { title: "Attached", uploader: "Up" },
        parts: [
          { id: "image:1", kind: "image" },
          { id: "document:1", kind: "document" },
          { id: "image:2", kind: "image" },
        ],
        formats: [
          { id: "i1", carries: ["image:1"], container: "jpg" },
          { id: "att", carries: ["document:1"], container: "zip" },
          { id: "i2", carries: ["image:2"], container: "jpg" },
        ],
        outputs: ["media"],
      });
      yield* h.fetched(yield* Queue.take(h.fetches));
      const doneWith = yield* h.until(withFile.id, (r) => r["state"]["_tag"] === "done");
      const listed = (
        (yield* h.call("get", { ref: (doneWith["result"] as Rec)["ref"] }))[
          "files"
        ] as ReadonlyArray<Rec>
      ).map((f) => path.basename(f["path"] as string));
      expect(listed).toEqual([
        "Attached [one].part-file",
        "Attached [one] 2.part-file",
        "Attached [one] 3.part-file",
      ]);
      h.opener.revealed.length = 0;
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "task", id: withFile.id }, patch: { open: true } }],
      });
      expect(h.opener.revealed.map((f) => path.basename(f))).toEqual(["Attached [one].part-file"]);
    }),
);

it.effect(
  "a result's Remove takes its files to the trash and reports it removed, after a dry run and a remove its unplugged drive refuses, which touch nothing; sent again at the old revision it's changed since, refused whole when atomic, and with none unchanged; an unknown result is not found",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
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
        skipped: [{ code: "not_trashed", params: { path: file, why: "offline" }, of: ref }],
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
      // On Windows the test's drive mounts at a folder, where there is no
      // Recycle Bin, so the unchanged file goes for good.
      expect(fs.existsSync(trash) ? fs.readdirSync(trash) : []).toEqual(
        process.platform === "win32" ? [] : [path.basename(file)],
      );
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
  "a task whose post had files its downloader can make nothing of says how many were left out and names the first three",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe({ ...rich(), skipped: ["a.mp3", "b.psd", "c.7z", "d.rar"] });
      const r = yield* h.until(id, (x) => noticeCodes(x).includes("files_skipped"));
      expect(
        (r["notices"] as ReadonlyArray<Rec>).find((n) => n["code"] === "files_skipped"),
      ).toMatchObject({ params: { count: 4, names: "a.mp3, b.psd, c.7z" } });
    }),
);

it.effect(
  "a task whose offer came without the sign-in, where the site gives signed-in people more, says what, and offers the site's own pick of Also for a better file",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe({ ...rich(), signedInGives: ["quality", "formats"] });
      const r = yield* h.until(id, (x) => noticeCodes(x).includes("better_signed_in"));
      const notice = (r["notices"] as ReadonlyArray<Rec>).find(
        (n) => n["code"] === "better_signed_in",
      );
      expect(notice).toMatchObject({ params: { what: "quality" } });
      const site = notice!["params"]["site"];
      expect(actionOfNotice(r, "better_signed_in", "always_for_site")).toMatchObject({
        params: { site },
        call: { batch: [{ ref: { _tag: "signin", site }, patch: { use: "better" } }] },
      });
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
  "Get it signed in goes nowhere alone or beside a Retry that doesn't apply, which a task that hasn't ended skips",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      yield* h.probe({ ...separate, signedInGives: ["original"] });
      const edit = (patch: Rec) =>
        Effect.map(
          h.call("edit", { batch: [{ ref: { _tag: "task", id }, patch }] }),
          (r) => (r["results"] as ReadonlyArray<Rec>)[0]!,
        );
      expect(yield* edit({ signedIn: true })).toMatchObject({ outcome: "refused" });
      expect(yield* edit({ signedIn: true, retry: true })).toMatchObject({ outcome: "refused" });
      expect(h.signedIn).toEqual([]);
    }),
);

it.effect(
  "a task whose offer lost formats or caption tracks for want of a site proof says so, whoever the offer was made as",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      yield* h.probe({ ...separate, lost: ["formats"] });
      const r = yield* h.until(id, (x) => noticeCodes(x).includes("site_proof_missing"));
      expect(
        (r["notices"] as ReadonlyArray<Rec>).find((n) => n["code"] === "site_proof_missing"),
      ).toMatchObject({ params: {} });
    }),
);

it.effect(
  "a task whose offer is missing formats the site streamed only in a form the downloader can't read says so, not that a site proof was missing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: path.join(h.dir, "out") } });
      yield* h.probe({ ...separate, streamedOnly: true });
      const r = yield* h.until(id, (x) => noticeCodes(x).includes("formats_streamed_only"));
      expect(noticeCodes(r)).not.toContain("site_proof_missing");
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

it.effect(
  "delivers uncut while SponsorBlock has no segments, and Cut again cuts it as the cut choice says",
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

// Bug: a rework put the site's chapters on a cut file by the segments asked,
// though the keyframes moved the cut and the file holds the stretches kept.
it.effect("embeds a cut file's chapters by the stretches its cut kept, not the ones asked", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: {
        folder,
        "sponsorBlock.mode": "cut",
        "embed.chapters": false,
        "embed.cover": false,
      },
    });
    yield* h.probe(rich(), "fixture");
    yield* h.fetched(yield* Queue.take(h.fetches));
    const seg = yield* Queue.take(h.segmentCalls);
    // Asked: 10 s to 20 s out.  Kept: the keyframes moved the cut to 12 s to 24 s.
    h.passKept.next = [{ from: 0, to: 12_000 }, { from: 24_000 }];
    yield* seg.end({
      _tag: "done",
      value: { segments: [{ start: 10_000, end: 20_000, category: "sponsor" }] },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    yield* h.write(id, { choices: { "embed.chapters": true }, retry: true, rework: ["media"] });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(h.passes.at(-1)?.embed?.chapters).toEqual([
      { start: 0, end: 48_000, title: "A" },
      { start: 48_000, end: 108_000, title: "B" },
    ]);
  }),
);

// A result an older core recorded holds no kept stretches: its rework reads
// the cut it asked for, as every rework did before they were recorded.
it.effect(
  "embeds a cut file's chapters by the segments asked when its record holds no kept stretches",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          "sponsorBlock.mode": "cut",
          "embed.chapters": false,
          "embed.cover": false,
        },
      });
      yield* h.probe(rich(), "fixture");
      yield* h.fetched(yield* Queue.take(h.fetches));
      const seg = yield* Queue.take(h.segmentCalls);
      yield* seg.end({
        _tag: "done",
        value: { segments: [{ start: 10_000, end: 20_000, category: "sponsor" }] },
      });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      yield* h.write(id, { choices: { "embed.chapters": true }, retry: true, rework: ["media"] });
      yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(h.passes.at(-1)?.embed?.chapters).toEqual([
        { start: 0, end: 50_000, title: "A" },
        { start: 50_000, end: 110_000, title: "B" },
      ]);
    }),
);

// A ranged file's own length says nothing of the item's, so a last chapter
// the site gave no end for still ends where the item does.
it.effect("hands Media a last chapter's end, for a part that reaches it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "section.range": { from: 100_000 }, "embed.cover": false },
    });
    yield* h.probe(rich(), "fixture");
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.passes.at(-1)?.embed?.chapters).toEqual([
      { start: 0, end: 60_000, title: "A" },
      { start: 60_000, end: 120_000, title: "B" },
    ]);
  }),
);

// A part's file has the chapters it covers, shifted to where it starts, on
// a rework too: its record holds the stretch its cut kept.
it.effect("embeds a part file's chapters by the stretch its cut kept, on a rework", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: {
        folder,
        "section.range": { from: 30_000, to: 90_000 },
        "embed.chapters": false,
        "embed.cover": false,
      },
    });
    yield* h.probe(rich(), "fixture");
    // The keyframe the file starts on is 2 s before the 30 s asked.
    h.passKept.section = [{ from: 28_000, to: 90_000 }];
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    yield* h.write(id, { choices: { "embed.chapters": true }, retry: true, rework: ["media"] });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(h.passes.at(-1)?.embed?.chapters).toEqual([
      { start: 0, end: 32_000, title: "A" },
      { start: 32_000, end: 62_000, title: "B" },
    ]);
  }),
);

// A part that lies between the site's chapters holds none, so a rework that
// would embed them has nothing to make, as one of a whole file does.
it.effect("refuses to rework a part that holds none of the site's chapters", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: {
        folder,
        "section.range": { from: 30_000, to: 90_000 },
        "embed.chapters": true,
        "embed.cover": false,
      },
    });
    yield* h.probe(rich({ chapters: [{ start: 0, end: 20_000, title: "A" }] }), "fixture");
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    const again = yield* h.write(id, { retry: true, rework: ["media"] });
    expect(again.skipped).toEqual([
      { code: "rework_refused", ids: [id], params: { why: "nothing" } },
    ]);
  }),
);

// The record keeps the stretches kept through a rework that cuts nothing.
it.effect("keeps a cut file's kept stretches through a rework, for the next one's chapters", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: {
        folder,
        "sponsorBlock.mode": "cut",
        "embed.chapters": true,
        "embed.tags": true,
        "embed.cover": false,
      },
    });
    yield* h.probe(rich(), "fixture");
    yield* h.fetched(yield* Queue.take(h.fetches));
    const seg = yield* Queue.take(h.segmentCalls);
    h.passKept.next = [{ from: 0, to: 12_000 }, { from: 24_000 }];
    yield* seg.end({
      _tag: "done",
      value: { segments: [{ start: 10_000, end: 20_000, category: "sponsor" }] },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    yield* h.write(id, { choices: { "embed.tags": true }, retry: true, rework: ["media"] });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 3);
    expect(h.passes.at(-1)?.embed?.chapters).toEqual([
      { start: 0, end: 48_000, title: "A" },
      { start: 48_000, end: 108_000, title: "B" },
    ]);
  }),
);

it.effect("refuses to rework a file the user changed or took away", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    // A done task's embedding changes by rework, which the edit offers.
    const before = yield* h.record(id);
    expect(before["resolved"]["embed.tags"]["editable"]).toMatchObject({ code: "rework" });
    expect(before["resolved"]["extras.nfo"]["editable"]).toMatchObject({ code: "at_retry" });
    const edit = yield* h.write(id, { choices: { "embed.tags": false } });
    expect(edit.actions).toEqual([
      expect.objectContaining({
        code: "rework",
        call: {
          _tag: "edit",
          batch: [
            {
              ref: { _tag: "task", where: { ids: [id] } },
              patch: { retry: true, rework: ["media"] },
            },
          ],
        },
      }),
    ]);
    expect((yield* h.record(id))["epoch"]).toBe(1);
    const file = path.join(folder, "One [one].mp4");
    fs.appendFileSync(file, "edited");
    expect((yield* h.write(id, { retry: true, rework: ["media"] })).skipped).toEqual([
      { code: "rework_refused", ids: [id], params: { why: "changed" } },
    ]);
    fs.rmSync(file);
    expect((yield* h.write(id, { retry: true, rework: ["media"] })).skipped).toEqual([
      { code: "rework_refused", ids: [id], params: { why: "not_found" } },
    ]);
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

it.effect("fetches only a section where the downloader can, as a part copy", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "section.range": { from: 30_000, to: 90_000 }, "embed.cover": false },
    });
    // A picture in MP4, which a range keeps in step with the sound.
    const mp4 = rich();
    yield* h.probe({
      ...mp4,
      formats: mp4.formats.map((x) => (x.id === "v" ? { ...x, container: "mp4" } : x)),
    });
    const f = yield* Queue.take(h.fetches);
    expect(f.more).toEqual({ range: { from: 30_000, to: 90_000 } });
    yield* h.fetched(f);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    // A part's files say where they start in the item; no chapters for a part.
    expect(h.passes.at(-1)?.section).toEqual({ from: 30_000, to: 90_000, cut: "keyframes" });
    expect(h.passes.at(-1)?.files.every((x) => x.starts === 30_000)).toBe(true);
    // The site's chapters go to Media whole, which trims and shifts them to the cut.
    expect(h.passes.at(-1)?.embed?.chapters).toEqual([
      { start: 0, end: 60_000, title: "A" },
      { start: 60_000, end: 120_000, title: "B" },
    ]);
    expect(tree(folder)).toEqual(["One [one] [0m30s-1m30s].mp4"]);
    // A part copy is never had: the whole video downloads.
    const whole = yield* h.add({ choices: { folder, "embed.cover": false } });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    const w = yield* h.until(whole.id, (r) => r["state"]["_tag"] === "done");
    expect(noticeCodes(w)).not.toContain("duplicate");
  }),
);

it.effect("delivers a subtitles-only task's tracks as its media, needing no pass", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, kind: "subtitles", "subtitles.languages": ["en", "de"] },
    });
    yield* h.probe(rich());
    const f = yield* Queue.take(h.fetches);
    expect(f.step.kind).toBe("subtitles");
    expect(formatsOf(f.picks)).toEqual(["de.ass", "en.vtt"]);
    yield* h.fetched(f);
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    expect(h.passes).toHaveLength(0);
    expect(tree(folder)).toEqual(["One [one].de.srt", "One [one].en.srt"]);
    expect(
      (done["steps"] as ReadonlyArray<Rec>).map((s) => [s["kind"], s["outputs"], s["state"]]),
    ).toEqual([
      ["probe", [], "done"],
      ["fetch", ["media"], "done"],
      ["pass", ["media"], "done"],
      ["deliver", ["media"], "done"],
    ]);
  }),
);

it.effect("makes the extras a had result lacks beside its files, ending as a duplicate", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const first = yield* h.add({ choices: { folder, "embed.cover": false } });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
    const second = yield* h.add({
      choices: { folder, "embed.cover": false, "extras.description": true, "extras.nfo": true },
    });
    yield* h.probe(rich());
    const done = yield* h.until(second.id, (r) => r["state"]["_tag"] === "done");
    expect(noticeCodes(done)).toContain("duplicate");
    expect(h.passes).toHaveLength(1);
    expect(tree(folder)).toEqual(["One [one].description.txt", "One [one].mp4", "One [one].nfo"]);
    expect((done["outputs"] as ReadonlyArray<Rec>).map((o) => [o["output"], o["state"]])).toEqual([
      ["media", "delivered"],
      ["description", "delivered"],
      ["metadata", "delivered"],
    ]);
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

// Bug: the extras of a had result went to a work folder made on no volume
// when the folder its files are in could not be used.
it.effect(
  "fails a task whose had result's folder must be picked again, making no work folder",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const first = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
      // The result's files stay in `folder`, where the second task's own
      // folder choice is another one.
      h.broken.add(folder);
      const second = yield* h.add({
        choices: {
          folder: path.join(h.dir, "other"),
          "embed.cover": false,
          "extras.description": true,
        },
      });
      yield* h.probe(rich());
      const ended = yield* h.until(second.id, (r) => r["state"]["_tag"] === "failed");
      expect(ended["state"]).toMatchObject({
        failure: { code: "pick_folder", params: { path: folder } },
      });
      expect(tree(folder)).toEqual(["One [one].mp4"]);
      expect(workFoldersIn(folder)).toEqual([]);
      expect(workFoldersIn(path.join(h.dir, "other"))).toEqual([]);
    }),
);

// The same had result on a drive that is unplugged: the step holds on its
// folder, making no work folder.
it.effect("holds a task whose had result's folder is offline, making no work folder", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const first = yield* h.add({ choices: { folder, "embed.cover": false } });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
    h.offline.add(folder);
    const second = yield* h.add({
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
  }),
);

// Bug: an extra a had result recorded, whose file the user deleted, was
// made again with no notice saying it wasn't found.
it.effect("makes again an extra a had result lost, saying it wasn't found", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const choices = { folder, "embed.cover": false, "extras.description": true };
    const first = yield* h.add({ choices });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(first.id, (r) => r["state"]["_tag"] === "done");
    fs.rmSync(path.join(folder, "One [one].description.txt"));
    const second = yield* h.add({ choices });
    yield* h.probe(rich());
    const done = yield* h.until(second.id, (r) => r["state"]["_tag"] === "done");
    expect(tree(folder)).toEqual(["One [one].description.txt", "One [one].mp4"]);
    expect(
      (done["notices"] as ReadonlyArray<Rec>)
        .filter((n) => n["code"] === "output_missing")
        .map((n) => n["params"]),
    ).toEqual([{ output: "description" }]);
  }),
);

// A rework's pass over a done task's file and its edit, and the pass.
const reworked = (h: Effect.Success<typeof setup>, id: string, choices: Rec, epoch = 2) =>
  Effect.gen(function* () {
    const edit = yield* h.write(id, { choices });
    expect(edit.actions?.map((a) => a["code"])).toEqual(["rework"]);
    yield* send(h, edit.actions![0]!);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === epoch);
    return h.passes.at(-1);
  });

// Bug: a rework passed no loudness, so a file made with even loudness as
// tags lost them with embedding tags off, and in any change into MP4.
it.effect(
  "a rework measures the sound again for even loudness as tags, so the file keeps them in its new container, with embedding tags off too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder, "embed.cover": false, loudness: "tags" } });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(
        yield* reworked(h, id, { "container.video": "mkv", "embed.tags": false }),
      ).toMatchObject({ container: { video: "mkv" }, loudness: "tags" });
      expect(tree(folder)).toEqual(["One [one].mkv"]);
    }),
);

it.effect(
  "a rework tags no sound its download adjusted, which is even already, nor does a later one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: {
          folder: path.join(h.dir, "out"),
          "embed.cover": false,
          loudness: "adjust",
          "quality.codec": "h264",
          "convert.missing": true,
        },
      });
      yield* h.probe(
        video([
          { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
          { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
        ]),
      );
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      // The download converted the sound, so it adjusted it.
      expect(h.passes.at(-1)).toMatchObject({ soundCodec: "aac", loudness: "adjust" });
      expect(yield* reworked(h, id, { "container.video": "mkv" })).not.toHaveProperty("loudness");
      // Bug: the first rework's record dropped that the sound was adjusted.
      expect(yield* reworked(h, id, { "container.video": "mp4" }, 3)).not.toHaveProperty(
        "loudness",
      );
    }),
);

it.effect("a rework that converts the sound evens its loudness as a download would", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({
      choices: { folder: path.join(h.dir, "out"), "embed.cover": false, loudness: "adjust" },
    });
    yield* h.probe(
      video([
        { id: "v1080", carries: ["picture"], height: 1080, videoCodec: "vp9", size: 10 },
        { id: "a", carries: ["sound"], audioCodec: "opus", size: 10 },
      ]),
    );
    h.passArrived.next = { height: 1080, videoCodec: "vp9" };
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    h.passArrived.next = { height: 1080, videoCodec: "h264" };
    expect(
      yield* reworked(h, id, { "quality.codec": "h264", "convert.missing": true }),
    ).toMatchObject({ convert: { to: "h264" }, soundCodec: "aac", loudness: "adjust" });
    // Adjusted now, as that rework's pass says: a later rework tags it no more.
    expect(yield* reworked(h, id, { "container.video": "mkv" }, 3)).not.toHaveProperty("loudness");
  }),
);

it.effect(
  "a rework measures the sound of a file whose record says nothing of loudness, as one from before it was kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({
        choices: { folder: path.join(h.dir, "out"), "embed.cover": false },
      });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(
        yield* reworked(h, id, { "container.video": "mkv", loudness: "adjust" }),
      ).toMatchObject({ loudness: "tags" });
    }),
);

it.effect("remakes a done task's file in another container, the old one to the trash", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    const edit = yield* h.write(id, { choices: { "container.video": "mkv" } });
    expect(edit.actions?.map((a) => a["code"])).toEqual(["rework"]);
    yield* send(h, edit.actions![0]!);
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(tree(folder)).toEqual(["One [one].mkv"]);
    expect(done["outputs"][0]["files"]).toEqual([path.join(folder, "One [one].mkv")]);
    const trash =
      process.platform === "darwin"
        ? path.join(h.dir, "home", ".Trash")
        : process.platform === "win32"
          ? path.join(h.dir, "home", "Recycle Bin")
          : path.join(h.dir, "home", ".local", "share", "Trash", "files");
    expect(fs.readdirSync(trash)).toEqual(["One [one].mp4"]);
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

// Bug: a rework's replace took the pass's file from where its work folder
// read before its drive came back at another mount point, so the pass was
// made again instead of its file replacing the result's.
it.effect("replaces a rework's result at the point its drive came back at during the pass", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const old = h.drive.point;
    const { id } = yield* doneTask(h, old);
    h.passWaits.next = true;
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    const pass = yield* Queue.take(h.passRuns);
    // The drive comes back at another point as the delivery starts, after
    // the step read where its files are.
    h.afterFreshAt.push(() => {
      h.drive.unplug();
      h.drive.plug(`${old} 1`);
    });
    yield* pass.finish;
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(noticeCodes(done)).toEqual([]);
    expect(h.passes).toHaveLength(2);
    expect(fs.readFileSync(path.join(`${old} 1`, "One [one].mp4"), "utf8")).toContain("made from");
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
      expect(noticeCodes(done)).toEqual([]);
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
    expect(noticeCodes(done)).toEqual([]);
    expect(h.passes).toHaveLength(3);
    expect(fs.readFileSync(path.join(folder, "One [one].mp4"), "utf8")).toContain("made from");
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

// Bug: a rework that failed or was cancelled ended the done task failed or
// cancelled, though its delivered file was as good as before; and a
// cancelled one left the done task's want cancelled, so it read as a task
// the user had cancelled.
it.effect("leaves a done task done when its rework fails or is cancelled", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id, file } = yield* doneTask(h, folder);
    const before = fs.readFileSync(file, "utf8");
    h.fail.next = true;
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    // Done, it never counts as failed: no `find` by its pass's failure has it.
    const byFailure = yield* h.call("find", {
      of: { _tag: "task", where: { failure: ["pass_failed"] } },
    });
    expect(byFailure["records"]).toEqual([]);
    expect(failed["notices"]).toContainEqual(
      expect.objectContaining({
        code: "rework_not_made",
        params: { output: "media", reason: expect.objectContaining({ code: "pass_failed" }) },
      }),
    );
    expect(actionOfNotice(failed, "rework_not_made", "rework")).toBeDefined();
    expect(failed["outputs"][0]).toMatchObject({ state: "delivered", files: [file] });
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    // Cancelled while it waits for the subtitles it would embed.
    h.fetchHolds.byKind = { subtitles: cooldown() };
    yield* h.write(id, { choices: { "embed.subtitles": true }, retry: true, rework: ["media"] });
    yield* h.until(id, (r) => r["epoch"] === 3 && r["state"]["wait"]?.["_tag"] === "held");
    yield* h.write(id, { want: "cancelled" });
    const cancelled = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 3);
    expect(cancelled["want"]).toBe("go");
    expect(noticeCodes(cancelled)).toEqual([]);
    expect(cancelled["outputs"][0]).toMatchObject({ state: "delivered", files: [file] });
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(tree(folder)).toEqual(["One [one].mp4"]);
  }),
);

// Bug: a task's end let go of its rework's replace inside the transaction
// that ended it, so the database stayed held while Library went to the
// user's volume and hashed the file there.  What the database holds
// meanwhile is read through a connection of its own.
it.effect("ends a task before Library goes to the user's volume for its revoked replace", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* doneTask(h, folder);
    const disk = new DatabaseSync(path.join(h.dir, "arroxy.db"), { readOnly: true });
    // Unplugged once the replace is journaled: the journal waits for it.
    h.volume.unplugged = () =>
      (disk.prepare("SELECT count(*) AS n FROM library_replacing").get()?.["n"] ?? 0) !== 0;
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["wait"]?.["_tag"] === "held");
    // Back, with whether the task had ended each time its volume was looked for.
    const seen: Array<unknown> = [];
    h.volume.unplugged = () => {
      seen.push(disk.prepare("SELECT ended FROM tasks_tasks WHERE id = ?").get(id)?.["ended"]);
      return false;
    };
    yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    disk.close();
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((e) => e === null)).toEqual([]);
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

// Bug: a delivery a quiet drive held up, whose task was cancelled meanwhile,
// waited 30 s after the drive answered again before Library took it up.
it.effect("delivers a cancelled task's files as soon as the drive that held them up answers", () =>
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
    yield* Effect.gen(function* () {
      const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* Effect.promise(() => stuck.promise);
      timers.fireAll();
      expect(yield* Queue.take(h.landed)).toBe(id);
      yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "held");
      // Cancelled, the task holds no step: the delivery is Library's alone.
      yield* h.write(id, { want: "cancelled" });
      expect(yield* h.ending(id)).toBe("cancelled");
      fileOps.link = real;
      answer.resolve();
      expect(yield* Queue.take(h.landed)).toBe(id);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          fileOps.link = real;
          timers.restore();
        }),
      ),
    );
  }),
);

// A rework clears a done task's end, but its download is made.
it.effect(
  "a done task in rework keeps its place: another input's task that leads to its item goes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const added = yield* h.call("add", {
        inputs: [
          { _tag: "link", url: "https://fake.test/first" },
          { _tag: "link", url: "https://fake.test/later" },
        ],
        choices: { folder, "embed.cover": false },
      });
      const [first, later] = (added["tasks"] as ReadonlyArray<Rec>).map(
        (t) => t["ref"]["id"] as string,
      ) as [string, string];
      const calls = [yield* Queue.take(h.probes), yield* Queue.take(h.probes)];
      const probeOf = (link: string) => calls.find((c) => c.link.endsWith(link))!;
      // The later link's task is probed, done, and reworked, its rework
      // starting no step while the queue is paused, before the first link's
      // probe ends.
      yield* h.probed(probeOf("/later"), rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(later, (r) => r["state"]["_tag"] === "done");
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      yield* h.write(later, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
      yield* h.until(later, (r) => r["epoch"] === 2 && r["state"]["wait"] !== undefined);
      const disk = new DatabaseSync(path.join(h.dir, "arroxy.db"), { readOnly: true });
      yield* h.probed(probeOf("/first"), rich());
      yield* h.until(
        later,
        () => disk.prepare("SELECT 1 AS n FROM tasks_tasks WHERE id = ?").get(first) === undefined,
      );
      disk.close();
      const add = yield* h.call("get", { ref: { _tag: "add", key: added["add"]["key"] } });
      expect(add["repeats"]).toEqual([{ input: 0, of: 1, task: later }]);
    }),
);

// Bug: a rework whose replace found its volume unmounted readied its
// delivery again with no hold whenever the folder check, which reads the
// folder rather than the volume Library recorded, let it through: it
// looped, looking for the volume again and again.
it.effect("holds a rework's delivery on its folder while Library finds its volume unmounted", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* doneTask(h, folder);
    let looks = 0;
    h.volume.lost = () => {
      looks++;
      return true;
    };
    yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
    const held = yield* h.until(
      id,
      (r) => r["epoch"] === 2 && (r["state"]["wait"]?.["_tag"] === "held" || looks > 5),
    );
    expect(held["state"]["wait"]).toMatchObject({
      _tag: "held",
      hold: { code: "folder_offline", params: { path: folder } },
    });
    // Back: the hold lifts when it is looked at again, and the rework ends done.
    delete h.volume.lost;
    yield* TestClock.adjust("31 seconds");
    const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(noticeCodes(done)).toEqual([]);
  }),
);

// A rework that finds an earlier replace of its file, revoked once that
// rework ended, in place but unfinished holds, Arroxy moving it, and goes on
// by itself once Library finishes that replace, at a restart at the latest.
it.effect(
  "holds a rework on replace_unfinished, Arroxy moving it, and goes on by itself when the hold's recheck finds the earlier replace finished, with no restart",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* doneTask(h, folder);
      h.gates.unfinishedReplace = { recheck: 30_000_000 };
      yield* h.write(id, { choices: { "embed.tags": false }, retry: true, rework: ["media"] });
      const held = yield* h.until(
        id,
        (r) => r["epoch"] === 2 && r["state"]["wait"]?.["_tag"] === "held",
      );
      expect(held["state"]["wait"]["hold"]).toMatchObject({
        code: "replace_unfinished",
        movedBy: "arroxy",
        actions: [],
      });
      // Library finishes the earlier replace; the next try finds nothing left.
      delete h.gates.unfinishedReplace;
      const passes = h.passes.length;
      yield* TestClock.adjust("31 seconds");
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
      expect(noticeCodes(done)).toEqual([]);
      expect(h.passes.length).toBe(passes);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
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

// Bug: `begin` had only the epoch's own result as the task's, so Retry for
// an extra not made ended as a duplicate of the task's own result, and,
// downloading again, fetched the whole media for one subtitle file.
it.effect("makes only the extra a Retry asks for beside the task's own result", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    h.fetchHolds.byKind = { subtitles: cooldown() };
    const { id, done } = yield* doneTask(h, folder, {
      "extras.subtitles": true,
      duplicates: "again",
    });
    expect(noticeCodes(done)).toContain("extra_not_made");
    delete h.fetchHolds.byKind;
    yield* send(h, actionOfNotice(done, "extra_not_made", "make_extra"));
    yield* h.probe(rich());
    const sub = yield* Queue.take(h.fetches);
    expect(sub.step.kind).toBe("subtitles");
    yield* h.fetched(sub);
    const again = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    expect(Queue.sizeUnsafe(h.fetches)).toBe(0);
    expect(h.passes).toHaveLength(1);
    expect(noticeCodes(again)).toEqual([]);
    expect(tree(folder)).toEqual(["One [one].en.srt", "One [one].mp4"]);
    // Download again still makes the media again.
    const downloadAgain = (again["actions"] as ReadonlyArray<Rec>).find(
      (a) => a["code"] === "download_again",
    )!;
    yield* send(h, downloadAgain);
    yield* h.probe(rich());
    expect((yield* Queue.take(h.fetches)).step.kind).toBe("fetch");
  }),
);

// A task that delivered an output this epoch is active, though no step of
// that epoch has started making one: a Retry for an extra, whose `begin`
// answered with the task's own media.  What an earlier epoch delivered
// counts for nothing.
it.effect(
  "counts a Retry for an extra queued until begin answers with the task's media, then active",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      h.fetchHolds.byKind = { subtitles: cooldown() };
      const { id, done } = yield* doneTask(h, folder, {
        "extras.subtitles": true,
        duplicates: "again",
      });
      // The Retry's subtitles wait for a network slot.
      h.fetchHolds.byKind = {
        subtitles: {
          code: "slot",
          params: { resource: "network" },
          since: 1,
          keys: ["slot:network"],
          startNow: true,
          tryNow: false,
        },
      };
      yield* send(h, actionOfNotice(done, "extra_not_made", "make_extra"));
      const retried = yield* h.until(id, (r) => r["epoch"] === 2);
      expect(retried["state"]["_tag"]).toBe("queued");
      yield* h.probe(rich());
      const held = yield* h.until(
        id,
        (r) => r["epoch"] === 2 && r["state"]["wait"]?.["hold"]?.["code"] === "slot",
      );
      expect(held["state"]["_tag"]).toBe("active");
      expect(
        (held["outputs"] as ReadonlyArray<Rec>).map((o) => [o["output"], o["state"]]),
      ).toContainEqual(["media", "delivered"]);
    }),
);

// A processor's backoff lifts by itself, so a later extra Media
// holds on it is waited for, never ended as not made.
it.effect(
  "a later extra Media holds on its processor's backoff is waited for, never ended as not made",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      h.fetchHolds.byKind = { thumbnail: cooldown() };
      const { id, done } = yield* doneTask(h, folder, { "extras.thumbnail": true });
      delete h.fetchHolds.byKind;
      h.filesHolds["thumbnail"] = {
        code: "processor_backoff",
        params: { tool: "ffmpeg" },
        since: 0,
        until: Number.MAX_SAFE_INTEGER,
        keys: ["never"],
        startNow: false,
        tryNow: true,
      };
      yield* send(h, actionOfNotice(done, "extra_not_made", "make_extra"));
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      const backingOff = (r: Rec) => r["state"]["wait"]?.["hold"]?.["code"] === "processor_backoff";
      yield* h.until(id, backingOff);
      // A pause settles the task's extras before it withdraws their steps,
      // as any change does: the extra is still waited for.
      yield* h.write(id, { want: "paused" });
      expect(noticeCodes(yield* h.record(id))).not.toContain("extra_not_made");
      yield* h.write(id, { want: "go" });
      yield* h.until(id, backingOff);
      delete h.filesHolds["thumbnail"];
      expect(yield* h.write(id, { tryAt: true })).toMatchObject({ changed: [id] });
      const again = yield* h.until(id, (r) => r["epoch"] === 2 && r["state"]["_tag"] === "done");
      expect(noticeCodes(again)).not.toContain("extra_not_made");
      expect(tree(folder)).toContain("One [one]-thumb.jpg");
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

// Bug: a later extra's delivery that failed, as on a name the volume
// refuses, failed the whole done task.
it.effect("ends a later extra the volume can't take as not made, the task done", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    h.fetchHolds.byKind = { subtitles: cooldown() };
    const { id, done } = yield* doneTask(h, folder, { "extras.subtitles": true });
    delete h.fetchHolds.byKind;
    const link = fileOps.link;
    fileOps.link = (from, dest) => {
      if (dest.endsWith(".srt"))
        throw Object.assign(new Error("too long"), { code: "ENAMETOOLONG" });
      return link(from, dest);
    };
    const again = yield* Effect.gen(function* () {
      yield* send(h, actionOfNotice(done, "extra_not_made", "make_extra"));
      yield* h.probe(rich());
      yield* h.fetched(yield* Queue.take(h.fetches));
      return yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    }).pipe(Effect.ensuring(Effect.sync(() => void (fileOps.link = link))));
    expect(again["notices"]).toContainEqual(
      expect.objectContaining({
        code: "extra_not_made",
        params: expect.objectContaining({
          output: "subtitles",
          reason: { code: "path_too_long", params: { path: folder } },
        }),
      }),
    );
    expect(tree(folder)).toEqual(["One [one].mp4"]);
  }),
);

// Decision: only the task that made a result remakes it; a duplicate's
// file is another task's, which Download again copies afresh.
it.effect("reworks a result only from the task that made it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    yield* doneTask(h, folder);
    const dup = yield* h.add({ choices: { folder, "embed.cover": false } });
    yield* h.probe(rich());
    const done = yield* h.until(dup.id, (r) => r["state"]["_tag"] === "done");
    expect(noticeCodes(done)).toEqual(["duplicate"]);
    expect(done["resolved"]["embed.tags"]["editable"]).toMatchObject({
      code: "fixed",
      params: { why: "delivered" },
    });
    const edit = yield* h.write(dup.id, { choices: { "embed.tags": false } });
    expect(edit.actions?.map((a) => a["code"]) ?? []).not.toContain("rework");
    expect((yield* h.write(dup.id, { retry: true, rework: ["media"] })).skipped).toEqual([
      { code: "rework_refused", ids: [dup.id], params: { why: "other_task" } },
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
              "subtitles.tracks": null,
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
              "subtitles.tracks": null,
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
      expect(after["spec"]["choices"]).not.toHaveProperty("subtitles.tracks");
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
      choices: { "filter.media": null },
      retry: true,
    });
    yield* h.write(id, fix!["call"]["batch"][0]["patch"] as TaskPatch);
    yield* h.probe(song);
    const f = yield* Queue.take(h.fetches);
    expect(formatsOf(f.picks)).toEqual(["a"]);
  }),
);

// The planner plans no steps for a section that starts past the item's end.
it.effect("fails a section that starts past the item's end, naming its length", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({
      choices: { folder: path.join(h.dir, "out"), "section.range": { from: 200_000 } },
    });
    yield* h.probe(rich());
    const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    expect(failed["state"]["failure"]).toMatchObject({
      code: "section_past_end",
      params: { duration: 120_000 },
    });
    expect(Queue.sizeUnsafe(h.fetches)).toBe(0);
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
  h.add({ inputs: [{ _tag: "link", url }], choices: { folder, "embed.cover": false } });

// Bug: the figure said twice a download's size when it needed a merge: the
// pass's weight was given as bytes.
it.effect(
  "weighs the queue's progress in the bytes its downloads are, as their tasks' records say, over the tasks added since it was last idle, a merge counting in the time left",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      expect(yield* figure(h)).toBeUndefined();
      const a = yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      // 20 bytes to fetch, as its task's record says; the merge pass reads
      // them again, which the time left counts: 15 + 20 at 5 a second.
      h.progress.set(stepId(fa.step), { done: 5, total: 20, unit: "bytes", rate: 5 });
      const fetch = (yield* h.record(a.id))["steps"].find((x: Rec) => x["kind"] === "fetch");
      expect(fetch["progress"]).toMatchObject({ done: 5, total: 20 });
      expect(yield* figure(h)).toEqual({
        done: 5,
        total: 20,
        share: 5 / 40,
        unit: "bytes",
        rate: 5,
        eta: "1970-01-01T00:00:07.000000Z",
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
      expect(yield* figure(h)).toEqual({ done: 20, total: 80, share: 40 / 160, unit: "bytes" });
      // Once every task has ended the queue is idle, and the next add starts
      // a new batch, unknown until a size is.
      yield* h.fetched(fb);
      yield* h.until(b.id, (r) => r["state"]["_tag"] === "done");
      expect(yield* figure(h)).toBeUndefined();
      yield* addLink(h, "https://fake.test/three", folder);
      expect(yield* figure(h)).toEqual({ unit: "bytes" });
    }),
);

it.effect(
  "leaves the queue's progress unknown while a download of no known size runs, and keeps the size its site gave while it is paused and once it ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", combined("c", 720));
      const started = yield* Queue.take(h.fetches);
      h.progress.set(stepId(started.step), { done: 3, unit: "bytes" });
      expect(yield* figure(h)).toEqual({ unit: "bytes" });
      // Once the site says its size, the figure is known.
      h.progress.set(stepId(started.step), { done: 3, total: 10, unit: "bytes" });
      expect(yield* figure(h)).toEqual({ done: 3, total: 10, share: 3 / 20, unit: "bytes" });
      // Paused, it keeps that size.
      yield* h.write(id, { want: "paused" });
      yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
      expect(yield* figure(h)).toMatchObject({ total: 10 });
      yield* h.write(id, { want: "go" });
      const f = yield* Queue.take(h.fetches);
      // The download done, the figure is full while its pass runs.
      h.passWaits.next = true;
      yield* h.fetched(f);
      const pass = yield* Queue.take(h.passRuns);
      expect(yield* figure(h)).toEqual({ done: 10, total: 10, share: 10 / 20, unit: "bytes" });
      yield* pass.finish;
    }),
);

// A part fetches only the pieces that cover it: the formats' whole sizes
// are no weight of it, and the figure is unknown until its downloader says
// how many bytes the pieces hold.
it.effect("weighs a part by the bytes its downloader says, never by its formats' whole sizes", () =>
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
    expect(yield* figure(h)).toEqual({ unit: "bytes" });
    // 4 bytes of pieces to fetch.
    h.progress.set(stepId(f.step), { done: 1, total: 4, unit: "bytes" });
    expect(yield* figure(h)).toEqual({ done: 1, total: 4, share: 1 / 8, unit: "bytes" });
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
      share: 1 / 8,
      unit: "bytes",
      estimate: true,
    });
    h.progress.set(stepId(f.step), { done: 2, total: 6, unit: "bytes", estimate: true });
    expect(yield* figure(h)).toEqual({
      done: 2,
      total: 6,
      share: 2 / 12,
      unit: "bytes",
      estimate: true,
    });
    h.progress.set(stepId(f.step), { done: 3, total: 6, unit: "bytes" });
    expect(yield* figure(h)).toEqual({ done: 3, total: 6, share: 3 / 12, unit: "bytes" });
  }),
);

it.effect("marks the queue's figure an estimate while a whole download's total is one", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    yield* addLink(h, "https://fake.test/one", folder);
    // The offer's approximate size is the total before the download says one.
    yield* probeAs(
      h,
      "one",
      video([
        {
          id: "c",
          carries: ["picture", "sound"],
          height: 1080,
          videoCodec: "h264",
          audioCodec: "aac",
          sizeApprox: 4,
        },
      ]),
    );
    const f = yield* Queue.take(h.fetches);
    // 4 bytes to fetch.
    expect(yield* figure(h)).toEqual({
      done: 0,
      total: 4,
      share: 0,
      unit: "bytes",
      estimate: true,
    });
    h.progress.set(stepId(f.step), { done: 1, total: 4, unit: "bytes", estimate: true });
    expect(yield* figure(h)).toEqual({
      done: 1,
      total: 4,
      share: 1 / 8,
      unit: "bytes",
      estimate: true,
    });
    // Past it, the total grows with the bytes; it is exact once they are counted.
    h.progress.set(stepId(f.step), { done: 5, total: 5, unit: "bytes", estimate: true });
    expect(yield* figure(h)).toEqual({
      done: 5,
      total: 5,
      share: 5 / 10,
      unit: "bytes",
      estimate: true,
    });
    h.progress.set(stepId(f.step), { done: 5, total: 6, unit: "bytes" });
    expect(yield* figure(h)).toEqual({ done: 5, total: 6, share: 5 / 12, unit: "bytes" });
    // Its download ended: its pass runs on the size the download said.
    h.passWaits.next = true;
    yield* h.fetched(f);
    const pass = yield* Queue.take(h.passRuns);
    expect(yield* figure(h)).toEqual({ done: 6, total: 6, share: 6 / 12, unit: "bytes" });
    yield* pass.finish;
  }),
);

// The downloader's total counts every pick it fetched in one run, so a total
// below the plan's estimate is the corrected figure, not a part of it: it
// stays the figure once the download ends.
it.effect("keeps the queue's figure at the downloader's total after a whole download ends", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    yield* addLink(h, "https://fake.test/one", folder);
    yield* probeAs(
      h,
      "one",
      video([
        {
          id: "v",
          carries: ["picture"],
          height: 1080,
          videoCodec: "h264",
          sizeApprox: 20,
        },
        { id: "a", carries: ["sound"], audioCodec: "aac", size: 4 },
      ]),
    );
    const f = yield* Queue.take(h.fetches);
    // 24 bytes planned, an estimate.
    expect(yield* figure(h)).toEqual({
      done: 0,
      total: 24,
      share: 0,
      unit: "bytes",
      estimate: true,
    });
    h.progress.set(stepId(f.step), { done: 6, total: 8, unit: "bytes" });
    expect(yield* figure(h)).toEqual({ done: 6, total: 8, share: 6 / 16, unit: "bytes" });
    h.passWaits.next = true;
    yield* h.fetched(f);
    const pass = yield* Queue.take(h.passRuns);
    expect(yield* figure(h)).toEqual({ done: 8, total: 8, share: 8 / 16, unit: "bytes" });
    yield* pass.finish;
  }),
);

// Picks an earlier run completed weigh what the offer says of them, which
// the downloader's total for the rest leaves out, whether or not the queue
// was read while it ran; an approximate size among them keeps the mark.
it.effect(
  "adds what an earlier run fetched to the downloader's total after a whole download ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(
        h,
        "one",
        video([
          {
            id: "v",
            carries: ["picture"],
            height: 1080,
            videoCodec: "h264",
            sizeApprox: 20,
          },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 4 },
        ]),
      );
      const first = yield* Queue.take(h.fetches);
      const v = first.picks.find((p) => (p as { format: string }).format === "v") as {
        format: string;
        parts: ReadonlyArray<string>;
      };
      const file = `${first.work}/v.part-file`;
      fs.writeFileSync(file, "v");
      yield* first.end({ _tag: "done", value: [{ format: "v", parts: v.parts, path: file }] });
      // Only the sound is left to fetch: its run gives its own total.
      const second = yield* Queue.take(h.fetches);
      h.progress.set(stepId(second.step), { done: 4, total: 4, unit: "bytes" });
      h.passWaits.next = true;
      yield* h.fetched(second);
      const pass = yield* Queue.take(h.passRuns);
      // 20 (approximate) + 4.
      expect(yield* figure(h)).toEqual({
        done: 24,
        total: 24,
        share: 24 / 48,
        unit: "bytes",
        estimate: true,
      });
      yield* pass.finish;
    }),
);

// The downloader's total of the last run counted the picks that run fetched,
// which a pick it completed since is no longer among: before the new run's
// first line, the figure is the plan's, not that total with the completed
// pick counted again.
it.effect(
  "leaves the last run's total out of the figure until a run that fetches others says one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(
        h,
        "one",
        video([
          { id: "v", carries: ["picture"], height: 1080, videoCodec: "h264", sizeApprox: 20 },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 4 },
        ]),
      );
      const first = yield* Queue.take(h.fetches);
      h.progress.set(stepId(first.step), { done: 6, total: 24, unit: "bytes", estimate: true });
      const v = first.picks.find((p) => (p as { format: string }).format === "v") as {
        format: string;
        parts: ReadonlyArray<string>;
      };
      const file = `${first.work}/v.part-file`;
      fs.writeFileSync(file, "v");
      yield* first.end({ _tag: "done", value: [{ format: "v", parts: v.parts, path: file }] });
      // Only the sound is left to fetch, and its run has said nothing yet.
      yield* Queue.take(h.fetches);
      // 24 planned (20 approximate, done).
      expect(yield* figure(h)).toEqual({
        done: 20,
        total: 24,
        share: 20 / 48,
        unit: "bytes",
        estimate: true,
      });
    }),
);

// A whole download the offer gives no size for has only its downloader's
// estimate, which is no size.
it.effect("leaves the queue's figure unknown while a whole download's total is an estimate", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    yield* addLink(h, "https://fake.test/one", folder);
    yield* probeAs(h, "one", combined("c", 1080));
    const f = yield* Queue.take(h.fetches);
    h.progress.set(stepId(f.step), { done: 1, total: 4, unit: "bytes", estimate: true });
    expect(yield* figure(h)).toEqual({ unit: "bytes" });
  }),
);

// A part fetches only the pieces that cover it, so the room its folder is
// asked for is theirs (the bitrate over the part's length, else the format's
// whole size in proportion), twice with the pass that reads them again, never
// the formats' whole sizes.
it.effect("asks a part's folder for the room its pieces need, not its formats' whole sizes", () =>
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
            size: 5_000_000_000,
            bitrate: 8_000_000,
          },
          { id: "a", carries: ["sound"], audioCodec: "aac", size: 1_000_000_000 },
        ],
        { link: "https://fake.test/one", duration: 100_000 },
      ),
    );
    yield* Queue.take(h.fetches);
    // 10 s of the picture at 8 Mbit/s and a tenth of the sound.
    expect(h.needs.at(-1)).toBe(2 * (10_000_000 + 100_000_000));
  }),
);

// A task with no size that waits on a person may wait for good: one
// paused, or held for a sign-in, before its probe answers would otherwise
// leave every download's figure unknown until someone acts on it.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["its own pause", "its add's pause", "the queue's pause", "a sign-in"] as const)(
  "leaves a task with no size out of the queue's progress while %s holds it, and lets it join once it goes on",
  (by) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const want = (ref: Rec, w: string) =>
        h.call("edit", { batch: [{ ref, patch: { want: w } }] });
      yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      const fa = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fa.step), { done: 5, total: 20, unit: "bytes" });
      if (by === "the queue's pause") yield* want({ _tag: "queue" }, "paused");
      if (by === "a sign-in")
        h.probeHolds.next = {
          code: "sign_in",
          params: { site: "fake.test", why: "unknown", tried: [] },
          since: 0,
          keys: ["signin:fake.test"],
          startNow: false,
          tryNow: false,
        };
      const before = yield* figure(h);
      expect(before).toHaveProperty("total");
      const b = yield* addLink(h, "https://fake.test/two", folder);
      const pauser =
        by === "its own pause"
          ? ({ _tag: "task", id: b.id } as const)
          : by === "its add's pause"
            ? ({ _tag: "add", key: b.key } as const)
            : undefined;
      if (pauser !== undefined) {
        // Its probe had started; the pause stops it.
        yield* Queue.take(h.probes);
        yield* want(pauser, "paused");
      }
      yield* h.until(b.id, (r) =>
        by === "a sign-in"
          ? r["state"]["wait"]?.["hold"]?.["code"] === "sign_in"
          : r["state"]["wait"]?.["_tag"] === "paused",
      );
      expect(yield* figure(h)).toEqual(before);
      // It goes on: unknown until its probe gives its size, then the figure
      // steps back once.
      if (pauser !== undefined) yield* want(pauser, "go");
      else if (by === "the queue's pause") yield* want({ _tag: "queue" }, "go");
      else yield* h.wake("signin:fake.test");
      const c = yield* Queue.take(h.probes);
      expect(yield* figure(h)).toEqual({ unit: "bytes" });
      yield* probedAs(
        c,
        "two",
        video(
          [
            { id: "v", carries: ["picture"], height: 1080, videoCodec: "h264", size: 50 },
            { id: "a", carries: ["sound"], audioCodec: "aac", size: 10 },
          ],
          { link: "https://fake.test/two" },
        ),
      );
      // The queue's going on starts the first task's fetch again too, in no
      // set order with the second's, which starts only once its probe's
      // size is recorded.
      const fetching = [yield* Queue.take(h.fetches)];
      if (by === "the queue's pause") fetching.push(yield* Queue.take(h.fetches));
      expect(fetching.map((f) => f.step.task)).toContain(b.id);
      expect(yield* figure(h)).toMatchObject({ total: 80 });
    }),
);

// The figure's numbers are sizes, the downloads': a merge reads the file's
// bytes again, which its share of the work counts, as the bars show it,
// and so does the time left while another download runs.
it.effect(
  "the queue's figure says the downloads' bytes while a task's pass runs, its share of the work and the time left counting the part of the pass left",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      yield* addLink(h, "https://fake.test/one", folder);
      yield* probeAs(h, "one", separate);
      h.passWaits.next = true;
      yield* h.fetched(yield* Queue.take(h.fetches));
      const pass = yield* Queue.take(h.passRuns);
      // The fetch's 20 bytes are in, and its merge reads them again: half
      // the work done.
      expect(yield* figure(h)).toEqual({ done: 20, total: 20, share: 0.5, unit: "bytes" });
      // A quarter of the merge: 20 + 5 of 40.
      h.progress.set(stepId(pass.step), { done: 30, total: 120, unit: "seconds" });
      expect(yield* figure(h)).toEqual({ done: 20, total: 20, share: 0.625, unit: "bytes" });
      // Another download, 5 of its 20 bytes in at 5 a second: done are 25
      // bytes and 5 of the merges' 40, of 80; left are its 15, its own
      // merge's 20 and three quarters of the first merge's 20.
      yield* addLink(h, "https://fake.test/two", folder);
      yield* probeAs(h, "two", separate);
      const fb = yield* Queue.take(h.fetches);
      h.progress.set(stepId(fb.step), { done: 5, total: 20, unit: "bytes", rate: 5 });
      expect(yield* figure(h)).toEqual({
        done: 25,
        total: 40,
        share: 0.375,
        unit: "bytes",
        rate: 5,
        eta: "1970-01-01T00:00:10.000000Z",
      });
      // The first merge done, its file being delivered: 25 + 20 of 80.
      const moving = yield* h.holdAt("deliver");
      yield* pass.finish;
      yield* Deferred.await(moving.entered);
      expect(yield* figure(h)).toEqual({
        done: 25,
        total: 40,
        share: 0.5625,
        unit: "bytes",
        rate: 5,
        eta: "1970-01-01T00:00:07.000000Z",
      });
      yield* Deferred.succeed(moving.go, undefined);
    }),
);

// A merge that stops partway, paused or held, keeps the part it read in the
// figure's share: only a task that joins steps it back.
it.effect("keeps a merge's part of the queue's share of the work while it is paused", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* addLink(h, "https://fake.test/one", path.join(h.dir, "out"));
    yield* probeAs(h, "one", separate);
    h.passWaits.next = true;
    yield* h.fetched(yield* Queue.take(h.fetches));
    const pass = yield* Queue.take(h.passRuns);
    // A quarter of the merge: 20 + 5 of 40.
    h.progress.set(stepId(pass.step), { done: 30, total: 120, unit: "seconds" });
    expect(yield* figure(h)).toEqual({ done: 20, total: 20, share: 25 / 40, unit: "bytes" });
    yield* h.write(id, { want: "paused" });
    yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
    expect(yield* figure(h)).toEqual({ done: 20, total: 20, share: 25 / 40, unit: "bytes" });
  }),
);

// A list's task only walks its list: until its probe says it is a list it
// is a task with no size yet, and from then on it counts for nothing, ended
// or not, while the tasks it adds count.
it.effect("leaves a list's own walk out of the queue's progress, counting the tasks it adds", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    yield* addLink(h, "https://fake.test/one", folder);
    yield* probeAs(h, "one", separate);
    yield* Queue.take(h.fetches);
    const list = yield* addLink(h, "https://fake.test/PL", folder);
    expect(yield* figure(h)).toEqual({ unit: "bytes" });
    const c = yield* Queue.take(h.probes);
    const header: ListHeader = {
      link: "https://fake.test/PL",
      kind: "playlist",
      newestFirst: false,
    };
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
    yield* h.until(list.id, (r) => r["state"]["_tag"] === "done");
    // Its entry's task: 30 bytes to fetch.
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
    yield* Queue.take(h.fetches);
    expect(yield* figure(h)).toEqual({ done: 0, total: 50, share: 0, unit: "bytes" });
  }),
);

// Bug: the front read a record's rows one query at a time, so a List more
// landing mid-read mixed the two: the list's row from before it, its rows
// from after, read as a question pending again.
it.effect(
  "a record is read as one view: a List more landing while the read is under way never shows the question pending",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: 2 } }],
      });
      const list = yield* h.add({
        inputs: [{ _tag: "link", url: "https://fake.test/PL" }],
        choices: { folder, entries: "ask" },
      });
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
      const c = yield* Queue.take(h.probes);
      yield* c.walk!.list({ site: "fake", id: "PL" }, header);
      yield* c.walk!.entries(
        ["one", "v2", "v3"].map((id, i) => ({
          leadsTo: { site: "fake", id },
          isList: false,
          position: i + 1,
          link: `https://fake.test/${id}`,
          title: id,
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
      const open = (r: Rec) =>
        r["state"]["question"] !== undefined && r["state"]["question"]["pending"] === undefined;
      const q = (yield* h.until(list.id, open))["state"]["question"];
      const more = forward(q["actions"].find((a: Rec) => a["code"] === "list_more")["call"], []);
      const gate = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      h.gates.dated = gate;
      const read = yield* Effect.forkChild(h.call("get", { ref: { _tag: "task", id: list.id } }));
      yield* Deferred.await(gate.entered);
      yield* h.call(more.method, more.payload);
      yield* Deferred.succeed(gate.go, undefined);
      expect((yield* Fiber.join(read))["state"]["question"]["pending"]).toBeUndefined();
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

// Remove doesn't wait on a move Library started: the task goes at once,
// its file is still delivered, and its work folder goes once it lands.
it.effect(
  "removes a task at once while its files move, which land, then its work folder goes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({ choices: { folder } });
      yield* h.probe(combined("18", 360));
      const moving = yield* h.holdAt("deliver");
      const f = yield* Queue.take(h.fetches);
      yield* h.fetched(f);
      yield* Deferred.await(moving.entered);
      expect((yield* h.write(id, { remove: true })).changed).toEqual([id]);
      yield* h.removed(id);
      expect(fs.existsSync(f.work)).toBe(true);
      yield* Deferred.succeed(moving.go, undefined);
      expect(yield* Queue.take(h.landed)).toBe(id);
      expect(fs.existsSync(f.work)).toBe(false);
      expect(tree(folder)).toEqual(["One [one].mp4"]);
    }),
);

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
const downloadDone = (h: Effect.Success<typeof setup>, name: string) =>
  Effect.gen(function* () {
    const { id } = yield* h.add({ inputs: [{ _tag: "link", url: `https://fake.test/${name}` }] });
    yield* h.probe({ ...separate, link: `https://fake.test/${name}` }, "fake", name);
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    return id;
  });

it.effect(
  "with Remove finished downloads on, a done download leaves the list 5 s after it ends, while a failed, a cancelled and a list's task stay",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* removeDone(h, true);
      const failed = (yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/f" }] })).id;
      yield* h.probe({ ...separate, link: "https://fake.test/f" }, "fake", "f");
      yield* (yield* Queue.take(h.fetches)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
      });
      yield* h.until(failed, (r) => r["state"]["_tag"] === "failed");
      const cancelled = (yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/c" }] }))
        .id;
      yield* Queue.take(h.probes);
      yield* h.write(cancelled, { want: "cancelled" });
      yield* h.until(cancelled, (r) => r["state"]["_tag"] === "cancelled");
      const done = yield* downloadDone(h, "one");
      const list = (yield* h.add({ inputs: [{ _tag: "link", url: "https://fake.test/PL" }] })).id;
      const c = yield* Queue.take(h.probes);
      const header: ListHeader = {
        link: "https://fake.test/PL",
        kind: "playlist",
        newestFirst: false,
      };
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
      yield* h.until(list, (r) => r["state"]["_tag"] === "done");
      const next = yield* h.watch({ of: { _tag: "task", where: { ids: [done] } } });
      yield* readWatch(next);

      yield* TestClock.adjust("4900 millis");
      expect(yield* stillListed(h, [done])).toEqual([done]);
      yield* TestClock.adjust("100 millis");
      let gone = yield* next;
      while (gone["_tag"] !== "left") gone = yield* next;
      expect(gone).toMatchObject({ ref: { _tag: "task", id: done } });
      expect(yield* stillListed(h, [done, failed, cancelled, list])).toEqual(
        [failed, cancelled, list].sort(),
      );
    }),
);

it.effect(
  "Remove finished downloads keeps a download that ended before it was turned on, one it was turned off for within its 5 s, even once it was turned on again, and one that ends while it is off",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const before = yield* downloadDone(h, "before");
      yield* TestClock.adjust("1 second");
      yield* removeDone(h, true);
      const offInTime = yield* downloadDone(h, "off");
      yield* TestClock.adjust("4 seconds");
      yield* removeDone(h, false);
      yield* TestClock.adjust("500 millis");
      // On again before its 5 s are up: only what ends from now on goes.
      yield* removeDone(h, true);
      const after = yield* downloadDone(h, "after");
      yield* TestClock.adjust("5 seconds");
      yield* h.removed(after);
      yield* removeDone(h, false);
      const whileOff = yield* downloadDone(h, "late");
      yield* TestClock.adjust("5 seconds");
      expect(yield* stillListed(h, [before, offInTime, whileOff])).toEqual(
        [before, offInTime, whileOff].sort(),
      );
    }),
);

it.effect(
  "Remove finished downloads keeps a done task that carries a notice, and one whose rework made it done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      yield* removeDone(h, true);
      const { id: reworked } = yield* doneTask(h, folder);
      yield* h.write(reworked, {
        choices: { "embed.tags": false },
        retry: true,
        rework: ["media"],
      });
      const remade = yield* h.until(
        reworked,
        (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2,
      );
      expect(noticeCodes(remade)).toEqual([]);
      const again = (yield* h.add({ choices: { folder, "embed.cover": false } })).id;
      yield* h.probe(rich());
      expect(noticeCodes(yield* h.until(again, (r) => r["state"]["_tag"] === "done"))).toContain(
        "duplicate",
      );
      const plain = yield* downloadDone(h, "plain");
      yield* TestClock.adjust("5 seconds");
      yield* h.removed(plain);
      expect(yield* stillListed(h, [reworked, again])).toEqual([reworked, again].sort());
    }),
);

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

// A stop or a crash loses no removal: what fell due while the core was
// stopped goes at its start, and the rest when due.
it.effect(
  "Remove finished downloads removes at a start what fell due while the core was stopped, and the rest 5 s after each ended",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* TestClock.adjust("10 seconds");
      const past = yield* downloadDone(h, "past");
      yield* TestClock.adjust("1 minute");
      const recent = yield* downloadDone(h, "recent");
      // `settingsWrite` stamps the write at 2 s, before both tasks ended,
      // and nudges no remover.
      yield* h.settingsWrite([
        { ref: { _tag: "setting", key: "remove_done" }, patch: { value: true } },
      ]);
      yield* h.restart;
      yield* h.removed(past);
      yield* TestClock.adjust("4900 millis");
      expect(yield* stillListed(h, [recent])).toEqual([recent]);
      yield* TestClock.adjust("100 millis");
      yield* h.removed(recent);
    }),
);

// Bug: a task cancelled or removed kept its steps' saved retries in Sites
// for a day, as a paused one does: Sites can't tell the two apart.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["cancel", "remove"] as const)(
  "tells Sites a task ended once it is cancelled or removed, not while paused (%s)",
  (verb) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.write(id, { want: "paused" });
      expect(h.ended).toEqual([]);
      yield* h.write(id, verb === "cancel" ? { want: "cancelled" } : { remove: true });
      if (verb === "cancel") expect(yield* h.ending(id)).toBe("cancelled");
      else yield* h.removed(id);
      expect(h.ended).toContain(id);
    }),
);

// Bug: a task cancelled while its files moved still offered Start now,
// whose write replaced the cancel, so the task ended done.
// Cancel doesn't wait on a move Library started: the task ends cancelled
// at once, and the file it moved counts as delivered.
it.effect(
  "ends a task cancelled while its files move at once, refusing Start now, its file delivered",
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
      const r = yield* h.write(id, { want: "now" });
      expect(r.skipped).toEqual([{ code: "ended", ids: [id] }]);
      yield* Deferred.succeed(moving.go, undefined);
      const ended = yield* h.until(id, (x) => x["outputs"][0]?.["state"] === "delivered");
      expect(ended["state"]["_tag"]).toBe("cancelled");
      expect(ended["outputs"][0]).toMatchObject({
        state: "delivered",
        files: [path.join(folder, "One [one].mp4")],
      });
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

// Cancel deletes the partial files and keeps what the task already
// delivered: the media is delivered once it is made, while an extra may
// still download.
it.effect(
  "a Cancel keeps the media the task already delivered and deletes the subtitles' partial file",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id } = yield* h.add({
        choices: {
          folder,
          "extras.subtitles": true,
          "subtitles.languages": ["en"],
          "embed.cover": false,
        },
      });
      yield* h.probe(rich());
      const f = yield* takeFetches(h, ["fetch", "subtitles"]);
      const partial = path.join(f["subtitles"]!.work, "en.vtt.part");
      fs.writeFileSync(partial, "half of the track");
      yield* h.fetched(f["fetch"]!);
      const media = path.join(folder, "One [one].mp4");
      yield* h.until(id, (r) => r["outputs"][0]?.["state"] === "delivered");
      yield* h.write(id, { want: "cancelled" });
      const cancelled = yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      expect(tree(folder)).toEqual(["One [one].mp4"]);
      expect(fs.existsSync(partial)).toBe(false);
      expect(cancelled["outputs"][0]).toMatchObject({
        output: "media",
        state: "delivered",
        files: [media],
      });
    }),
);

// A start readies each unended task on its own: one whose stored
// row can't be read fails, where the user sees it and can Retry, and every
// task after it still goes on.
it.effect("a start fails a task it can't resume, and resumes the others", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const broken = yield* h.add();
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    // In line behind it for the one network slot.
    const fine = yield* h.add();
    yield* h.probe(separate);
    // Hand-written: an offer of no shape a core writes, as a malformed
    // write leaves; only this task's own reads meet it.
    yield* h.sql`UPDATE tasks_tasks SET offer = '{}' WHERE id = ${broken.id}`;
    yield* h.restart;
    expect(
      yield* h.sql`SELECT end_state, failure_code FROM tasks_tasks WHERE id = ${broken.id}`,
    ).toEqual([{ end_state: "failed", failure_code: "engine_error" }]);
    // The other goes on, taking the slot the failed one left.
    yield* Queue.take(h.fetches);
    expect((yield* h.record(fine.id))["state"]["_tag"]).toBe("active");
  }),
);

// A drain interrupts a start from outside, in the middle of its resuming:
// no task is failed for it, and none after the one it stopped at is readied.
it.effect(
  "a drain that interrupts a start's resuming fails no task and resumes none after it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.add();
      yield* h.probe(separate);
      yield* Queue.take(h.fetches);
      const held = yield* h.add();
      yield* h.probe(separate);
      const after = yield* h.add();
      // The resume's advance of the second task waits under its lock; were
      // the third task's advance reached, its lock would fail and fail it.
      // Only the resume's locks: the machine goes on with the third task's
      // probe and both tasks' holds meanwhile, under locks of their own,
      // armed before that probe ends so each of those runs while they are.
      const gate = { entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      h.lockScope.only = true;
      h.heldLocks.set(held.id, gate);
      h.failingLocks.add(after.id);
      yield* h.probe(separate);
      const resuming = yield* Effect.forkChild(
        Effect.provideService(h.tasks.resumeAll, LocksHere, true),
      );
      yield* Deferred.await(gate.entered);
      yield* Fiber.interrupt(resuming);
      expect(
        yield* h.sql`SELECT end_state, failure_code FROM tasks_tasks WHERE end_state IS NOT NULL`,
      ).toEqual([]);
      expect(h.failingLocks.has(after.id)).toBe(true);
    }),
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

// The Dispatcher records a step's hold after the offer let the task's lock
// go, so Tasks marks the task changing around it: a resumed watch whose set
// a hold moves the task into or out of, such as Needs you's, hears the
// task though the hold is not logged yet.
it.effect(
  "tells a resumed watch of a task a step's hold moved before it resumed and logged after",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      // It needs a person, as a hold only they lift says.
      yield* heldAt(h, id, {
        code: "account_check",
        params: { site: "youtube" },
        since: 0,
        until: 1_000,
        keys: ["never"],
        startNow: false,
        tryNow: false,
      });
      const of = { _tag: "task", where: { needsPerson: true } };
      // Its hold lifts, its step is offered again, and Arroxy's own hold
      // replaces the person's.
      h.fetchHolds.next = heldBy("cooldown", true);
      const g = yield* h.holdLog(
        (c) =>
          c.type === "task" &&
          c.key === id &&
          h.dispatcher.lastHold({ task: id, epoch: 1, kind: "fetch" })?.code === "cooldown",
      );
      yield* Effect.forkChild(TestClock.adjust("2 seconds"));
      yield* Deferred.await(g.entered);
      // The client heard everything logged so far, the offer's change too.
      const cursor = h.cursorAt(h.hub.current());
      expect(yield* loggedSince(h, cursor)).not.toContain(`task:${id}`);
      const resumed = yield* h.watch({ of, cursor });
      yield* Deferred.succeed(g.go, undefined);
      expect(yield* resumed).toMatchObject({ _tag: "left", ref: { _tag: "task", id } });
    }),
);

// What a step's attempt went out as is Sites' to know: the task's
// record shows it on the step, whatever its site proof.
it.effect("a step's record shows the attempt Sites ran it with, and the turns before it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(combined("18", 360));
    const attempt: AttemptView = {
      n: 2,
      engine: "yt-dlp",
      identity: "anonymous",
      route: "direct",
      strategy: "web",
      siteProof: "none",
    };
    h.attempts.set(`${id}.1.fetch`, attempt);
    const tried = [{ engine: "gallery-dl", identity: "anonymous", answer: "refused" }] as const;
    h.tries.set(`${id}.1.fetch`, tried);
    const steps = (yield* h.record(id))["steps"] as ReadonlyArray<Rec>;
    expect(steps.find((x) => x["kind"] === "fetch")?.["attempt"]).toEqual(attempt);
    expect(steps.find((x) => x["kind"] === "fetch")?.["tried"]).toEqual(tried);
    expect(steps.find((x) => x["kind"] === "deliver")?.["tried"]).toBeUndefined();
    expect(steps.find((x) => x["kind"] === "deliver")?.["attempt"]).toBeUndefined();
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

// Bug: a delivery that failed ended its task failed, never reading the
// Cancel or Remove that landed while it ran: the task stayed in history
// with its partial files, and a removed one vanished at a later Retry.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["cancel", "remove"] as const)(
  "drops the work folder of a task cancelled or removed while its files move once the move fails (%s)",
  (verb) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(combined("18", 360));
      const moving = yield* h.holdAt("deliver");
      h.gates.failDelivery = true;
      const f = yield* Queue.take(h.fetches);
      yield* h.fetched(f);
      yield* Deferred.await(moving.entered);
      yield* h.write(id, verb === "cancel" ? { want: "cancelled" } : { remove: true });
      expect(yield* h.ending(id)).toBe(verb === "cancel" ? "cancelled" : "gone");
      yield* Deferred.succeed(moving.go, undefined);
      expect(yield* Queue.take(h.landed)).toBe(id);
      expect(fs.existsSync(f.work)).toBe(false);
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

// Bug: a task's end was several writes, so a crash between marking it
// ended and letting its making record go left a record that held every
// later task for the item.  What a crash leaves is what the database holds
// at that moment, read here through a connection of its own.
it.effect("writes a task's end and the release of its making record together", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    const releasing = yield* h.holdAt("abandon");
    yield* f.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* Deferred.await(releasing.entered);
    const disk = new DatabaseSync(path.join(h.dir, "arroxy.db"), { readOnly: true });
    const ended = disk.prepare("SELECT ended FROM tasks_tasks WHERE id = ?").get(id);
    const making = disk.prepare("SELECT count(*) AS n FROM library_making WHERE task = ?").get(id);
    disk.close();
    expect({ ended: ended?.["ended"], making: making?.["n"] }).toEqual({
      ended: null,
      making: 1,
    });
    yield* Deferred.succeed(releasing.go, undefined);
    yield* h.until(id, (x) => x["state"]["_tag"] === "failed");
  }),
);

// Bug: a partial download on a drive that went offline read as an empty
// work folder, so a hold let the folder go and with it what it fixed.
it.effect("keeps a partial download's folder fixed while its drive is offline", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
    fs.renameSync(f.work, `${f.work}.away`);
    h.offline.add(path.dirname(f.work));
    yield* f.end({
      _tag: "hold",
      hold: {
        code: "folder_offline",
        params: { path: path.dirname(f.work) },
        since: 0,
        keys: ["never"],
        startNow: false,
        tryNow: false,
      },
    });
    const held = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "held");
    expect(held["resolved"]["folder"]["editable"]["code"]).toBe("fixed");
  }),
);

// Bug: Tasks read a work folder with blocking calls, outside Host's guard:
// on a drive that doesn't answer they hung the daemon, and a test's quiet
// drive read as answering, its empty work folder holding nothing.
it.effect("keeps the folder fixed while its work folder's drive doesn't answer", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    h.quiet.add(path.dirname(f.work));
    yield* f.end({
      _tag: "hold",
      hold: folderOffline(path.dirname(f.work), 0),
    });
    const held = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "held");
    expect(held["resolved"]["folder"]["editable"]["code"]).toBe("fixed");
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

// Bug: a work folder dropped while its drive was offline was forgotten,
// its partial files left on the drive for good.
it.effect(
  "deletes the work folder a task left on an offline drive at a start once it is back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
      fs.renameSync(f.work, `${f.work}.away`);
      h.offline.add(path.dirname(f.work));
      yield* h.write(id, { want: "cancelled" });
      fs.renameSync(`${f.work}.away`, f.work);
      h.offline.delete(path.dirname(f.work));
      yield* h.tasks.resumeAll;
      expect(fs.existsSync(f.work)).toBe(false);
    }),
);

// A work folder left on a drive that was offline waits for the next
// start, not for the drive's return, which keeps no watch going for it.
it.effect(
  "keeps the work folder a task left on an offline drive once the drive is back, until the next start",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: h.drive.point } });
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
      h.drive.unplug();
      yield* TestClock.adjust("10 seconds");
      yield* h.write(id, { want: "cancelled" });
      h.drive.plug();
      yield* TestClock.adjust("2 seconds");
      expect(fs.existsSync(f.work)).toBe(true);
      yield* h.tasks.resumeAll;
      expect(fs.existsSync(f.work)).toBe(false);
    }),
);

// A cancel on a drive that goes as it looks ends the task cancelled, never
// failed, and the partial files wait on the drive for the next start.
it.effect(
  "ends a cancel cancelled, the work folder kept for the next start, when its drive goes as the cancel looks",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { folder: h.drive.point } });
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
      h.afterFreshAt.push(() => h.drive.unplug());
      yield* h.write(id, { want: "cancelled" });
      const ended = yield* h.until(id, (r) => r["state"]["_tag"] === "cancelled");
      expect(ended["state"]["_tag"]).toBe("cancelled");
      h.drive.plug();
      yield* TestClock.adjust("2 seconds");
      expect(fs.existsSync(f.work)).toBe(true);
      yield* h.tasks.resumeAll;
      expect(fs.existsSync(f.work)).toBe(false);
    }),
);

// Bug: a download held on its unplugged drive looked at the drive again
// only every 30 s, so it waited that long to go on once the drive was back.
it.effect(
  "a download held on its unplugged drive goes on within 2 s of the drive coming back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* doneTask(h, h.drive.point);
      h.drive.unplug();
      yield* TestClock.adjust("10 seconds");
      const { id } = yield* h.add({
        choices: { folder: path.join(h.drive.point, "Two"), duplicates: "again" },
      });
      yield* h.probe(rich());
      const held = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "held");
      expect(held["state"]["wait"]["hold"]).toMatchObject({ code: "folder_offline" });
      h.drive.plug();
      yield* TestClock.adjust("2 seconds");
      const f = yield* Queue.take(h.fetches);
      expect(f.step.task).toBe(id);
    }),
);

// Bug: a folder on a drive mounted again at another point stayed held
// offline for good.
it.effect("a download held on its unplugged drive goes on where the drive is mounted again", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const old = h.drive.point;
    yield* doneTask(h, old);
    h.drive.unplug();
    yield* TestClock.adjust("10 seconds");
    const { id } = yield* h.add({
      choices: { folder: path.join(old, "Two"), duplicates: "again" },
    });
    yield* h.probe(rich());
    yield* h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline");
    h.drive.plug(`${old} 1`);
    yield* TestClock.adjust("2 seconds");
    const f = yield* Queue.take(h.fetches);
    expect(f.step.task).toBe(id);
    expect(path.dirname(f.work)).toBe(path.join(`${old} 1`, "Two"));
    expect(fs.readdirSync(old)).toEqual([]);
  }),
);

// A drive that stays away holds its download offline, offering Pick a
// folder for a drive gone for good, and nothing is written at its old point.
it.effect(
  "a download with a partial file on a drive that stays away holds offline, offering Pick a folder",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const old = h.drive.point;
      const { id } = yield* h.add({ choices: { folder: path.join(old, "Two") } });
      yield* h.probe(separate);
      const f = yield* Queue.take(h.fetches);
      fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
      h.drive.unplug();
      yield* TestClock.adjust("10 seconds");
      yield* f.end({ _tag: "hold", hold: folderOffline(f.work, 1) });
      const away = yield* h.until(
        id,
        (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline",
      );
      expect(pickOf(away)).toEqual([
        ["pick_folder", { choices: { folder: path.join(old, "Two") }, startOver: true }],
      ]);
      expect(fs.readdirSync(old)).toEqual([]);
    }),
);

// A work folder follows its volume, so the partial download goes on
// where the drive is mounted again, never written at the old point.
it.effect("a download with a partial file on a drive mounted again elsewhere goes on there", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const old = h.drive.point;
    const { id } = yield* h.add({ choices: { folder: path.join(old, "Two") } });
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
    h.drive.unplug();
    yield* TestClock.adjust("10 seconds");
    yield* f.end({ _tag: "hold", hold: folderOffline(f.work, 1) });
    yield* h.until(id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "folder_offline");
    h.drive.plug(`${old} 1`);
    yield* TestClock.adjust("2 seconds");
    const next = yield* Queue.take(h.fetches);
    expect(next.work).toBe(path.join(`${old} 1`, "Two", path.basename(f.work)));
    expect(fs.readFileSync(path.join(next.work, "v1080.part"), "utf8")).toBe("half");
    expect(fs.readdirSync(old)).toEqual([]);
  }),
);

// The sweep of a work folder no task owns finds it where its drive is
// mounted again, rather than keep its record for good.
it.effect("deletes the work folder a task left on a drive that came back elsewhere", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const old = h.drive.point;
    const { id } = yield* h.add({ choices: { folder: old } });
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
    h.drive.unplug();
    yield* TestClock.adjust("10 seconds");
    yield* h.write(id, { want: "cancelled" });
    h.drive.plug(`${old} 1`);
    yield* TestClock.adjust("2 seconds");
    yield* h.tasks.resumeAll;
    expect(fs.existsSync(path.join(`${old} 1`, path.basename(f.work)))).toBe(false);
  }),
);

// ---- Questions (ARCHITECTURE.md, Questions).

const interactive = (h: Effect.Success<typeof setup>, choices: Obj = { "*": "ask" }) =>
  Effect.gen(function* () {
    const added = yield* h.call("add", {
      inputs: [{ _tag: "link", url: "https://fake.test/one" }],
      choices,
    });
    return { id: added["tasks"][0]["ref"]["id"] as string, key: added["add"]["key"], added };
  });
// The question's answer with `fills` put in its slots, by choice.
const answerWith = (q: Rec, fills: Obj = {}) => {
  const call = structuredClone(q["answer"]["call"]);
  for (const [k, v] of Object.entries(fills)) call.batch[0].patch.choices[k] = v;
  return { call };
};

// The queue keeps whether each task needs a person from one read to the
// next, worked out again only once the task changed; a read whose view is
// older than a change keeps nothing for that task.
it.effect(
  "the queue counts a question that opened while another read of the queue was under way",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const asking = yield* interactive(h);
      const entered = yield* Deferred.make<void>();
      const go = yield* Deferred.make<void>();
      const reading = yield* Effect.forkChild(
        h.snapshot(
          Effect.gen(function* () {
            // Its view is fixed at its first query, before the question.
            yield* h.sql`SELECT 1 FROM tasks_queue`;
            yield* Deferred.succeed(entered, undefined);
            yield* Deferred.await(go);
            return yield* h.tasks.queueView;
          }),
        ),
      );
      yield* Deferred.await(entered);
      yield* h.probe(separate);
      yield* h.until(asking.id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      yield* Deferred.succeed(go, undefined);
      expect((yield* Fiber.join(reading)).needsPerson.count).toBe(0);
      expect((yield* h.call("get", { ref: { _tag: "queue" } }))["needsPerson"]["count"]).toBe(1);
    }),
);

// A task held behind another shows that task's moves, kept from one
// read to the next until that task changes.  The task ahead here asks a
// question of a site that needs a sign-in, so its record looks at that
// sign-in, where the test holds a read of it mid-way.
const heldBehindAsking = (h: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    const head = yield* interactive(h);
    yield* h.probe({ ...separate, signInNeeded: true }, "gated");
    yield* h.until(head.id, (r) => r["state"]["wait"]?.["_tag"] === "question");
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
    yield* h.until(behind.id, (r) => r["state"]["wait"]?.["hold"]?.["code"] === "same_parts");
    // Who moves the task ahead next and the codes of its moves, as the
    // hold shows them.
    const shown = Effect.map(h.record(behind.id), (r) => {
      const hold = r["state"]["wait"]["hold"];
      return [hold["movedBy"], hold["actions"].map((a: Rec) => a["code"]).sort()];
    });
    return { head, behind, shown };
  });

it.effect(
  "a task held behind another shows that task's moves as they are, after a read of it that began before they last changed",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { head, behind, shown } = yield* heldBehindAsking(h);
      const going = yield* shown;
      // The pause tells the task behind, whose moves are worked out again
      // and wait at the sign-in look; a read of the task behind begins
      // meanwhile, its view holding the pause, and waits there too.
      h.signInGate.site = "gated";
      const pausing = yield* Effect.forkChild(h.write(head.id, { want: "paused" }));
      const telling = yield* Queue.take(h.signInLooks);
      h.signInGate.site = "gated";
      const reading = yield* Effect.forkChild(h.record(behind.id));
      const read = yield* Queue.take(h.signInLooks);
      yield* Deferred.succeed(telling, undefined);
      yield* Fiber.join(pausing);
      expect(yield* shown).not.toEqual(going);
      // The resume lands while that read is under way.
      yield* h.write(head.id, { want: "go" });
      yield* Deferred.succeed(read, undefined);
      yield* Fiber.join(reading);
      expect(yield* shown).toEqual(going);
    }),
);

// The queue's read drops the change numbers of tasks gone from the
// database, never of a task that ended, whose number an older read still
// under way checks before it keeps what it worked out.
it.effect(
  "a task held behind another shows it cancelled, when a read of it that began before the cancel ends after a read of the queue",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { head, behind, shown } = yield* heldBehindAsking(h);
      h.signInGate.site = "gated";
      const pausing = yield* Effect.forkChild(h.write(head.id, { want: "paused" }));
      const telling = yield* Queue.take(h.signInLooks);
      h.signInGate.site = "gated";
      const reading = yield* Effect.forkChild(h.record(behind.id));
      const read = yield* Queue.take(h.signInLooks);
      yield* Deferred.succeed(telling, undefined);
      yield* Fiber.join(pausing);
      yield* h.write(head.id, { want: "cancelled" });
      yield* h.until(head.id, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.call("get", { ref: { _tag: "queue" } });
      yield* Deferred.succeed(read, undefined);
      yield* Fiber.join(reading);
      expect(yield* shown).toEqual(["arroxy", []]);
    }),
);

it.effect(
  "a task held behind a removed task shows it with no moves, when a read of the task behind that began before the removal ends after a read of the queue",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { head, behind, shown } = yield* heldBehindAsking(h);
      h.signInGate.site = "gated";
      const pausing = yield* Effect.forkChild(h.write(head.id, { want: "paused" }));
      const telling = yield* Queue.take(h.signInLooks);
      h.signInGate.site = "gated";
      const reading = yield* Effect.forkChild(h.record(behind.id));
      const read = yield* Queue.take(h.signInLooks);
      yield* Deferred.succeed(telling, undefined);
      yield* Fiber.join(pausing);
      yield* h.write(head.id, { want: "cancelled" });
      yield* h.until(head.id, (r) => r["state"]["_tag"] === "cancelled");
      yield* h.write(head.id, { remove: true });
      yield* h.call("get", { ref: { _tag: "queue" } });
      yield* Deferred.succeed(read, undefined);
      yield* Fiber.join(reading);
      expect(yield* shown).toEqual(["arroxy", []]);
    }),
);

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

// `wait` names each task that waits on a person as its row does, so
// a client can say which one without the core's English headline.
it.effect("wait names a task waiting on a person by its offer's title, else by its link", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const titled = (id: string, offer: Offer) =>
      Effect.gen(function* () {
        yield* h.probe(offer);
        yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
        const waited = yield* h.call("wait", { ref: { _tag: "task", id } });
        return waited["onPerson"]["tasks"][0]["title"];
      });
    const { id } = yield* interactive(h);
    // A title the headline's "<title>: <state>" can't be split back into.
    expect(yield* titled(id, { ...separate, catalog: { title: "Live: One" } })).toBe("Live: One");
    const untitled = "https://fake.test/untitled";
    const added = yield* h.call("add", {
      inputs: [{ _tag: "link", url: untitled }],
      choices: { "*": "ask" },
    });
    const other = added["tasks"][0]["ref"]["id"] as string;
    // The input's link, not the offer's own.
    const offered = { ...separate, link: "https://fake.test/untitled-item", catalog: {} };
    expect(yield* titled(other, offered)).toBe(untitled);
  }),
);

it.effect("holds an Interactive add's fetch until any client answers its question", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, added } = yield* interactive(h);
    // `add` says a question is open and leaves the question itself to `get`.
    expect(added["tasks"][0]["state"]).toEqual({
      _tag: "queued",
      wait: expect.objectContaining({ _tag: "question", movedBy: "person" }),
    });
    const pending = yield* h.record(id);
    expect(pending["state"]["question"]).toMatchObject({ pending: true, prompts: [] });
    expect(pending["state"]["question"]["answer"]).toBeUndefined();
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    expect(asked["state"]["question"]["pending"]).toBeUndefined();
    expect(asked["state"]["question"]["step"]).toBe(`${id}.1.fetch`);
    // So does `wait`, listing it as one that waits on a person.
    const waited = yield* h.call("wait", { ref: { _tag: "task", id } });
    expect(waited["onPerson"]["tasks"][0]["state"]).toEqual({
      _tag: asked["state"]["_tag"],
      wait: asked["state"]["wait"],
    });
    expect(asked["steps"].find((s: Rec) => s["kind"] === "fetch")["state"]).toBe("planned");
    const report = yield* send(
      h,
      answerWith(asked["state"]["question"], { "quality.height": 720 }),
    );
    expect(report["results"][0]["outcome"]).toBe("changed");
    const f = yield* Queue.take(h.fetches);
    expect(formatsOf(f.picks)).toEqual(["a", "v720"]);
    const after = yield* h.record(id);
    expect(after["state"]["question"]).toBeUndefined();
    expect(after["resolved"]["quality.height"]).toMatchObject({ value: 720, source: "set" });
    // Left as preselected, the kind stays Arroxy's pick.
    expect(after["resolved"]["kind"]).toMatchObject({ value: "as_served", source: "automatic" });
  }),
);

it.effect("a question's planned view offers the profile saves its composed answer makes", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h, { "*": "ask", "quality.frameRate": 30 });
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    const q = asked["state"]["question"];
    const save = (q["plan"]["planned"][0]["actions"] as ReadonlyArray<Rec>).find(
      (a) => a["code"] === "save_as_profile",
    )!;
    expect(save["changes"]).toEqual([
      { choice: "quality.frameRate", before: { value: "any", source: "automatic" }, after: 30 },
    ]);
    // It copies the task with what the answer, as composed, would write:
    // the add's own 30 fps kept, each prompt left as preselected, and
    // Interactive ended.
    const draft = save["call"]["batch"][0]["patch"]["copyOf"]["draft"];
    expect(save["call"]["batch"][0]["patch"]["copyOf"]).toEqual({ task: id, draft });
    expect(draft).toMatchObject({
      "*": "accepted",
      "quality.frameRate": 30,
      "quality.height": "accepted",
    });
    expect(draft).toEqual(q["answer"]["call"]["batch"][0]["patch"]["choices"]);
  }),
);

// Bug: the question's own Add without starting was composed, but a single
// video's record dropped it, so its pane ended in a Download with no arrow.
it.effect("a single video's record offers Add without starting beside Download", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h);
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    const actions = asked["state"]["question"]["actions"] as ReadonlyArray<Rec>;
    const paused = actions.find((a) => a["code"] === "answer_paused");
    const accept = actions.find((a) => a["code"] === "accept");
    expect(paused?.["call"]["batch"][0]["patch"]).toMatchObject({
      ...accept!["call"]["batch"][0]["patch"],
      want: "paused",
    });
  }),
);

it.effect(
  "skips an answer or a Discard read before another client answered, as changed since",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* interactive(h);
      yield* h.probe(separate);
      const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      const accept = asked["state"]["question"]["actions"].find((a: Rec) => a["code"] === "accept");
      const other = answerWith(asked["state"]["question"], { "quality.height": 720 });
      expect((yield* send(h, accept))["results"][0]["outcome"]).toBe("changed");
      const stale = yield* send(h, other);
      expect(stale["results"][0]["skipped"][0]["code"]).toBe("changed_since");
      const discard = asked["state"]["question"]["actions"].find(
        (a: Rec) => a["code"] === "discard",
      );
      expect((yield* send(h, discard))["results"][0]["skipped"][0]["code"]).toBe("changed_since");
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

// The one editor's rows read what the core says of the answer as drafted.
it.effect(
  "a draft answer's plan says what its picks come to, and keeps a height Audio only doesn't use, with why, as no change",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* interactive(h);
      yield* h.probe(separate);
      const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      const q = asked["state"]["question"];
      const planOf = (fills: Obj) =>
        Effect.map(
          h.call("plan", { of: answerWith(q, fills).call }),
          (r) => r["planned"][0] as Rec,
        );
      // v1080 and the sound, 10 bytes each.
      expect((yield* planOf({}))["size"]).toEqual({ bytes: 20 });
      const audio = yield* planOf({ kind: "audio", "quality.height": 720 });
      expect(audio["size"]).toEqual({ bytes: 10 });
      expect(audio["choices"]["quality.height"]).toMatchObject({
        value: 720,
        inactive: { code: "not_for_kind", params: { kind: "audio" } },
      });
      const saved = (audio["actions"] as ReadonlyArray<Rec>).find(
        (x) => x["code"] === "save_as_profile",
      );
      expect((saved!["changes"] as ReadonlyArray<Rec>).map((r) => r["choice"])).toEqual(["kind"]);
    }),
);

it.effect("refuses an answer while its question is still being looked up", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h);
    const before = yield* h.record(id);
    const r = yield* h.write(id, { pick: {}, choices: { kind: "accepted" } });
    expect(r.skipped.map((s) => s.code)).toEqual(["question_pending"]);
    const after = yield* h.record(id);
    expect(after["revision"]).toBe(before["revision"]);
    expect(after["state"]["question"]).toMatchObject({ pending: true });
  }),
);

it.effect(
  "marks Discard as deleting, and leaves no add or task once a question is discarded before any output started",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* interactive(h);
      const pending = yield* h.record(id);
      const discard = pending["state"]["question"]["actions"].find(
        (a: Rec) => a["code"] === "discard",
      );
      expect(discard["deletes"]).toBe(true);
      const r = yield* send(h, discard);
      expect(r["results"][0]["outcome"]).toBe("changed");
      expect((yield* h.call("get", { ref: { _tag: "add", key } }))["_tag"]).toBe("absent");
      expect((yield* h.call("get", { ref: { _tag: "task", id } }))["_tag"]).toBe("absent");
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

it.effect("closes a question an edit answers, and opens another when one asks again", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { "quality.height": "ask" } });
    yield* h.probe(separate);
    const first = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* h.write(id, { choices: { "quality.height": 720 } });
    const f = yield* Queue.take(h.fetches);
    expect(formatsOf(f.picks)).toEqual(["a", "v720"]);
    expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
    yield* TestClock.adjust("1 second");
    yield* h.write(id, { choices: { "names.item": "ask" } });
    const again = yield* h.record(id);
    expect(again["state"]["question"]["prompts"].map((p: Rec) => p["choice"])).toEqual([
      "names.item",
    ]);
    expect(again["state"]["question"]["step"]).toBe(`${id}.1.deliver`);
    // A round of its own, opened when the edit asked.
    expect(Date.parse(again["state"]["question"]["opened"])).toBeGreaterThan(
      Date.parse(first["state"]["question"]["opened"]),
    );
  }),
);

it.effect(
  "a question's prompt describes its choice as the contract does, a folder level's included",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { "names.list": "ask", "names.item": "ask" } });
      yield* h.probe(separate);
      const r = yield* h.until(id, (r) => r["state"]["question"]?.["prompts"]?.length > 0);
      expect(
        r["state"]["question"]["prompts"].map((p: Rec) => [p["choice"], p["message"]]),
      ).toEqual([
        ["names.list", choiceMessages["names.list"]],
        ["names.item", choiceMessages["names.item"]],
      ]);
    }),
);

it.effect("a question's height prompt says it acts only while the kind asked keeps a picture", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { kind: "ask", "quality.height": "ask" } });
    yield* h.probe(separate);
    const r = yield* h.until(id, (r) => r["state"]["question"]?.["prompts"]?.length > 0);
    expect(
      r["state"]["question"]["prompts"].map((p: Rec) => [p["choice"], p["actsWhile"]]),
    ).toEqual([
      ["kind", undefined],
      ["quality.height", [[{ choice: "kind", values: ["as_served", "video", "picture"] }]]],
    ]);
  }),
);

it.effect("runs a question's probe past Pause downloads and 3 past the probe slots", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
    const { id: plain } = yield* h.add();
    expect((yield* h.record(plain))["state"]["wait"]).toMatchObject({
      _tag: "paused",
      by: "queue",
    });
    const { id } = yield* interactive(h);
    const p = yield* Queue.take(h.probes);
    expect([p.step.task, p.extra]).toEqual([id, 3]);
    // Answered, its download waits for the queue like any other.
    yield* h.probed(p, separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* send(
      h,
      asked["state"]["question"]["actions"].find((a: Rec) => a["code"] === "accept"),
    );
    // A later question's probe is offered after anything readied before it.
    const { id: later } = yield* interactive(h);
    expect((yield* Queue.take(h.probes)).step.task).toBe(later);
    expect(yield* Queue.size(h.fetches)).toBe(0);
    expect((yield* h.record(id))["state"]["wait"]).toMatchObject({ _tag: "paused", by: "queue" });
    yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "go" } }] });
    expect((yield* Queue.take(h.fetches)).step.task).toBe(id);
  }),
);

// What Quit shows before it stops the core (ARCHITECTURE.md, Daemon,
// "Lifetime"): the started downloads a stop interrupts, which a pause
// already stopped.
it.effect("counts in the queue's ifStopped the started tasks no pause holds", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const queue = () => h.call("get", { ref: { _tag: "queue" } });
    expect((yield* queue())["ifStopped"]).toEqual([]);
    const { id } = yield* h.add();
    yield* h.probed(yield* Queue.take(h.probes), separate);
    yield* Queue.take(h.fetches);
    // One not started yet: its probe runs, and no fetch has.
    yield* h.add();
    yield* Queue.take(h.probes);
    expect((yield* queue())["ifStopped"]).toEqual([
      {
        code: "running",
        params: { count: 1, of: { _tag: "task", where: { ids: [id] } } },
        message: "1 downloads stop and resume at the next start",
        onUpdate: true,
      },
    ]);
    const want = (ref: Rec, w: string) => h.call("edit", { batch: [{ ref, patch: { want: w } }] });
    yield* want({ _tag: "task", id }, "paused");
    expect((yield* queue())["ifStopped"]).toEqual([]);
    yield* want({ _tag: "task", id }, "go");
    yield* want({ _tag: "queue" }, "paused");
    expect((yield* queue())["ifStopped"]).toEqual([]);
  }),
);

// Every client reads the available update from the queue's record.
it.effect("carries the update Host found on the queue's record, with how to take it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const queue = () => h.call("get", { ref: { _tag: "queue" } });
    expect((yield* queue())["update"]).toBeUndefined();
    h.update.found = { version: "1.2.0", how: { code: "steps", params: { link: "https://d" } } };
    expect((yield* queue())["update"]).toEqual({
      version: "1.2.0",
      how: { code: "steps", params: { link: "https://d" }, message: "Update by hand" },
      state: "offered",
    });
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

it.effect(
  "an update whose download failed says so on the core's record to every client, with Install to try again, until the next Install",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const told = (q: Rec) =>
        (q["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "update_not_downloaded");
      h.update.found = { version: "1.2.0", how: { code: "from_app" } };
      h.update.state = {
        phase: "offered",
        failed: { why: "corrupt", at: Date.UTC(2026, 10, 13) * 1000 },
      };
      const failed = yield* h.call("get", { ref: { _tag: "queue" } });
      const fromPhone = yield* h.callFromPhone("get", { ref: { _tag: "queue" } });
      h.update.state = { phase: "downloading", done: 0, total: 100 };
      const again = yield* h.call("get", { ref: { _tag: "queue" } });
      expect({
        failed: told(failed),
        install: (failed["actions"] as ReadonlyArray<Rec>).some((a) => a["code"] === "update"),
        fromPhone: told(fromPhone).length,
        again: told(again),
      }).toEqual({
        failed: [
          {
            id: "update_not_downloaded:1.2.0",
            code: "update_not_downloaded",
            params: { version: "1.2.0", why: "corrupt" },
            message: "Arroxy 1.2.0 didn't download: the file didn't match the release",
            cause: "update",
            at: "2026-11-13T00:00:00.000000Z",
            actions: [expect.objectContaining({ code: "update", params: { version: "1.2.0" } })],
          },
        ],
        install: true,
        fromPhone: 1,
        again: [],
      });
    }),
);

// Host downloads what no step waits for only while the queue goes.
it.effect("tells its machine the queue's want at each start and each change", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const want = (w: "go" | "paused") =>
      h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: w } }] });
    const told = h.queueWants.length;
    yield* want("paused");
    yield* h.restart;
    yield* want("go");
    expect(h.queueWants.slice(told)).toEqual(["paused", "paused", "go"]);
  }),
);

it.effect("never asks again at a Retry what its question had answered", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h);
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* send(
      h,
      asked["state"]["question"]["actions"].find((a: Rec) => a["code"] === "accept"),
    );
    yield* Queue.take(h.fetches);
    yield* h.write(id, { want: "cancelled" });
    yield* h.write(id, { retry: true });
    yield* h.probe(separate);
    expect((yield* Queue.take(h.fetches)).step).toMatchObject({ task: id, epoch: 2 });
    expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
  }),
);

it.effect("reports an ask set on a choice its started step read as fixed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    yield* Queue.take(h.fetches);
    const r = yield* h.write(id, { choices: { "quality.height": "ask" } });
    expect(r.skipped).toEqual([
      expect.objectContaining({ code: "started", path: ["patch", "choices", "quality.height"] }),
    ]);
    expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
  }),
);

it.effect("holds a question's probe by the task's own pause", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h);
    const p = yield* Queue.take(h.probes);
    yield* h.write(id, { want: "paused" });
    expect(h.stopped).toContain(stepId(p.step));
    expect((yield* h.record(id))["state"]["wait"]).toMatchObject({ _tag: "paused", by: "task" });
  }),
);

// The core's message, which a client without the catalog shows, says what
// the client catalog's `wait.paused` says; the black-box suite compares them.
it.effect(
  "a paused wait's message names what paused it: the task itself, its add, or all downloads",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add();
      const message = function* () {
        return (yield* h.record(id))["state"]["wait"]["message"];
      };
      yield* h.write(id, { want: "paused" });
      expect(yield* message()).toBe("Paused");
      yield* h.write(id, { want: "go" });
      yield* h.call("edit", { batch: [{ ref: { _tag: "add", key }, patch: { want: "paused" } }] });
      expect(yield* message()).toBe("Paused with the rest of its add");
      yield* h.call("edit", { batch: [{ ref: { _tag: "add", key }, patch: { want: "go" } }] });
      yield* h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want: "paused" } }] });
      expect(yield* message()).toBe("Paused with all downloads");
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

// Bug: where a task's answers land was worked out from how many tasks its
// add had left, so once a sibling was removed an answer wrote the add's
// layer while the task's own `ask` stayed on top, and the question never closed.
it.effect(
  "lands an answer in the task's own layer when its add has two inputs, a sibling removed",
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
      const [id, sibling] = r.tasks.map((t) => t.id);
      yield* h.write(id!, { choices: { "quality.height": "ask" } });
      yield* h.write(sibling!, { remove: true });
      const c = yield* Queue.take(h.probes);
      yield* h.probed(c, separate);
      const asked = yield* h.until(id!, (x) => x["state"]["wait"]?.["_tag"] === "question");
      yield* send(h, answerWith(asked["state"]["question"], { "quality.height": 720 }));
      const f = yield* Queue.take(h.fetches);
      expect(formatsOf(f.picks)).toEqual(["a", "v720"]);
      const after = yield* h.record(id!);
      expect(after["state"]["question"]).toBeUndefined();
      expect(after["resolved"]["quality.height"]["value"]).toBe(720);
      expect(after["spec"]["choices"]["quality.height"]).toBe(720);
    }),
);

// Bug: an answer that changed no layer left the task's revision as it was,
// so a Discard read before it still removed the task.
it.effect("counts every answer in the task's revision, one that changes no choice too", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h);
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    const discard = asked["state"]["question"]["actions"].find((a: Rec) => a["code"] === "discard");
    yield* h.write(id, { pick: {} });
    expect((yield* h.record(id))["revision"]).not.toBe(asked["revision"]);
    expect((yield* send(h, discard))["results"][0]["skipped"][0]["code"]).toBe("changed_since");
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

// Bug: that an add was being removed lived only in memory, so a crash while
// its task's files moved left the add, and the task, once the move finished.
it.effect("removes an add whose task's move a crash cut short, once that move finishes", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id, key } = yield* h.add({ choices: { folder } });
    yield* h.probe(combined("18", 360));
    const crashed = yield* Deferred.make<void>();
    h.gates.crashDelivery = crashed;
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* Deferred.await(crashed);
    const r = yield* h.call("remove", { batch: [{ ref: { _tag: "add", key } }] });
    expect(r["results"][0]["outcome"]).toBe("removed");
    yield* h.restart;
    expect(yield* h.ending(id)).toBe("gone");
    expect((yield* h.call("get", { ref: { _tag: "add", key } }))["_tag"]).toBe("absent");
  }),
);

// ---- Questions: what the steps hold and the lanes, per step.

const pauseQueue = (h: Effect.Success<typeof setup>, want: "paused" | "go") =>
  h.call("edit", { batch: [{ ref: { _tag: "queue" }, patch: { want } }] });

it.effect("runs the probe of an explicit ask in the question lane, before any offer", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* pauseQueue(h, "paused");
    const { id } = yield* h.add({ choices: { "quality.height": "ask" } });
    const p = yield* Queue.take(h.probes);
    expect([p.step.task, p.extra]).toEqual([id, 3]);
  }),
);

it.effect("judges the lane per step: a question's later step leaves the fetch to the queue", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* pauseQueue(h, "paused");
    const { id } = yield* h.add({ choices: { "names.item": "ask" } });
    yield* h.probed(yield* Queue.take(h.probes), separate);
    const asked = yield* h.until(
      id,
      (r) =>
        r["state"]["question"]?.["pending"] === undefined && r["state"]["question"] !== undefined,
    );
    expect(asked["state"]["question"]["step"]).toBe(`${id}.1.deliver`);
    // A later question's probe is offered after anything readied before it.
    const { id: later } = yield* interactive(h);
    expect((yield* Queue.take(h.probes)).step.task).toBe(later);
    expect(yield* Queue.size(h.fetches)).toBe(0);
    yield* pauseQueue(h, "go");
    expect((yield* Queue.take(h.fetches)).step.task).toBe(id);
  }),
);

it.effect("shows a held question's probe as held, not paused by the queue it passes", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* pauseQueue(h, "paused");
    h.probeHolds.next = cooldown();
    const { id } = yield* interactive(h);
    const r = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "held");
    expect(r["state"]["wait"]["hold"]["code"]).toBe("cooldown");
    expect(r["state"]["question"]["pending"]).toBe(true);
  }),
);

it.effect("keeps a task unended while a question holds only a step its plan doesn't run", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({
      choices: { folder, "extras.description": "ask", "embed.cover": false },
    });
    yield* h.probe(rich());
    yield* h.fetched(yield* Queue.take(h.fetches));
    const waiting = yield* h.until(
      id,
      (r) =>
        r["state"]["wait"]?.["_tag"] === "question" &&
        r["outputs"].find((o: Rec) => o["output"] === "media")["state"] === "delivered",
    );
    expect(waiting["state"]["_tag"]).toBe("active");
    yield* send(
      h,
      waiting["state"]["question"]["actions"].find((a: Rec) => a["code"] === "accept"),
    );
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
  }),
);

it.effect("asks nothing in a rework epoch, whatever its layers ask", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({ choices: { folder } });
    yield* h.probe(combined("18", 360));
    yield* h.fetched(yield* Queue.take(h.fetches));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    yield* h.write(id, {
      choices: { "names.item": "ask", "embed.tags": false },
      retry: true,
      rework: ["media"],
    });
    // A question would hold its delivery: done is the proof none was asked.
    const again = yield* h.until(id, (r) => r["state"]["_tag"] === "done" && r["epoch"] === 2);
    // The asked name took what the layers below the ask give, unasked.
    expect(again["resolved"]["names.item"]).toMatchObject({
      value: "{title} [{id}]",
      source: "automatic",
    });
  }),
);

it.effect("never asks at a Retry what the files its fetch left fix: the folder", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({ choices: { folder } });
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
    yield* f.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { choices: { folder: "ask" } });
    yield* h.write(id, { retry: true });
    yield* h.probe(separate);
    expect((yield* Queue.take(h.fetches)).step).toMatchObject({ task: id, epoch: 2 });
    expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
  }),
);

it.effect("makes Discard the answer once an output started: a running fetch, or a had file", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({ choices: { folder, "embed.cover": false } });
    yield* h.probe(rich());
    const f = yield* Queue.take(h.fetches);
    yield* h.write(id, { choices: { "names.item": "ask" } });
    yield* send(h, actionOf(yield* h.record(id), "discard"));
    const kept = yield* h.record(id);
    expect(kept["state"]["question"]).toBeUndefined();
    expect(kept["resolved"]["names.item"]["asked"]).toBeUndefined();
    yield* h.fetched(f);
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    // A second task of the item has its file at `begin`, fetching nothing.
    const second = yield* h.add({
      choices: { folder, "extras.description": "ask", "embed.cover": false },
    });
    yield* h.probe(rich());
    const asked = yield* h.until(
      second.id,
      (r) =>
        r["state"]["question"] !== undefined &&
        r["outputs"].find((o: Rec) => o["output"] === "media")["state"] === "delivered",
    );
    expect(noticeCodes(asked)).toContain("duplicate");
    yield* send(h, actionOf(asked, "discard"));
    const done = yield* h.until(second.id, (r) => r["state"]["_tag"] === "done");
    expect(done["outputs"].map((o: Rec) => o["output"])).toEqual(["media"]);
  }),
);

it.effect("holds no started step when Interactive is set after the fetch began", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    yield* h.write(id, { choices: { "*": "ask" } });
    const r = yield* h.record(id);
    expect(r["state"]["question"]["step"]).toBe(`${id}.1.pass`);
    expect(h.stopped).not.toContain(stepId(f.step));
  }),
);

it("holds a subtitles-only task's main step before its extras", () => {
  const plan = resolve(
    {
      types: {},
      add: { kind: "subtitles", "subtitles.languages": ["en"], "extras.thumbnail": true },
    },
    rich(),
    { homes: homesOf("linux", path.join(os.tmpdir(), "home")), home: os.tmpdir() },
  );
  expect(stepsHeldBy(plan)(["subtitles", "thumbnail", "deliver"])).toEqual(["subtitles"]);
  expect(stepsHeldBy(plan)(["thumbnail", "deliver"])).toEqual(["thumbnail"]);
});

it("holds both of two extras' own steps, which run side by side, in the order a task lists its steps", () => {
  const plan = resolve(
    {
      types: {},
      add: { "extras.subtitles": true, "subtitles.languages": ["en"], "extras.thumbnail": true },
    },
    rich(),
    { homes: homesOf("linux", path.join(os.tmpdir(), "home")), home: os.tmpdir() },
  );
  expect(stepsHeldBy(plan)(["thumbnail", "subtitles", "deliver"])).toEqual([
    "subtitles",
    "thumbnail",
  ]);
});

it.effect("keeps ask and Interactive in a draft plan shows, and adds accepted as a value", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const inputs = [{ _tag: "link", url: "https://fake.test/one" }];
    const p = yield* h.call("plan", {
      of: { _tag: "add", inputs, choices: { "*": "ask", "quality.height": "ask" } },
    });
    expect(p["planned"][0]["choices"]["quality.height"]["asked"]).toEqual({ layer: "add" });
    // Interactive asks the kind over the sample offer, though nothing sets it.
    expect(p["planned"][0]["choices"]["kind"]["asked"]).toEqual({ layer: "add" });
    const added = yield* h.call("add", { inputs, choices: { "quality.height": "accepted" } });
    expect(added["outcome"]).toBe("created");
  }),
);

it.effect("keeps Interactive asking a choice an edit sets, its preselection the new value", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* interactive(h);
    yield* h.probe(separate);
    yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* h.write(id, { choices: { "quality.height": 720 } });
    const r = yield* h.record(id);
    const height = r["state"]["question"]["prompts"].find(
      (p: Rec) => p["choice"] === "quality.height",
    );
    expect(height["preselected"]).toBe(720);
    expect(r["state"]["wait"]["_tag"]).toBe("question");
  }),
);

// ---- Discard as the core decides it when it runs.

const actionOf = (r: Rec, code: string) =>
  (r["state"]["question"]["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)!;

// Bug: a round that ended unanswered, as when its probe failed, counted as
// an answer, so Discard after a Retry was the answer that starts the download.
it.effect("removes the add on Discard after a Retry of a lookup that failed unanswered", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* interactive(h);
    const c = yield* Queue.take(h.probes);
    yield* c.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { retry: true });
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* send(h, actionOf(asked, "discard"));
    expect((yield* h.call("get", { ref: { _tag: "add", key } }))["_tag"]).toBe("absent");
  }),
);

// Bug: Discard was composed when the question was read, so two cards of a
// two-input add, each Discarded from a read made before either ran, both
// removed only their task and left an add with none.
it.effect("removes the add once Discard removes its last task, whatever each card read", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const added = yield* h.call("add", {
      inputs: [
        { _tag: "link", url: "https://fake.test/one" },
        { _tag: "link", url: "https://fake.test/two" },
      ],
      choices: { "*": "ask" },
    });
    const ids = (added["tasks"] as ReadonlyArray<Rec>).map((t) => t["ref"]["id"] as string);
    // Two items, each its own download.
    for (let n = 0; n < 2; n++) {
      const c = yield* Queue.take(h.probes);
      yield* h.probed(c, separate, "fake", c.link.split("/").pop());
    }
    const reads = yield* Effect.forEach(ids, (id) =>
      h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question"),
    );
    const key = added["add"]["key"];
    yield* send(h, actionOf(reads[0]!, "discard"));
    // A start after it finishes nothing more: the add was never being removed.
    yield* h.restart;
    // The add's other task is left: only the first goes.
    expect((yield* h.call("get", { ref: { _tag: "add", key } }))["_tag"]).toBe("add");
    expect((yield* h.call("get", { ref: { _tag: "task", id: ids[1] } }))["_tag"]).toBe("task");
    yield* send(h, actionOf(reads[1]!, "discard"));
    expect((yield* h.call("get", { ref: { _tag: "add", key } }))["_tag"]).toBe("absent");
  }),
);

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
    const { id } = yield* h.add({ choices: { folder, "names.item": "ask" } });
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

// Bug: when `begin` found the item had while a question kept the task
// open, the task changed with no event, so a watch kept showing it queued
// with nothing delivered.
it.effect(
  "tells a watch that `begin` found the item had while a question keeps the task open",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "out");
      const { id: first } = yield* h.add({ choices: { folder } });
      yield* h.probe(combined("18", 360));
      yield* h.fetched(yield* Queue.take(h.fetches));
      yield* h.until(first, (r) => r["state"]["_tag"] === "done");
      const { id } = yield* h.add({ choices: { folder, "names.item": "ask" } });
      const g = yield* h.holdBegin;
      yield* h.probe(combined("18", 360));
      yield* Deferred.await(g.entered);
      // A watch that read the task before `begin` went on learns of it from
      // the next event alone.
      const changes = (yield* h.hub.since(h.hub.current()))!;
      yield* Deferred.succeed(g.go, undefined);
      const told = yield* changes.pipe(
        Stream.filter((e) => "change" in e && e.change.type === "task" && e.change.key === id),
        Stream.mapEffect(() => h.record(id)),
        Stream.runHead,
        Effect.scoped,
      );
      const r = Option.getOrThrow(told);
      expect(r["outputs"].find((o: Rec) => o["output"] === "media")["state"]).toBe("delivered");
      expect(r["state"]["question"]["step"]).toBe(`${id}.1.deliver`);
    }),
);

it.effect(
  "makes Discard the answer, not marked as deleting, after an earlier round was answered, before any output",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ choices: { "quality.height": "ask" } });
      yield* h.probe(separate);
      const first = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      yield* pauseQueue(h, "paused"); // so the fetch the answer readies never starts
      yield* send(h, answerWith(first["state"]["question"], { "quality.height": 720 }));
      yield* h.write(id, { choices: { kind: "ask" } });
      const second = yield* h.until(
        id,
        (r) => r["state"]["question"]?.["prompts"]?.[0]?.["choice"] === "kind",
      );
      expect(actionOf(second, "discard")["deletes"]).toBeUndefined();
      yield* send(h, actionOf(second, "discard"));
      expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
      yield* pauseQueue(h, "go");
      expect((yield* Queue.take(h.fetches)).step.task).toBe(id);
    }),
);

it.effect("lands an answer in its own task's layer when its add has two inputs", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const r = yield* h.tasks.add(
      {
        inputs: [
          { _tag: "link", url: "https://fake.test/one" },
          { _tag: "link", url: "https://fake.test/two" },
        ],
        choices: { "quality.height": "ask" },
      } as never,
      h.session,
    );
    if (r._tag !== "created") throw new Error("not created");
    const id = r.tasks[0]!.id;
    // Two items, each its own download.
    for (let n = 0; n < 2; n++) {
      const c = yield* Queue.take(h.probes);
      yield* h.probed(c, separate, "fake", c.link.split("/").pop());
    }
    const asked = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "question");
    yield* send(h, answerWith(asked["state"]["question"], { "quality.height": 720 }));
    expect((yield* h.record(id))["spec"]["choices"]).toEqual({ "quality.height": 720 });
    const add = yield* h.call("get", { ref: { _tag: "add", key: r.key } });
    expect(add["spec"]["choices"]).toEqual({ "quality.height": "ask" });
  }),
);

it.effect(
  "makes an answer stale once the add's own layer changes, its only task's revision counting it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* interactive(h);
      yield* h.probe(separate);
      const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      yield* h.call("edit", {
        batch: [{ ref: { _tag: "add", key }, patch: { choices: { "quality.height": 720 } } }],
      });
      const r = yield* send(h, actionOf(asked, "accept"));
      expect(r["results"][0]["skipped"][0]["code"]).toBe("changed_since");
    }),
);

it.effect("asks the kind at a Retry whose carried files fix only the folder", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "out");
    const { id } = yield* h.add({ choices: { folder } });
    yield* h.probe(separate);
    const f = yield* Queue.take(h.fetches);
    fs.writeFileSync(path.join(f.work, "v1080.part"), "half");
    yield* f.end({
      _tag: "failed",
      failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
    });
    yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
    yield* h.write(id, { choices: { kind: "ask" } });
    yield* h.write(id, { retry: true });
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    expect(asked["state"]["question"]["prompts"].map((p: Rec) => p["choice"])).toEqual(["kind"]);
  }),
);

it.effect("keeps an add whose only task is removed by a plain removal", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add();
    yield* h.write(id, { remove: true });
    expect((yield* h.call("get", { ref: { _tag: "add", key } }))["_tag"]).toBe("add");
  }),
);

it.effect("plans a one-input add's task's draft in the add's layer, where its answers land", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add();
    const p = yield* h.call("plan", {
      of: {
        _tag: "edit",
        batch: [{ ref: { _tag: "task", id }, patch: { choices: { "quality.height": "ask" } } }],
      },
    });
    expect(p["planned"][0]["choices"]["quality.height"]["asked"]).toEqual({ layer: "add" });
  }),
);

// The window shows, clears and previews a download's own choices
// from its record, so the record reads back the layer its edits write.
it.effect(
  "an add's only task reads back the add's layer its edits write, its own values marked, the one its started fetch hides as the one after it, and says they reach only it once its link is looked up",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add({ choices: { "quality.height": 1080 } });
      expect(yield* h.record(id)).toMatchObject({
        spec: { choices: { "quality.height": 1080 } },
        choicesReach: "unknown",
      });
      yield* h.probe(separate);
      yield* Queue.take(h.fetches); // its offer is recorded
      yield* h.write(id, { choices: { "quality.height": 720 } });
      const edited = yield* h.record(id);
      expect(edited).toMatchObject({
        spec: { choices: { "quality.height": 720 } },
        choicesReach: "task",
      });
      expect(edited["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "started",
        own: { later: 720 },
      });
      expect(edited["resolved"]["kind"]["own"]).toBeUndefined();
      // An edit through the add tells the task's watchers.
      const from = h.hub.current();
      yield* h.tasks.writeAdd(
        key,
        { choices: { "quality.height": null } },
        undefined,
        h.session,
        false,
      );
      expect(yield* h.changesSince(from)).toContain(`task:${id}`);
      expect((yield* h.record(id))["spec"]).toEqual({});
    }),
);

// Only an answer makes Discard the answer: a round an edit closed counts as none.
it.effect("removes the task on Discard after a round an edit closed, no answer having come", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add({ choices: { "quality.height": "ask" } });
    yield* h.probe(separate);
    yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* pauseQueue(h, "paused"); // so the fetch the edit readies never starts
    yield* h.write(id, { choices: { "quality.height": 720 } });
    yield* h.write(id, { choices: { kind: "ask" } });
    const asked = yield* h.until(
      id,
      (r) => r["state"]["question"]?.["prompts"]?.[0]?.["choice"] === "kind",
    );
    yield* send(h, actionOf(asked, "discard"));
    expect((yield* h.call("get", { ref: { _tag: "add", key } }))["_tag"]).toBe("absent");
  }),
);

it.effect("refuses a Discard that would answer a question still being looked up", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { "quality.height": "ask" } });
    yield* h.probe(separate);
    const asked = yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* send(h, actionOf(asked, "accept"));
    yield* Queue.take(h.fetches);
    yield* h.write(id, { want: "cancelled" });
    yield* h.write(id, { choices: { "names.item": "ask" } });
    yield* h.write(id, { retry: true });
    const pending = yield* h.until(id, (r) => r["state"]["question"]?.["pending"] === true);
    const r = yield* send(h, actionOf(pending, "discard"));
    expect(r["results"][0]["skipped"][0]["code"]).toBe("question_pending");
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

it.effect("changes nothing on Discard of a task with no question, none ever or one answered", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id: asked } = yield* h.add({ choices: { "quality.height": "ask" } });
    yield* h.probe(separate);
    const q = yield* h.until(asked, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* send(h, actionOf(q, "accept"));
    expect((yield* h.write(asked, { discard: true })).unchanged).toEqual([asked]);
    const { id } = yield* h.add();
    expect((yield* h.write(id, { discard: true })).unchanged).toEqual([id]);
    for (const t of [id, asked]) expect((yield* h.record(t))["ref"]["id"]).toBe(t);
  }),
);

// The answer marks only the round it answered: an earlier one an edit
// closed stays unanswered.
it.effect("marks only the open round answered, never an earlier one an edit closed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add({ choices: { "quality.height": "ask" } });
    yield* h.probe(separate);
    yield* pauseQueue(h, "paused"); // so no fetch starts
    yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
    yield* h.write(id, { choices: { "quality.height": 720 } }); // closed by an edit
    yield* h.write(id, { choices: { kind: "ask" } });
    const second = yield* h.until(
      id,
      (r) => r["state"]["question"]?.["prompts"]?.[0]?.["choice"] === "kind",
    );
    yield* send(h, actionOf(second, "accept"));
    const rounds = yield* h.sql<{ round: number; answered: number | null }>`
      SELECT round, answered FROM tasks_questions WHERE task = ${id} ORDER BY round`;
    expect(rounds.map((r) => [r.round, r.answered])).toEqual([
      [1, null],
      [2, 1],
    ]);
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
// only its own choices, and a database that existed before it has none.
it.effect("a person's window starts the device's first start, and its Dismiss ends it", () =>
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
        { place: "downloads", types: ["general"] },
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
    yield* h.call("edit", { batch: first!["actions"][0]["call"]["batch"] });
    // The other device is told its steps lost the core's part, without a write of its own.
    expect((yield* onPhone)["_tag"]).not.toBe("live");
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
  "a second device whose window opens after the first start ended is asked its own steps once, and never the core's questions again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const welcomes = (id: string) =>
        Effect.map(h.callFromPhone("get", { ref: { _tag: "device", id } }), (d) =>
          (d["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "welcome"),
        );
      yield* h.front.sessionOpened(h.session, undefined);
      const [first] = yield* h
        .call("get", { ref: { _tag: "device", id: h.device } })
        .pipe(
          Effect.map((d) =>
            (d["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "welcome"),
          ),
        );
      yield* h.call("edit", { batch: first!["actions"][0]["call"]["batch"] });
      // A device paired after that: its window opening starts its own first start.
      yield* h.sql`INSERT INTO settings_devices (id, name, active_profile)
        VALUES ('d_phone', 'Phone', 'plain')`;
      expect(yield* welcomes("d_phone")).toEqual([]);
      yield* h.front.sessionOpened(h.phone as never, undefined);
      const [own] = yield* welcomes("d_phone");
      expect(own).toMatchObject({
        params: { steps: ["welcome", "downloads", "background"], asks: [] },
        actions: [{ code: "dismiss" }],
      });
      // Finishing it ends only this device's: opening again asks nothing.
      yield* h.callFromPhone("edit", { batch: own!["actions"][0]["call"]["batch"] });
      yield* h.front.sessionOpened(h.phone as never, undefined);
      expect(yield* welcomes("d_phone")).toEqual([]);
      // A third device still gets its own, since the core's first start is long over.
      yield* h.sql`INSERT INTO settings_devices (id, name, active_profile)
        VALUES ('d_tablet', 'Tablet', 'plain')`;
      yield* h.front.sessionOpened({ device: "d_tablet", client: "phone" } as never, undefined);
      const [third] = yield* welcomes("d_tablet");
      expect(third).toMatchObject({ params: { steps: ["welcome", "downloads", "background"] } });
    }),
);

it.effect("a database from before first start shows no one a wizard", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.sql`UPDATE host_heartbeat SET first_start = 0`;
    yield* h.front.sessionOpened(h.session, undefined);
    const d = yield* h.call("get", { ref: { _tag: "device", id: h.device } });
    expect(d["notices"]).toEqual([]);
  }),
);

it.effect("a session's reported OS locale becomes its device's locale", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.front.sessionOpened(h.session, "uk-UA");
    const device = yield* h.call("get", { ref: { _tag: "device", id: h.device } });
    expect(device["spec"]["locale"]).toBe("uk-UA");
  }),
);

it.effect(
  "an item's thumbnail is got as its picture's bytes and type, and absent, with the reason, while Sites has none to give",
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
        hold: { code: "route_down", movedBy: "core", startNow: false, tryNow: false } as never,
      });
      expect(yield* h.call("get", { ref })).toMatchObject({
        _tag: "absent",
        ref,
        message: expect.stringContaining("route_down"),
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

it.effect(
  "a download its add pauses offers Resume its add with how many of the add's downloads that lets go, which a download paused by itself or ended is not",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const links = ["one", "two", "three"].map((id) => ({
        _tag: "link",
        url: `https://fake.test/${id}`,
      }));
      const added = yield* h.call("add", { inputs: links, want: "paused" });
      const ids = (added["tasks"] as ReadonlyArray<{ ref: { id: string } }>).map((t) => t.ref.id);
      const resume = (id: string) =>
        Effect.map(h.record(id), (r) =>
          (r["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "resume_add"),
        );
      expect((yield* resume(ids[0]!))?.["reach"]).toEqual({
        count: 3,
        of: {
          _tag: "task",
          where: { add: [(yield* h.record(ids[0]!))["add"]], pausedBy: ["add"] },
        },
      });
      // Held by its own pause, one is no longer the add's to let go.
      yield* h.write(ids[1]!, { want: "paused" });
      expect((yield* resume(ids[0]!))?.["reach"]).toMatchObject({ count: 2 });
      yield* h.write(ids[2]!, { want: "cancelled" });
      yield* h.until(ids[2]!, (r) => r["state"]["_tag"] === "cancelled");
      expect((yield* resume(ids[0]!))?.["reach"]).toMatchObject({ count: 1 });
    }),
);

// Every failed download in one action, from any client: the queue's
// record offers Retry while any download failed, with how many.
it.effect(
  "while any download failed, the queue offers Retry, with how many failed downloads it retries, those removed at their site left out; its call retries each it counted",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const retry = Effect.map(h.call("get", { ref: { _tag: "queue" } }), (q) =>
        (q["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "retry"),
      );
      expect(yield* retry).toBeUndefined();
      const failed: Array<string> = [];
      for (const item of ["f1", "f2"]) {
        const t = yield* h.add();
        yield* h.probe(separate, "fake", item);
        yield* h.fetched(yield* Queue.take(h.fetches));
        h.fail.next = true;
        yield* h.until(t.id, (r) => r["state"]["_tag"] === "failed");
        failed.push(t.id);
      }
      // Removed at its site: Check again's, never Retry's.
      const gone = yield* h.add();
      yield* (yield* Queue.take(h.probes)).end({ _tag: "gone" });
      yield* h.until(gone.id, (r) => r["state"]["failure"]?.["code"] === "gone");
      const offered = (yield* retry)!;
      expect(offered["reach"]["count"]).toBe(2);
      const listed = yield* h.call("find", { of: offered["reach"]["of"] });
      expect((listed["records"] as ReadonlyArray<Rec>).map((r) => r["ref"]["id"]).sort()).toEqual(
        [...failed].sort(),
      );
      const { _tag: method, ...call } = offered["call"] as Rec;
      yield* h.call(method, call);
      for (const id of failed) yield* h.until(id, (r) => r["state"]["_tag"] !== "failed");
      expect((yield* h.record(gone.id))["state"]["_tag"]).toBe("failed");
      expect(yield* retry).toBeUndefined();
    }),
);

// ARCHITECTURE.md, Waits, "The queue's pause has one way back".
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

it.effect(
  "a task's watch says the view it read the task at, in its snapshot and in its changes, which grows with each change, and a watch of tasks started after a change reads at a larger view still",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add();
      const next = yield* h.watch({ of: { _tag: "task", id } });
      const views: Array<unknown> = [];
      let e = yield* next;
      while (e["_tag"] !== "live") {
        if (e["_tag"] === "record") views.push(e["view"]);
        e = yield* next;
      }
      expect(views.length).toBeGreaterThan(0);
      for (const v of views) expect(v).toEqual(expect.any(Number));
      const before = Math.max(...(views as Array<number>));
      yield* h.write(id, { want: "cancelled" });
      let after: unknown;
      while (after === undefined) {
        const r = yield* next;
        if (r["_tag"] === "record") after = r["view"];
      }
      expect(after).toEqual(expect.any(Number));
      expect(after as number).toBeGreaterThan(before);
      const all = yield* h.watch({ of: { _tag: "task", where: { ids: [id] } } });
      let snap: unknown;
      while (snap === undefined) {
        const r = yield* all;
        if (r["_tag"] === "record") snap = r["view"];
      }
      expect(snap as number).toBeGreaterThan(after as number);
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
  "a link with no video under a video profile asks which profile to make it under instead of failing, offers the profiles that fit what it has, and goes on under the one answered, for that task alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add({ profile: "builtin.1080p" });
      yield* h.probe(soundOnly());
      const asking = yield* h.until(id, (r) => r["state"]["question"]?.["prompts"]?.length > 0);
      expect(asking["state"]["_tag"]).not.toBe("failed");
      const q = asking["state"]["question"] as Rec;
      const prompt = q["prompts"][0] as Rec;
      expect(prompt).toMatchObject({
        _tag: "missing",
        kind: "video",
        has: ["audio"],
        from: "profile",
        preselected: "builtin.audio",
        why: { code: "kind_missing" },
      });
      const offered = (prompt["options"] as ReadonlyArray<Rec>).map((o) => o["value"]);
      // What can make it, never what asks for video, and no profile asks nothing of it twice.
      expect(offered).toEqual(expect.arrayContaining(["builtin.everything", "builtin.audio"]));
      expect(offered).not.toContain("builtin.subtitles");
      expect(offered).not.toContain("builtin.1080p");
      expect(offered).not.toContain("builtin.images");
      // Nothing takes it for the person: there is no Accept.
      expect((asking["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).not.toContain(
        "accept",
      );
      expect(q["answer"]).toBeDefined();
      const call = structuredClone(q["answer"]["call"]);
      call.batch[0].patch.profile = "builtin.audio";
      const { _tag, ...payload } = call;
      yield* h.call(_tag, payload);
      yield* h.fetched(yield* Queue.take(h.fetches));
      const done = yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      expect(done["resolved"]["kind"]).toMatchObject({ value: "audio" });
    }),
);

it.effect(
  "a look-up add's own Download of a link with no video asks what to make of it, and leaves the task waiting for the person, never failing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // The paste of the link, under a video profile.
      const plan = yield* h.call("plan", {
        of: { _tag: "links", inputs: [{ _tag: "link", url: "https://fake.test/one" }] },
      });
      const look = (plan["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "look_up")!;
      const { _tag, ...payload } = look["call"];
      const r = yield* h.call("add", { ...payload, profile: "builtin.1080p" });
      const pasted = {
        key: r["add"]["key"] as string,
        id: (r["tasks"] as ReadonlyArray<Rec>)[0]!["ref"]["id"] as string,
      };
      yield* h.probed(yield* Queue.take(h.probes), soundOnly());
      const download = yield* addAction(h, pasted.key, "accept");
      expect(download).toBeDefined();
      yield* send(h, download!);
      const asking = yield* h.until(
        pasted.id,
        (r) => r["state"]["question"]?.["prompts"]?.[0]?.["_tag"] === "missing",
      );
      expect(asking["state"]["_tag"]).not.toBe("failed");
      expect((asking["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).not.toContain(
        "accept",
      );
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
