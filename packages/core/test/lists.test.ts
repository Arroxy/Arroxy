import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { StatementSync } from "node:sqlite";
import type { Fetched, ListHeader, Offer } from "@arroxy/engine/values";
import { decodeStrict } from "@arroxy/contract/decode";
import { AnyRecord, strayActions } from "@arroxy/contract/records";
import { EntryWhere, ItemWhere } from "@arroxy/contract/refs";
import { expect, it } from "@effect/vitest";
import {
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
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { theDisk } from "./disk.ts";
import { fileOps } from "../src/files.ts";
import { type Dispatcher, makeDispatcher } from "../src/dispatcher.ts";
import { type FolderState, folderOffline, homesOf, makeHost } from "../src/host.ts";
import { type Change, makeHub } from "../src/hub.ts";
import { type ItemKey, makeLibrary } from "../src/library.ts";
import type { Media } from "../src/media.ts";
import type { OutputInput } from "../src/media-outputs.ts";
import {
  type Ended,
  type Failed,
  type Hold,
  type StepRef,
  stepId,
  taskOfStepId,
} from "../src/model.ts";
import { titleOnly } from "../src/names.ts";
import { makeOldFiles } from "../src/old-files.ts";
import { makeSettings } from "../src/settings.ts";
import {
  type FetchData,
  type Probed,
  type Recognized,
  type SiteEnded,
  type Sites,
  type SitesWalk,
  type WalkRow,
} from "../src/sites.ts";
import { fixedMounts } from "./mounts.ts";
import { rules, siteKeys } from "./rules.ts";
import { makeStampClock } from "../src/clock.ts";
import type { Told } from "../src/log.ts";
import type { Playing } from "../src/playing.ts";
import {
  makeTasks,
  type TaskGroupKey,
  type TaskPatch,
  type TaskRef,
  type Tasks,
  type TaskSort,
  type TaskWhere,
} from "../src/tasks.ts";
import { type Micros, now, rfc3339 } from "../src/time.ts";
import { damage } from "./damage.ts";
import { openFresh } from "./fresh.ts";

type Obj = { readonly [k: string]: unknown };
type Rec = { readonly [k: string]: any };

// A list task's walk (lists.ts) through Tasks, on a real database,
// Library, Settings and Dispatcher, with Sites faked: the test plays the
// downloader, taking each probe as it starts and reporting the list and
// its rows through the walk's handler, then ending the probe.  Media is
// never reached: no entry's task gets past its probe here.  Expected values
// are the rules of ARCHITECTURE.md's Lists and Questions sections.
interface FetchCall {
  readonly step: StepRef;
  readonly picks: ReadonlyArray<unknown>;
  readonly work: string;
  readonly end: (e: SiteEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>;
}
interface FilesCall {
  readonly input: OutputInput;
  readonly end: (
    e: Ended<{ files: ReadonlyArray<{ path: string }>; notices: [] }>,
  ) => Effect.Effect<void>;
}
interface ProbeCall {
  readonly step: StepRef;
  // The hub's newest event when it started.
  readonly seq: number;
  readonly link: string;
  readonly walk?: SitesWalk;
  readonly item?: ItemKey;
  readonly fromList?: string;
  readonly watching?: boolean;
  readonly end: (e: SiteEnded<Probed>) => Effect.Effect<void>;
}

// Set on the fiber whose reads of the layers `layerReads` counts, so the
// planning other fibers do meanwhile never adds to them.
const CountsHere = Context.Reference<boolean>("lists.test/CountsHere", {
  defaultValue: () => false,
});

// The most `setup`'s core keeps of a list no one has seen, where a test sets
// it, else the core's own: a slow machine takes many seconds to add a thousand.
const UnseenKeeps = Context.Reference<number | undefined>("lists.test/UnseenKeeps", {
  defaultValue: () => undefined,
});

// The statements run from here on that count a list's entries, whichever
// table holds them.
const countsMade = Effect.map(
  Effect.acquireRelease(
    Effect.sync(() => {
      const made = { n: 0 };
      const all = StatementSync.prototype.all;
      StatementSync.prototype.all = function (this: StatementSync, ...args) {
        if (/count\(\*\).*list_site = /is.test(this.sourceSQL)) made.n++;
        return all.apply(this, args as Parameters<typeof all>);
      };
      return { made, all };
    }),
    ({ all }) => Effect.sync(() => void (StatementSync.prototype.all = all)),
  ),
  ({ made }) =>
    () =>
      made.n,
);

// The rows of walks (`tasks_walked`) the statements run from here on answer.
const walkedRowsRead = Effect.map(
  Effect.acquireRelease(
    Effect.sync(() => {
      const read = { n: 0 };
      const all = StatementSync.prototype.all;
      StatementSync.prototype.all = function (this: StatementSync, ...args) {
        const rows = all.apply(this, args as Parameters<typeof all>);
        if (this.sourceSQL.includes("FROM tasks_walked")) read.n += rows.length;
        return rows;
      };
      return { read, all };
    }),
    ({ all }) => Effect.sync(() => void (StatementSync.prototype.all = all)),
  ),
  ({ read }) =>
    () =>
      read.n,
);

// How SQLite reads the tables for each statement run from here on: the
// steps of its plan, by the statement.
const plansMade = Effect.map(
  Effect.acquireRelease(
    Effect.sync(() => {
      const asked = new Set<string>();
      const all = StatementSync.prototype.all;
      StatementSync.prototype.all = function (this: StatementSync, ...args) {
        asked.add(this.sourceSQL);
        return all.apply(this, args as Parameters<typeof all>);
      };
      return { asked, all };
    }),
    ({ all }) => Effect.sync(() => void (StatementSync.prototype.all = all)),
  ),
  ({ asked }) =>
    (h: Setup) =>
      Effect.gen(function* () {
        const made = [...asked].filter((q) => /^\s*(SELECT|WITH)\b/i.test(q));
        const plans: Array<{ readonly asks: string; readonly steps: ReadonlyArray<string> }> = [];
        for (const q of made)
          plans.push({
            asks: q,
            steps: (yield* h.sql.unsafe<{ detail: string }>(`EXPLAIN QUERY PLAN ${q}`)).map(
              (r) => r.detail,
            ),
          });
        return plans;
      }),
);

const setup = Effect.gen(function* () {
  const unseenKeeps = yield* UnseenKeeps;
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-lists-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openFresh(dir);
  if (db._tag !== "open") return yield* Effect.die(db.failure);
  // The next change `logging.next` names waits before it is logged, with
  // those logged together with it: `entered` once it is committed, until
  // `go`.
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
  const hub: typeof logs = {
    ...logs,
    publish: (c) => Effect.andThen(waits([c]), logs.publish(c)),
    publishAll: (cs) => {
      const all = [...cs];
      return Effect.andThen(waits(all), logs.publishAll(all));
    },
  };
  const holdLog = (match: (c: Change) => boolean) =>
    Effect.gen(function* () {
      const g = { match, entered: yield* Deferred.make<void>(), go: yield* Deferred.make<void>() };
      logging.next = g;
      return g;
    });
  const settings = makeSettings(db.sql, hub);
  // Each read of the layers a task resolves from, which every task a record
  // looks at costs one of, made where `CountsHere` is set.
  const layerReads = { n: 0 };
  const countedSettings: typeof settings = {
    ...settings,
    layers: (...a) =>
      Effect.flatMap(CountsHere, (here) => {
        if (here) layerReads.n++;
        return settings.layers(...a);
      }),
  };
  let dispatcher: Dispatcher | undefined;
  const wake = (k: string) => (dispatcher === undefined ? Effect.void : dispatcher.wake(k));
  const host = makeHost(wake, undefined, {
    home: path.join(dir, "home"),
    mounts: fixedMounts,
    dispatcher: () => dispatcher,
  });
  // Folders a test takes offline: Library's look before it writes there
  // holds, as Host's does for a drive that isn't mounted.
  const offline = new Set<string>();
  // Folders on a drive that answers slowly: Library's look before it
  // writes there waits until the test opens the folder's gate, as a look
  // on a busy or sleeping drive waits, short of Host's guard.
  const slow = new Map<string, Deferred.Deferred<void>>();
  // `cut.noteList`: the next list Library is told of dies there, as a
  // crash at that point would cut the transaction it is in.
  // `cut.judgeEntry`: Library's next verdict on a shown row fails, as a
  // drive that doesn't answer would.
  const cut = { noteList: false, judgeEntry: false };
  const real = makeLibrary(
    db.sql,
    {
      ...host,
      ensureFolder: (folder, at, need) =>
        [...slow].some(([f]) => folder.startsWith(f))
          ? Effect.andThen(
              Effect.forEach(
                [...slow].filter(([f]) => folder.startsWith(f)),
                ([, g]) => Deferred.await(g),
              ),
              host.ensureFolder(folder, at, need),
            )
          : offline.has(folder)
            ? Effect.succeed<FolderState>({
                _tag: "hold",
                state: "offline",
                hold: folderOffline(folder, at),
              })
            : host.ensureFolder(folder, at, need),
    },
    wake,
    (c) => Effect.asVoid(hub.publish(c)),
    siteKeys,
    undefined,
    undefined,
    () => tasks.entries.heldBy,
  );
  // Each delivery Library lands goes on `landed` too, by its task.
  const landed = yield* Queue.unbounded<string>();
  // How many item tasks ended done, as Host counts them for feedback asks.
  const finishedCount = { n: 0 };
  // What the log was told.
  const told: Array<Told> = [];
  const library: typeof real = {
    ...real,
    onLanded: (f) => real.onLanded((l) => Effect.andThen(f(l), Queue.offer(landed, l.task))),
    noteList: (...a) => {
      if (!cut.noteList) return real.noteList(...a);
      cut.noteList = false;
      return Effect.die(new Error("cut"));
    },
    judgeEntry: (...a) => {
      if (!cut.judgeEntry) return real.judgeEntry(...a);
      cut.judgeEntry = false;
      return Effect.fail(new Error("cut"));
    },
  };

  // Each probe as it starts; the test takes the one it waits for by its
  // task and entry, the others stay for later takes.
  const calls = yield* Queue.unbounded<ProbeCall>();
  const stash: Array<ProbeCall> = [];
  const running = new Set<string>();
  const stopped: Array<string> = [];
  const refusing = new Set<string>();
  // The version every downloader runs now.
  const toolVersion = { now: "1" };
  // `slotted.on`: each probe takes one of Host's probe slots, as Sites'
  // does, held while every slot (and the `extra` its lane may run past
  // them) is taken; off, every probe starts.
  const slotted = { on: false };
  // By link, what holds its probe before it starts, as a route that is down
  // does.
  const down = new Map<string, Hold>();
  // `members.on`: the site has a working sign-in, whose account gets whole
  // what others get a preview of.
  const members = { on: false };
  // `spaced.on`: each request, a probe or a fetch, starts 6 s or more after
  // the last one, as a site's spacing has it, and joins `requests` as it
  // starts.
  const spaced: { on: boolean; last?: Micros } = { on: false };
  const requests = yield* Queue.unbounded<ProbeCall | FetchCall>();
  const spacing = Effect.map(now, (at): Hold | undefined => {
    const until = (spaced.last ?? at - 6_000_000) + 6_000_000;
    if (!spaced.on || until <= at) {
      spaced.last = at;
      return undefined;
    }
    return {
      code: "pacing",
      params: { site: "fixture", cap: false },
      since: at,
      keys: ["spacing"],
      until,
      // As a site's own: as it ends its keys are woken, and the first in order
      // goes (dispatcher.ts, "a hold that wakes").
      wakes: true,
      startNow: false,
      tryNow: false,
    };
  });
  // Each running probe's slot, by its step's id: its end, a stop or a
  // restart gives it back.
  const leases = new Map<string, Effect.Effect<void>>();
  const release = (id: string) =>
    Effect.suspend(() => {
      const r = leases.get(id);
      leases.delete(id);
      return r ?? Effect.void;
    });
  // Sites' stop interrupts the step's fiber, which runs its listing
  // handler's `list` and `entries`: a step stopped from inside its own
  // call would be cut there, so the fake fails the test instead.
  const inside = new Set<string>();
  const guarded = (step: StepRef, w: SitesWalk): SitesWalk => {
    const id = stepId(step);
    const call = <A>(e: Effect.Effect<A>) =>
      Effect.ensuring(
        Effect.suspend(() => (inside.add(id), e)),
        Effect.sync(() => void inside.delete(id)),
      );
    return {
      ...w,
      list: (...a) => call(w.list(...a)),
      entries: (...a) => call(w.entries(...a)),
    };
  };
  const sites = {
    probe: (
      step: StepRef,
      {
        link,
        walk,
        item,
        fromList,
        watching,
      }: {
        link: string;
        walk?: SitesWalk;
        item?: ItemKey;
        fromList?: string;
        watching?: boolean;
      },
      end: (e: SiteEnded<Probed>) => Effect.Effect<void>,
      extra = 0,
    ) =>
      Effect.gen(function* () {
        const waits = down.get(link);
        if (waits !== undefined) return { _tag: "hold", hold: waits } as const;
        const lease = slotted.on ? yield* host.lease("probe", yield* now, extra, step) : undefined;
        if (lease !== undefined && !("release" in lease))
          return { _tag: "hold", hold: lease } as const;
        const hold = yield* spacing;
        if (hold !== undefined) return { _tag: "hold", hold } as const;
        if (lease !== undefined) leases.set(stepId(step), lease.release);
        running.add(stepId(step));
        const call: ProbeCall = {
          step,
          seq: hub.current(),
          link,
          ...(walk === undefined ? {} : { walk: guarded(step, walk) }),
          ...(item === undefined ? {} : { item }),
          ...(fromList === undefined ? {} : { fromList }),
          ...(watching === undefined ? {} : { watching }),
          end: (e) =>
            Effect.suspend(() => {
              running.delete(stepId(step));
              return Effect.andThen(release(stepId(step)), end(e));
            }),
        };
        yield* Queue.offer(calls, call);
        if (spaced.on) yield* Queue.offer(requests, call);
        return { _tag: "started" } as const;
      }),
    // A list's own picture: each fetch waits until the test ends it.
    fetch: (
      step: StepRef,
      _site: string,
      _data: unknown,
      picks: ReadonlyArray<unknown>,
      work: string,
      end: (e: SiteEnded<ReadonlyArray<Fetched>>) => Effect.Effect<void>,
    ) =>
      Effect.gen(function* () {
        const hold = yield* spacing;
        if (hold !== undefined) return { _tag: "hold", hold } as const;
        running.add(stepId(step));
        const call: FetchCall = {
          step,
          picks,
          work,
          end: (e) =>
            Effect.suspend(() => {
              running.delete(stepId(step));
              return end(e);
            }),
        };
        fetches.push(call);
        if (spaced.on) yield* Queue.offer(requests, call);
        return { _tag: "started" } as const;
      }),
    segments: () => Effect.succeed({ _tag: "started" } as const),
    speedLimitsChanged: () => Effect.void,
    limitedLater: () => false,
    running: (step: StepRef) => running.has(stepId(step)),
    runningTasks: () => [...running].map(taskOfStepId),
    stop: (step: StepRef) =>
      Effect.andThen(
        Effect.suspend(() =>
          inside.has(stepId(step))
            ? Effect.die(new Error(`${stepId(step)} was stopped from inside its own listing call`))
            : Effect.sync(() => {
                if (running.delete(stepId(step))) stopped.push(stepId(step));
              }),
        ),
        release(stepId(step)),
      ),
    progressOf: () => undefined,
    savingIn: () => Effect.succeed(false),
    savesIn: () => false,
    goesOnFrom: () => [],
    sizeOf: () => undefined,
    forgetRun: () => undefined,
    attemptOf: () => undefined,
    againOf: () => undefined,
    othersWaitOn: () => false,
    triedOf: () => [],
    quietOf: () => undefined,
    taskEnded: () => Effect.void,
    itemMoves: () => Effect.void,
    taskRemoved: () => Effect.void,
    versionOf: () => Effect.succeed(toolVersion.now),
    madeBy: (_step: StepRef, _site: string, d: FetchData) =>
      Effect.succeed({ engine: d.downloader, identity: d.identity }),
    // The manifest's refusal, by host: a test refuses a site by adding it.
    refuses: (link: string) => refusing.has(new URL(link).host),
    rules,
    previewOnly: (...a: Parameters<typeof rules.listsPreview>) =>
      Effect.succeed(!members.on && rules.listsPreview(...a)),
    asInput: (link: string): Recognized => {
      const r = rules.recognize(link);
      return r._tag === "link" && refusing.has(new URL(r.cleaned).host)
        ? { _tag: "ignored", code: "site_refused", params: { site: r.site } }
        : r;
    },
  };
  // Media's files of their own, for a list's own files: each waits until
  // the test ends it.
  const fetches: Array<FetchCall> = [];
  const made: Array<FilesCall> = [];
  const making = new Set<string>();
  const media = {
    makeOutput: (
      step: StepRef,
      input: OutputInput,
      end: (
        e: Ended<{ files: ReadonlyArray<{ path: string }>; notices: [] }>,
      ) => Effect.Effect<void>,
    ) =>
      Effect.sync(() => {
        const key = stepId(step);
        making.add(key);
        made.push({
          input,
          end: (e) =>
            Effect.suspend(() => {
              making.delete(key);
              return end(e);
            }),
        });
        return { _tag: "started" } as const;
      }),
    running: (step: StepRef) => making.has(stepId(step)),
    runningTasks: () => [...making].map(taskOfStepId),
    roomFor: () => 0,
    refused: () => Effect.succeed(undefined),
    waitingForRoom: () => [],
    stop: () => Effect.void,
    progressOf: () => undefined,
    opOf: () => undefined,
    encoderOf: () => undefined,
    cards: () => [],
    settingsChanged: Effect.void,
    waitOf: () => undefined,
    forget: () => {},
    containerOf: () => undefined,
    codecOf: () => undefined,
    secondRunOf: () => false,
  };
  const homes = homesOf("linux", path.join(dir, "home"));
  // Old Arroxy's folder, there once a test makes it, and a folder of its
  // downloads on a drive that gives no answer, each listing of it `asked`,
  // until the test opens the gate.
  const oldPlace = path.join(dir, "old-arroxy");
  const silent = new Map<
    string,
    { readonly asked: Deferred.Deferred<void>; readonly open: Deferred.Deferred<void> }
  >();
  let tasks: Tasks;
  // Each start's Dispatcher lives in its own scope, which a restart closes,
  // as a crash ends the process: no Dispatcher of an earlier start acts.
  let life: Scope.Closeable | undefined;
  yield* Effect.addFinalizer(() =>
    life === undefined ? Effect.void : Scope.close(life, Exit.void),
  );
  // The playback Tasks asks for, recorded: what ends with a task, what a
  // `play` opens.
  const played = {
    ended: [] as Array<string>,
    opened: [] as Array<string>,
    // What the next `open` refuses with, when it is to refuse.
    refuse: undefined as "not_held" | "no_format" | "not_ready" | undefined,
  };
  const playing = {
    endTask: (id: string) => Effect.sync(() => void played.ended.push(id)),
    whyNot: () =>
      Effect.succeed(
        played.refuse === "no_format" || played.refuse === "not_held" ? played.refuse : undefined,
      ),
    open: (session: { readonly id: string }, id: string) =>
      Effect.sync(() => {
        if (played.refuse !== undefined) return { _tag: "refused" as const, why: played.refuse };
        // Playing again is refused, as the real one does within its interval.
        if (played.opened.includes(`${session.id} ${id}`))
          return { _tag: "refused" as const, why: "too_soon" as const };
        played.opened.push(`${session.id} ${id}`);
        return {
          _tag: "opened" as const,
          paths: { manifest: "/play/x/manifest.mpd", duration: 1000, captions: [] },
        };
      }),
  } as unknown as Playing;
  const start = Effect.gen(function* () {
    if (life !== undefined) yield* Scope.close(life, Exit.void);
    life = yield* Scope.make();
    let own: Dispatcher | undefined;
    const oldFiles = yield* makeOldFiles({
      sql: db.sql,
      host: {
        ...host,
        homes: Effect.succeed(homes),
        files: {
          ...host.files,
          entries: (folder) => {
            const gate = silent.get(folder);
            return gate === undefined
              ? host.files.entries(folder)
              : Effect.andThen(
                  Effect.andThen(
                    Deferred.succeed(gate.asked, undefined),
                    Deferred.await(gate.open),
                  ),
                  host.files.entries(folder),
                );
          },
        },
      },
      library,
      from: Effect.sync(() =>
        fs.existsSync(oldPlace) ? { old: oldPlace, folders: [] } : undefined,
      ),
      typeOf: () => undefined,
      platform: process.platform,
    }).pipe(Scope.provide(life));
    const t = makeTasks(
      db.sql,
      makeStampClock(db.sql),
      hub,
      library,
      countedSettings,
      () => sites as unknown as Sites,
      () => media as unknown as Media,
      () => own!,
      {
        home: path.join(dir, "home"),
        homes,
        ownWork: path.join(dir, "data", "work"),
        locale: "en-US",
        folderState: host.folderState,
        runFolderState: host.runFolderState,
        follow: host.follow,
        volumeOf: host.volumeOf,
        takeBack: host.takeBack,
        at: host.at,
        files: host.files,
        itemDone: () => Effect.sync(() => void finishedCount.n++),
        tell: (what) => Effect.sync(() => void told.push(what)),
        snapshot: db.snapshot,
        playing: () => playing,
        oldFiles,
        ...(unseenKeeps === undefined ? {} : { unseenKeeps }),
      },
      {
        signedIn: () => Effect.succeed(false),
        isOff: () => Effect.succeed(false),
        unused: () => Effect.succeed(false),
        fixSourceOf: () => Effect.succeed({ _tag: "explore" as const }),
        withAccount: () => Effect.succeed(false),
        offersOf: () => Effect.succeed([]),
        reading: () => Effect.succeed(false),
      },
    );
    own = yield* Scope.provide(life)(makeDispatcher(t.offer, t.held));
    tasks = t;
    dispatcher = own;
    // As the daemon runs it: beside the tasks, before they resume.
    yield* Effect.forkIn(t.followLibrary, life);
  });
  yield* start;
  // A start after a crash: every probe running is gone with the process.
  const restart = Effect.gen(function* () {
    running.clear();
    stash.length = 0;
    yield* Queue.clear(calls);
    yield* Effect.forEach([...leases.keys()], release, { discard: true });
    yield* start;
    yield* Effect.flatten(tasks.resumeAll);
    yield* tasks.resumeLookUps;
  });
  const device = yield* settings.thisDevice;
  const session = { device, client: "cli" };
  // A device always has a profile; these tests start it on one that
  // sets nothing, so the choices they read are the user's defaults and the
  // download's own.  It has no version, so no pin moves.
  yield* db.sql`INSERT INTO settings_layers (key, name, ord, revision)
    VALUES ('profile:plain', 'Plain', 'a', 0)`;
  yield* db.sql`UPDATE settings_devices SET active_profile = 'plain' WHERE id = ${device}`;

  // The next probe of `task` (its own link's when `on` is absent), of
  // `epoch` when given; one of another epoch stays for later takes.  The
  // look-up of an entry, `on`, is its own task's once it is in line, else a
  // step of the walk.
  const probeOf = (task: string, on?: string, epoch?: number) =>
    Effect.gen(function* () {
      const match = (c: ProbeCall) =>
        Effect.gen(function* () {
          if (c.step.task === task && c.step.on === on)
            return epoch === undefined || c.step.epoch === epoch;
          if (on === undefined || c.step.on !== undefined) return false;
          const its = yield* db.sql`SELECT 1 FROM tasks_decisions
            WHERE walk_task = ${task} AND entry = ${on} AND task = ${c.step.task}`;
          return its.length > 0;
        });
      for (const [i, c] of stash.entries()) if (yield* match(c)) return stash.splice(i, 1)[0]!;
      for (;;) {
        const c = yield* Queue.take(calls);
        if (yield* match(c)) return c;
        stash.push(c);
      }
    });
  // The downloads of list task `task` still to say, by their look-ups,
  // whether they fit it, in the order they take their turns.
  const toJudge = (task: string) =>
    Effect.map(
      db.sql<{ id: string }>`SELECT t.id FROM tasks_decisions d JOIN tasks_tasks t ON t.id = d.task
        WHERE d.walk_task = ${task} AND t.to_judge = 1 AND t.ended IS NULL ORDER BY t.turn_order`,
      (rows) => rows.map((r) => r.id),
    );
  // The next probe to start, of any task, kept for later takes.
  const nextStarted = Effect.map(Queue.take(calls), (c) => {
    stash.push(c);
    return c;
  });
  // Every probe started so far, taken or not.
  const started = Effect.gen(function* () {
    stash.push(...(yield* Queue.clear(calls)));
    return [...stash];
  });

  // As Add it again: a test adds one link as often as it needs tasks.
  const add = (url: string, p: Obj = {}) =>
    Effect.gen(function* () {
      const r = yield* tasks.add(
        { inputs: [{ _tag: "link", url }], again: true, ...p } as never,
        session,
      );
      if (r._tag !== "created") throw new Error(`not created: ${JSON.stringify(r)}`);
      return { id: r.tasks[0]!.id, key: r.key };
    });
  const write = (id: string, patch: TaskPatch) =>
    Effect.gen(function* () {
      const out = yield* tasks.writeItem({ _tag: "task", id }, patch, undefined, session, false);
      return tasks.summarize(out, 1);
    });
  // A task's record, checked against the contract's strict codec.
  const record = (id: string) =>
    Effect.map(db.snapshot(tasks.taskRecord(id, false)), (r) => {
      if (r === undefined) return r as unknown as Rec;
      const d = decodeStrict(AnyRecord, r);
      if (Result.isFailure(d)) throw new Error(JSON.stringify(d.failure));
      return r as Rec;
    });
  // Waits until the task's record satisfies `pred`, checked now and again
  // at every change the hub reports: a predicate may read another task, the
  // add, or the fetch and Media calls a step's start makes, which no change
  // of this task carries (the core publishes once those calls are made).
  // Only the newest wake-up waiting is kept, as each check reads afresh.
  const until = (id: string, pred: (r: Rec) => boolean | Effect.Effect<boolean, unknown>) =>
    Effect.gen(function* () {
      const changes = (yield* hub.since(hub.current()))!;
      const got = yield* Stream.concat(Stream.make(undefined), changes).pipe(
        Stream.buffer({ capacity: 1, strategy: "sliding" }),
        Stream.mapEffect(() => record(id)),
        Stream.mapEffect((r) => {
          if (r === undefined) return Effect.succeed(undefined);
          const ok = pred(r);
          return Effect.map(typeof ok === "boolean" ? Effect.succeed(ok) : ok, (y) =>
            y ? r : undefined,
          );
        }),
        Stream.filter((r) => r !== undefined),
        Stream.runHead,
      );
      return Option.getOrThrow(got);
    }).pipe(Effect.scoped);

  // The add's tasks other than `but`, oldest first, with their links and
  // turn orders.
  const entryTasks = (key: string, but: string) =>
    Effect.map(
      db.sql<{ id: string; input: string; want: string | null; want_at: number | null }>`
        SELECT id, input, want, want_at FROM tasks_tasks
        WHERE add_key = ${key} AND id <> ${but} ORDER BY added, rowid`,
      (rows) =>
        rows.map((r) => ({
          id: r.id,
          link: (JSON.parse(r.input) as { url: string }).url,
          want: r.want,
          wantAt: r.want_at,
        })),
    );
  // A profile of the user's, made now.
  const profile = (key: string, choices: Obj) =>
    settings.write(
      [{ ref: { _tag: "profile", key }, patch: { new: true, name: key, choices } as never }],
      { dryRun: false, who: session, at: 1 },
    );
  // The load limit, set as a user would.
  const loadLimit = (n: number) =>
    settings.write(
      [{ ref: { _tag: "setting", key: "load_limit" }, patch: { value: n } as never }],
      { dryRun: false, who: session, at: 1 },
    );
  return {
    tasks: () => tasks,
    hub,
    holdLog,
    settings,
    layerReads,
    library,
    landed,
    finishedCount,
    told,
    fetches,
    made,
    dir,
    profile,
    loadLimit,
    sql: db.sql,
    add,
    write,
    record,
    until,
    probeOf,
    toJudge,
    wake,
    nextStarted,
    started,
    entryTasks,
    restart,
    stopped,
    session,
    played,
    refusing,
    toolVersion,
    slotted,
    down,
    useSettings: host.useSettings,
    members,
    spaced,
    requests,
    offline,
    slow,
    silent,
    cut,
  };
});

// ---- The fake site's lists, as a downloader's listing reports them.

const SITE = "fake.test";
const linkOf = (id: string) => `https://${SITE}/${id}`;
const header = (id: string, h: Partial<ListHeader> = {}): ListHeader => ({
  link: linkOf(id),
  kind: "playlist",
  newestFirst: false,
  ...h,
});
// Item rows `v<from>`…`v<to>` at those positions, unless `ids` names them.
const items = (from: number, to: number, ids?: (n: number) => string): ReadonlyArray<WalkRow> =>
  Array.from({ length: to - from + 1 }, (_, i) => {
    const n = from + i;
    const id = ids?.(n) ?? `v${n}`;
    return { leadsTo: { site: SITE, id }, isList: false, position: n, link: linkOf(id) };
  });
const listRow = (id: string, position: number, more: Partial<WalkRow> = {}): WalkRow => ({
  leadsTo: { site: SITE, id },
  isList: true,
  position,
  link: linkOf(id),
  ...more,
});
// A list probe's end: its offer, which names the list's header.
const listed = (id: string, h: ListHeader): SiteEnded<Probed> => ({
  _tag: "done",
  value: {
    item: { site: SITE, id },
    offer: {
      link: h.link,
      // The list's title and catalog fields as its listing's header gives them.
      catalog: { title: h.title ?? id, ...h.catalog },
      parts: [],
      formats: [],
      outputs: [],
      list: h,
    } satisfies Offer,
    fetchData: {
      downloader: "fake",
      version: "1",
      route: "direct",
      identity: "anonymous",
      who: "[]",
      link: h.link,
      data: null,
    },
  },
});

// Lists a probe's list: its header, then each batch with its cursor
// (`c<i>`), answering what the walk answered each; `ends`, the last batch
// is the listing's last, no row following it.
const walk = (
  c: ProbeCall,
  id: string,
  h: ListHeader,
  batches: ReadonlyArray<ReadonlyArray<WalkRow>>,
  ends = false,
) =>
  Effect.gen(function* () {
    if (c.walk === undefined) throw new Error(`probe of ${c.link} had no walk`);
    yield* c.walk.list({ site: SITE, id }, h);
    const answers: Array<string> = [];
    for (const [i, rows] of batches.entries()) {
      const a = yield* c.walk.entries(rows, `c${i + 1}`, [], 0, ends && i === batches.length - 1);
      answers.push(a);
      if (a === "enough") break;
    }
    return answers;
  });

const linksOf = (ts: ReadonlyArray<{ readonly link: string }>) =>
  ts.map((t) => t.link.slice(`https://${SITE}/`.length));
const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => `v${from + i}`);
const notice = (r: Rec, code: string) =>
  (r["notices"] as ReadonlyArray<Rec>).find((n) => n["code"] === code);

// Bug: a plain add of a channel from the CLI or MCP, under a load limit
// past 1,000 or with how many all, started every entry with no one asked.
// A how many typed as a number, or a position range's end, bounds it as the
// person named it, with or without how many all.  The core keeps 20 here.
const upTo22 = { "filter.position": { max: 22 } };
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["under a load limit past it", 30, {}, 20, true],
  ["with how many all", 10, { howMany: "all" }, 20, true],
  ["with how many typed past it", 10, { howMany: 22 }, 22, true],
  ["with a position range's end past it", 10, upTo22, 22, false],
  ["with how many all and a position range's end", 10, { howMany: "all", ...upTo22 }, 22, false],
] as const)(
  "a plain add's list no one has seen keeps no more than the core keeps of one unseen, then offers Download the rest, unless what the person typed bounds it: %s",
  ([, limit, choices, keeps, stops]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(limit);
      const { id, key } = yield* h.add(linkOf("PL"), { choices });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // A list it stops on has more past what it listed, by no count, so
      // its Download the rest asks; one a range bounds is listed to its end.
      yield* walk(c, "PL", pl, [titled(1, 24)], !stops);
      yield* c.end(listed("PL", pl));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(key, id)).length).toBe(keeps);
      const stopped = notice(done, "kept_first");
      if (!stops) return expect(stopped).toBeUndefined();
      expect(stopped?.["params"]).toMatchObject({ count: keeps });
      // Its Download the rest asks the person's yes.
      expect((stopped!["actions"] as ReadonlyArray<Rec>)[0]!["size"]).toMatchObject({ ask: true });
    }).pipe(Effect.provideService(UnseenKeeps, 20)),
);

// The number itself, which the contract names.  All but ten of the kept
// entries are written as the walk records them, without their downloads.
it.effect(
  "a plain add with how many all keeps the first 1,000 entries of a list no one has seen, then offers Download the rest",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: "all" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 4)]);
      yield* h.sql`WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 990)
        INSERT INTO tasks_decisions (add_key, entry, list_site, list_id, leads_site, leads_id,
          is_list, link, walk_task, via, walk_epoch, at, decision, position, kind)
        SELECT add_key, 'made-' || i, list_site, list_id, leads_site, 'made-' || i,
          is_list, link || '-' || i, walk_task, via, walk_epoch, at, decision, position, kind
        FROM n, (SELECT * FROM tasks_decisions WHERE add_key = ${key} AND decision = 'kept' LIMIT 1)`;
      expect(yield* c.walk!.entries(titled(5, 14), "c2", [], 0)).toBe("enough");
      yield* c.end(listed("PL", header("PL")));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 10));
      const stopped = notice(done, "kept_first");
      expect(stopped?.["params"]).toMatchObject({ count: 1000 });
      // Its Download the rest asks the person's yes.
      expect((stopped!["actions"] as ReadonlyArray<Rec>)[0]!["size"]).toMatchObject({ ask: true });
    }),
);

// Of a list one entry past what the core keeps of one unseen, 20 here, and
// under a load limit below both, which an answer of all lifts.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  {
    name: "one of all, its size asked then, keeps every entry, past that too",
    answer: "all",
    kept: 21,
  },
  {
    name: "one of a number, edited to all since, keeps no more than that at its Retry",
    answer: 5,
    edit: "all",
    kept: 20,
  },
])(
  "a how many answered at a list's question, against what the core keeps of one unseen: $name",
  (row) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = header("PL");
      const onePast = titled(1, 21);
      yield* h.loadLimit(10);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: "ask" } });
      const c = yield* h.probeOf(id);
      // Listed to its end.
      yield* walk(c, "PL", pl, [onePast], true);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      expect((yield* send(h, answering(q, { howMany: row.answer, sizeOk: true }))).skipped).toEqual(
        [],
      );
      let done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      if (row.edit !== undefined) {
        yield* h.write(id, { choices: { howMany: row.edit } });
        yield* h.write(id, { retry: true });
        const again = yield* h.probeOf(id, undefined, 2);
        yield* walk(again, "PL", pl, [onePast], true);
        yield* again.end(listed("PL", pl));
        done = yield* h.until(
          id,
          (x) => x["state"]["_tag"] === "done" && notice(x, "kept_first") !== undefined,
        );
      }
      expect((yield* h.entryTasks(key, id)).length).toBe(row.kept);
      expect(notice(done, "kept_first") !== undefined).toBe(row.kept < onePast.length);
    }).pipe(Effect.provideService(UnseenKeeps, 20)),
);

// Bug: the core counted the whole list again for each entry it added, and
// another client's read waited for all of it: 17 s at 4,800 entries.
it.effect(
  "an answer that takes a whole list counts its entries a few times in all, never once for each entry it adds, and what another client reads meanwhile is answered first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = header("PL");
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 200)], true);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const counts = yield* countsMade;
      const order: Array<string> = [];
      const reads = yield* Effect.forkChild(
        Effect.andThen(
          Effect.replicateEffect(h.record(id), 20, { discard: true }),
          Effect.sync(() => order.push("read")),
        ),
      );
      yield* send(h, answering(q, { howMany: "all", sizeOk: true }));
      order.push("answered");
      yield* Fiber.join(reads);
      expect(order).toEqual(["read", "answered"]);
      // Before the wait below, which reads the list at each change of it.
      expect(counts()).toBeLessThan(100);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(key, id)).length).toBe(200);
    }),
);

// Bug: an answer made every download it took before it ended, and every other
// change waited for it: 13 s for a setting at 5,000.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["by itself", {}, {}],
  [
    "as a filter set in the same answer lists it anew, which fails",
    { fails: true },
    { "filter.position": { max: 400 } },
  ],
  [
    "as such a filter's new list fails and the core stops before it goes on",
    { fails: true, cut: true },
    { "filter.position": { max: 400 } },
  ],
  ["under its add's pause, over a stop of the core", { paused: true, stop: true }, {}],
  ["over a Cancel and a Retry of the list", { cancel: true }, {}],
] as const)(
  "an answer that takes 400 of a list ends once a part of their downloads is made, saying how many it took, and the rest are made after it: %s",
  ([, how, choices]) =>
    Effect.gen(function* () {
      const gaveUp = yield* Deferred.make<void>();
      const h = yield* setup;
      const pl = header("PL");
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 400)], true);
      yield* c.end(listed("PL", pl));
      yield* h
        .tasks()
        .writeItem({ _tag: "task", id }, { list: "all" }, undefined, h.session, false);
      if ("paused" in how)
        yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      const q = yield* openQuestion(h, id);
      const keep = (yield* listedOf(h, q)).map((e) => e["id"]);
      const made = Effect.map(
        h.sql<{ n: number }>`SELECT count(*) AS n FROM tasks_tasks
          WHERE add_key = ${key} AND id <> ${id}`,
        ([x]) => x!.n,
      );
      const took = yield* send(h, answering(q, { keep, sizeOk: true }, choices));
      expect(yield* made).toBeLessThan(400);
      expect(notice(took as Rec, "taken_in_parts")?.["params"]).toEqual({ count: 400 });
      if ("stop" in how) yield* h.restart;
      if ("fails" in how) {
        if ("cut" in how)
          // None is made from the failure on, as if the core had stopped there.
          yield* h.sql.unsafe(`CREATE TEMP TRIGGER cut BEFORE INSERT ON tasks_tasks
            WHEN EXISTS (SELECT 1 FROM tasks_tasks WHERE id = '${id}' AND end_state = 'failed')
            BEGIN SELECT RAISE(ABORT, 'stopped'); END`);
        const logged = Logger.make(({ message }) => {
          if (String([message].flat()[0]) === "a list's downloads weren't all made")
            Deferred.doneUnsafe(gaveUp, Effect.void);
        });
        yield* Effect.provide(
          (yield* h.probeOf(id)).end(failedTab),
          Logger.layer([logged], { mergeWithExisting: true }),
        );
        if ("cut" in how) {
          yield* Deferred.await(gaveUp);
          expect(yield* made).toBeLessThan(400);
          yield* h.sql.unsafe("DROP TRIGGER cut");
          yield* h.restart;
        }
        yield* h.until(id, (x) =>
          x["state"]["_tag"] === "failed" ? Effect.map(made, (n) => n >= 400) : false,
        );
      } else {
        if ("cancel" in how) {
          yield* h.write(id, { want: "cancelled" });
          yield* h.write(id, { retry: true });
          const again = yield* h.probeOf(id);
          yield* walk(again, "PL", pl, [titled(1, 400)], true);
          yield* again.end(listed("PL", pl));
        }
        yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      }
      expect(yield* made).toBe(400);
    }),
);

// Bug: entries a list added under its add's pause, and a download that
// ended there, left the others that pause holds counting as before.
it.effect(
  "a download its add's pause holds counts right at each read as an answer adds entries that pause holds, the first of them one that is gone, and as another it holds ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A page of two, so the list's task still lists once answered.
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), {
        inputs: [linkOf("PL"), linkOf("solo")].map((url) => ({ _tag: "link", url })),
        choices: { entries: "ask" },
      });
      const [solo] = yield* h.entryTasks(key, id);
      const c = yield* h.probeOf(id);
      const l = header("PL");
      // No titles: the page's entries are filled in by their probes, the
      // first one finding its video gone.
      yield* walk(c, "PL", l, [items(1, 4)]);
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      yield* (yield* h.probeOf(id, es[0]!.id)).end({ _tag: "gone" });
      yield* (yield* h.probeOf(id, es[1]!.id)).end(itemProbed("v2"));
      const q = yield* openQuestion(h, id);
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      const resumes = (task: string) =>
        Effect.map(
          h.record(task),
          (r) =>
            (r!["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "resume_add")?.[
              "reach"
            ]?.["count"],
        );
      // The list's task and solo.
      expect(yield* resumes(solo!.id)).toBe(2);
      // An answer given while the add is paused adds entries its pause
      // holds, but the gone one, which ends as it is added.
      yield* send(h, answering(q, { keep: [{ from: 1, to: 2 }] }));
      const entries = (yield* h.entryTasks(key, id)).filter((t) => t.id !== solo!.id);
      expect(entries.map((t) => t.link)).toEqual([linkOf("v1"), linkOf("v2")]);
      expect(yield* resumes(solo!.id)).toBe(3);
      // Solo's probe, under way before the pause, fails: it ends, held no
      // more, and the entry the pause holds counts one less.
      const p = yield* h.probeOf(solo!.id);
      yield* p.end({ _tag: "gone" });
      yield* h.until(solo!.id, (r) => r["state"]["_tag"] === "failed");
      expect(yield* resumes(entries[1]!.id)).toBe(2);
    }),
);

// A watch of adds by list (`AddWhere.list`) takes an add in on its change.
it.effect(
  "an add's watchers hear from its first listing, or at its probe's end for a list it never listed, though the walk keeps none of it yet, and once a Retry looks the list up again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // It asks which entries, so its walk keeps none until answered.
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { "*": "ask" } });
      const ofList = { list: [{ site: SITE, id: "PL" }] };
      const c = yield* h.probeOf(id);
      const l = header("PL");
      const from = h.hub.current();
      yield* walk(c, "PL", l, [items(1, 10)]);
      // From its first listing on, before its probe ends.
      expect(yield* heardSince(h, from)).toContain(`add:${key}`);
      expect(yield* h.tasks().addInSet(key, ofList)).toBe(true);
      yield* c.end(listed("PL", l));
      yield* openQuestion(h, id);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      expect(yield* h.tasks().addInSet(key, ofList)).toBe(true);
      // A Retry's new probe hasn't found the list yet.
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      const retried = h.hub.current();
      yield* h.write(id, { retry: true });
      expect(yield* heardSince(h, retried)).toContain(`add:${key}`);
      expect(yield* h.tasks().addInSet(key, ofList)).toBe(false);
      // A list whose listing gave no header is one from its probe's end.
      const pm = yield* h.add(linkOf("PM"));
      const m = yield* h.probeOf(pm.id);
      const ended = h.hub.current();
      yield* m.end(listed("PM", header("PM")));
      yield* h.until(pm.id, () =>
        Effect.scoped(Effect.map(heardSince(h, ended), (es) => es.includes(`add:${pm.key}`))),
      );
      expect(yield* h.tasks().addInSet(pm.key, { list: [{ site: SITE, id: "PM" }] })).toBe(true);
    }),
);

it.effect(
  "a task set's text finds a list's downloads by the title of the list task that added them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel", title: "Ana's channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const tab = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos", title: "Ana's videos tab" });
      yield* walk(tab, "CH-videos", vh, [items(1, 2)]);
      yield* tab.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const entries = (yield* h.entryTasks(key, id)).map((t) => t.id);
      expect(entries).toHaveLength(2);
      const ids = (text: string) =>
        Effect.map(h.tasks().select({ text }), ({ rows }) => rows.map((r) => r.t.id));
      expect(yield* ids("ANA'S CHANNEL")).toEqual([id, ...entries]);
      expect(yield* ids("videos tab")).toEqual([]);
    }),
);

// A client reads each event's record as it comes, in the order logged:
// tasks logged one at a time, while the rest are readied, or starting
// before the rest are logged, each cost it a read inside the call.  The
// core readies 64 at a time, letting other work run between: past that,
// the first may start before the batch, which still brings them first.
// Bug: working out each one's place, for the lists above, held the core for
// seconds with thousands.
it.effect(
  "a watcher reads the tasks one call adds in one batch, after their add's change: a paste of several links', none started before it, and the 100 entries' a list's answer keeps, others let in between that batch and the call's end",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // The changes a watcher reading all along reads while `call` runs,
      // batch by batch.
      // `after`: the turns others got from the batch of many to its end.
      const batchesOf = <A, E>(call: Effect.Effect<A, E>) =>
        Effect.gen(function* () {
          const done = `${Math.random()}`;
          const changes = (yield* h.hub.since(h.hub.current()))!;
          const batches: Array<ReadonlyArray<{ seq: number; key: string }>> = [];
          const reading = yield* Effect.forkChild(
            changes.pipe(
              Stream.map((e) =>
                "change" in e
                  ? { seq: e.seq, key: `${e.change.type}:${e.change.key}` }
                  : { seq: e.seq, key: "" },
              ),
              Stream.takeUntil((e) => e.key === `queue:${done}`),
              Stream.runForEachArray((es) => Effect.sync(() => batches.push(es))),
            ),
            { startImmediately: true },
          );
          let after = 0;
          yield* Effect.forkScoped(
            Effect.forever(
              Effect.andThen(
                Effect.sync(() => {
                  if (batches.some((b) => b.length > 64)) after++;
                }),
                Effect.yieldNow,
              ),
            ),
          );
          const a = yield* call;
          const counted = after;
          yield* h.hub.publish({ type: "queue", key: done });
          yield* Fiber.join(reading);
          return { a, batches, after: counted };
        }).pipe(Effect.scoped);
      // The batch that brings the first of `tasks` brings them all after
      // `add`, and, when `unstarted`, none of their probes started before it.
      const together = (
        batches: ReadonlyArray<ReadonlyArray<{ seq: number; key: string }>>,
        add: string,
        tasks: ReadonlyArray<string>,
        unstarted: boolean,
      ) =>
        Effect.gen(function* () {
          const keys = [`add:${add}`, ...tasks.map((t) => `task:${t}`)];
          const b = batches.find((x) => x.some((e) => keys.includes(e.key)));
          expect(b?.map((e) => e.key)).toEqual(expect.arrayContaining(keys));
          expect(b!.find((e) => keys.includes(e.key))?.key).toBe(`add:${add}`);
          if (!unstarted) return;
          const logged = Math.max(...b!.map((e) => e.seq));
          const early = (yield* h.started).filter(
            (p) => tasks.includes(p.step.task) && p.seq < logged,
          );
          expect(early.map((p) => p.link)).toEqual([]);
        });

      const links = range(1, 20).map((v) => ({ _tag: "link", url: linkOf(v) }));
      const pasted = yield* batchesOf(h.tasks().add({ inputs: links } as never, h.session));
      if (pasted.a._tag !== "created") throw new Error(`not created: ${pasted.a._tag}`);
      yield* together(
        pasted.batches,
        pasted.a.key,
        pasted.a.tasks.map((t) => t.id),
        true,
      );

      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 100)]);
      yield* c.end(listed("PL", pl));
      const answered = yield* batchesOf(send(h, answering(yield* openQuestion(h, id), {})));
      expect(answered.a.changed).toEqual([id]);
      const kept = yield* h.entryTasks(key, id);
      expect(kept.length).toBe(100);
      yield* together(
        answered.batches,
        key,
        kept.map((t) => t.id),
        false,
      );
      expect(answered.after).toBeGreaterThan(100);
    }),
);

// A search means its top result.  The channels a site's search returns, even
// under a videos-only filter, are turned away and take no place, and so is a
// track SoundCloud plays 30 seconds of to anyone not signed in, whose
// download could only fail.
it.effect(
  "a search keeps its top result, a channel or a track the site has only a preview of among its results taking no place, says so where it found nothing else, and offers Download the rest; a how many the person set holds",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const track = (id: string, position: number, duration: number): WalkRow => ({
        leadsTo: { site: "soundcloud", id },
        isList: false,
        position,
        link: `https://soundcloud.com/ann/${id}`,
        title: `Track ${id}`,
        duration,
      });
      const results = [
        listRow("CH", 1, { listKind: "channel" }),
        track("91", 2, 30_000),
        ...items(3, 9),
      ];
      const kept = (choices: Rec) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf("SR"), { choices });
          const c = yield* h.probeOf(id);
          const sr = header("SR", { kind: "search" });
          yield* walk(c, "SR", sr, [results]);
          yield* c.end(listed("SR", sr));
          const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
          return { links: linksOf(yield* h.entryTasks(key, id)), notice: notice(r, "kept_first") };
        });
      const top = yield* kept({});
      expect(top.links).toEqual(["v3"]);
      expect(top.notice?.["actions"][0]["call"]["batch"][0]["patch"]).toEqual({
        rest: {},
        retry: true,
      });
      expect((yield* kept({ howMany: 5 })).links).toEqual(range(3, 7));
      // Choosing first shows the preview, with why it can't be picked.
      const asked = yield* h.add(linkOf("SA"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(asked.id);
      const sa = header("SA", { kind: "search" });
      yield* walk(c, "SA", sa, [[track("91", 1, 30_000), track("92", 2, 30_001)]]);
      yield* c.end(listed("SA", sa));
      const shown = yield* listedOf(h, yield* openQuestion(h, asked.id));
      expect(shown.map((e: Rec) => [e["out"]?.["code"], e["preselected"] === true])).toEqual([
        ["preview_only", false],
        [undefined, true],
      ]);
      // Signed in since, Download still takes the one the page ticked.
      h.members.on = true;
      yield* send(h, answering(yield* openQuestion(h, asked.id), {}));
      expect((yield* h.entryTasks(asked.key, asked.id)).map((t) => t.link)).toEqual([
        "https://soundcloud.com/ann/92",
      ]);
      // With nothing but previews found, the search says why it took none.
      h.members.on = false;
      const none = yield* h.add(linkOf("SB"));
      const n = yield* h.probeOf(none.id);
      const sb = header("SB", { kind: "search" });
      yield* walk(n, "SB", sb, [[track("91", 1, 30_000), track("93", 2, 30_000)]]);
      yield* n.end(listed("SB", sb));
      const ended = yield* h.until(none.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(ended, "only_previews")?.["params"]).toMatchObject({
        site: "soundcloud",
        count: 2,
      });
      // A Retry after a sign-in offers what its account can now have whole.
      const cut = yield* h.add(linkOf("SC"), { choices: { entries: "ask" } });
      const first = yield* h.probeOf(cut.id);
      const sc = header("SC", { kind: "search" });
      yield* walk(first, "SC", sc, [[track("91", 1, 30_000)]]);
      yield* first.end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "yt-dlp", output: "cut" } },
      });
      yield* h.until(cut.id, (x) => x["state"]["_tag"] === "failed");
      h.members.on = true;
      yield* h.write(cut.id, { retry: true });
      const again = yield* h.probeOf(cut.id);
      yield* walk(again, "SC", sc, [[track("91", 1, 30_000)]]);
      yield* again.end(listed("SC", sc));
      const offered = yield* listedOf(h, yield* openQuestion(h, cut.id));
      expect(offered.map((e: Rec) => e["out"])).toEqual([undefined]);
    }),
);

// A name stands for one song or video, so the first of a search's top results
// that fits it is taken, not whatever the site puts on top.
const named = (words: string, match: Obj = {}) => ({
  inputs: [{ _tag: "search", on: "youtube", words, match }],
});
const songs = (...rows: ReadonlyArray<readonly [string, string, number]>): ReadonlyArray<WalkRow> =>
  rows.map(([title, uploader, seconds], i) => ({
    ...items(i + 1, i + 1)[0]!,
    title,
    catalog: { uploader },
    duration: seconds * 1000,
  }));
it.effect(
  "a name downloads the first of the top five results that fits it, whatever how many the person set, and where none does the top one, marked to check",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const taken = (list: string, words: string, match: Obj, rows: ReadonlyArray<WalkRow>) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add("", { ...named(words, match), choices: { howMany: 5 } });
          const c = yield* h.probeOf(id);
          const l = header(list, { kind: "search" });
          // Two at a time, as a slow site sends them.
          const batches = Array.from({ length: Math.ceil(rows.length / 2) }, (_, i) =>
            rows.slice(2 * i, 2 * i + 2),
          );
          yield* walk(c, list, l, batches, true);
          yield* c.end(listed(list, l));
          const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
          return {
            links: linksOf(yield* h.entryTasks(key, id)),
            place: r["summary"]["taking"]?.["place"],
            check: notice(r, "check_match")?.["params"],
            rest: notice(r, "kept_first"),
          };
        });
      const moon = songs(
        ["Paper Moon (Live in Paris)", "Ana Doe", 260],
        ["Paper Boats", "Ana Doe", 200],
        ["Ana Doe - Paper Moon", "Ana Doe", 221],
        ["Paper Moon", "Ana Doe", 222],
        ["Paper Moon 1 hour", "Loops", 3600],
        ["Paper Moon", "Someone", 220],
      );
      expect(yield* taken("N1", "ana doe paper moon", {}, moon)).toEqual({
        links: ["v3"],
        place: 3,
        check: undefined,
        // Nothing offers the results it isn't.
        rest: undefined,
      });
      expect(yield* taken("N2", "Ana Doe - Paper Moon", { length: 60_000 }, moon)).toEqual({
        links: ["v1"],
        place: 1,
        check: { why: "other_version", version: "live" },
        rest: undefined,
      });
      // What a catalog adds to the title is nothing to check.
      expect(yield* taken("N4", "Ana Doe - Paper Moon - 2009 Remaster", {}, moon)).toMatchObject({
        links: ["v3"],
        check: undefined,
      });
      // A year that is the title, and a version named after a guest, are.
      expect(
        (yield* taken(
          "N6",
          "Ana Doe 1953 Remastered 2012",
          {},
          songs(["Ana Doe - Today", "Ana Doe", 200]),
        )).check,
      ).toEqual({ why: "other_words", words: "1953" });
      expect(
        (yield* taken("N9", "Ana Doe - 1953 Remastered", {}, songs(["Today", "Ana Doe", 200])))
          .check,
      ).toEqual({ why: "other_words", words: "1953" });
      expect(
        yield* taken("N7", "Paper Moon - feat. Bo - Live", {}, songs(["Paper Moon", "Ana", 200])),
      ).toMatchObject({ check: { why: "other_words", words: "Live" } });
      expect(
        (yield* taken("N8", "VE/LU - P.L.M.", {}, songs(["VELU - PLM (Video)", "VELU", 214])))
          .check,
      ).toBeUndefined();
      expect((yield* taken("N3", "Silver Río", {}, moon.slice(0, 2))).check).toEqual({
        why: "other_words",
        words: "Silver Río",
      });
      // Results that are all lists end it with nothing taken.
      expect(yield* taken("N5", "paper moon", {}, [listRow("LX", 1)])).toEqual({
        links: [],
        place: undefined,
        check: undefined,
        rest: undefined,
      });
    }),
);

it.effect(
  "a looked-up name ticks the result that fits it, another picked instead stays picked through a restart and takes the mark to check with it, and Download takes that one alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          ...named("silver river"),
          choices: { itemOrList: "ask", "*": "ask" },
          facts: { lookUp: true },
        } as never,
        { ...h.session, client: "renderer" },
      );
      if (r._tag !== "created") throw new Error(`not created: ${r._tag}`);
      const id = r.tasks[0]!.id;
      const c = yield* h.probeOf(id);
      const l = header("NQ", { kind: "search" });
      yield* walk(
        c,
        "NQ",
        l,
        [songs(["Golden River", "Ana Doe", 200], ["Golden Lake", "Ana Doe", 210])],
        true,
      );
      yield* c.end(listed("NQ", l));
      const shown = yield* listedOf(h, yield* openQuestion(h, id));
      expect(shown.map((e) => e["preselected"] === true)).toEqual([true, false]);
      const before = yield* h.record(id);
      expect(before["summary"]["taking"]).toMatchObject({
        title: "Golden River",
        place: 1,
        others: true,
      });
      expect(notice(before, "check_match")?.["params"]).toEqual({
        why: "other_words",
        words: "silver",
      });
      const save = acting(yield* openQuestion(h, id), "save_answer");
      yield* send(h, {
        ...save,
        patch: { savedAnswer: { ...save.patch.savedAnswer, pick: { keep: [shown[1]!["id"]] } } },
      });
      yield* h.restart;
      const after = yield* h.record(id);
      expect(after["summary"]["taking"]).toMatchObject({ title: "Golden Lake", place: 2 });
      expect(notice(after, "check_match")).toBeUndefined();
      expect((yield* sendAdd(h, yield* addActionOf(h, r.key, "accept"))).outcome).toBe("changed");
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(r.key, id))).toEqual(["v2"]);
    }),
);

// The library type an entry's download starts under, once its look-up gave
// `catalog`.
const startedAs = (
  h: Effect.Success<typeof setup>,
  add: { readonly id: string; readonly key: string },
  link: string,
  catalog: Obj,
) =>
  Effect.gen(function* () {
    const t = (yield* h.entryTasks(add.key, add.id)).find((x) => linksOf([x])[0] === link)!;
    yield* (yield* h.probeOf(t.id)).end(itemProbed(link, catalog));
    const r = yield* h.until(t.id, () => h.fetches.some((f) => f.step.task === t.id));
    return r["resolved"]["libraryType"]["value"];
  });
const song = { artist: "Ana", album: "Hits", track: "One" };

// A song found by a search is saved as the same song pasted is.
it.effect("a search's results each take the library type they would alone", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const add = yield* h.add(linkOf("SR"), { choices: { howMany: 2 } });
    const c = yield* h.probeOf(add.id);
    const sr = header("SR", { kind: "search" });
    yield* walk(c, "SR", sr, [items(1, 2)]);
    yield* c.end(listed("SR", sr));
    expect(yield* startedAs(h, add, "v1", song)).toBe("music");
    expect(yield* startedAs(h, add, "v2", {})).toBe("general");
  }),
);

// Else whichever of its videos downloads first would decide how the whole
// playlist is saved from then on.
it.effect("the entries of a playlist a search found all take that playlist's library type", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const add = yield* h.add(linkOf("SR"), {
      choices: { howMany: 2, "filter.tab": ["playlists"] },
    });
    const c = yield* h.probeOf(add.id);
    const sr = header("SR", { kind: "search" });
    yield* walk(c, "SR", sr, [[listRow("PL", 1, { listKind: "playlist" })]]);
    yield* c.end(listed("SR", sr));
    const [found] = yield* h.library.entriesOf({ site: SITE, id: "SR" });
    const pl = yield* h.probeOf(add.id, found!.id);
    yield* walk(pl, "PL", header("PL"), [items(1, 2)]);
    yield* pl.end(listed("PL", header("PL")));
    expect(yield* startedAs(h, add, "v1", song)).toBe("general");
    expect(yield* startedAs(h, add, "v2", {})).toBe("general");
  }),
);

// Under Music, a DJ's channel has no Releases tab; it never falls back
// to its Videos tab by itself, and its notice offers them, added once.
it.effect(
  "under Music, a channel whose Automatic tab filter turns every tab away offers Add the channel's videos: a one-off add of the channel under its own profile and its add's and its own choices, one an answer left as it stood included, still under Music, with the tab filter on Videos",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", {});
      // Two inputs, so an edit of the channel's task lands on its own layer.
      const added = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("CH") },
            { _tag: "link", url: linkOf("v9") },
          ],
          choices: { libraryType: "music", "quality.frameRate": 30 },
        } as never,
        h.session,
      );
      if (added._tag !== "created") throw new Error("not created");
      const id = added.tasks[0]!.id;
      yield* h.write(id, {
        profile: "small",
        choices: { "quality.height": 720, "quality.frameRate": "accepted" },
      });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }),
          listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* h.entryTasks(added.key, id).pipe(Effect.map((ts) => linksOf(ts)))).toEqual([
        "v9",
      ]);
      // One input, no schedule: added once.
      expect(notice(r, "nothing_kept")!["actions"].map((a: Rec) => [a["code"], a["call"]])).toEqual(
        [
          [
            "add_channel_videos",
            {
              _tag: "add",
              inputs: [{ _tag: "link", url: linkOf("CH") }],
              profile: "small",
              again: true,
              choices: {
                libraryType: "music",
                "quality.frameRate": 30,
                "quality.height": 720,
                "filter.tab": ["videos"],
                duplicates: "skip_present",
              },
            },
          ],
        ],
      );
      // Music the site rules picked for a YouTube Music link, set in no
      // layer; the channel's own link, which the call adds, picks General, and
      // keeps the profile the line for music gave it.
      const h2 = yield* setup;
      const picked = yield* h2.add("https://music.youtube.com/channel/UCdj");
      const c2 = yield* h2.probeOf(picked.id);
      yield* walk(c2, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c2.end(listed("CH", ch));
      const r2 = yield* h2.until(picked.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r2, "nothing_kept")!["actions"].map((a: Rec) => a["call"])).toEqual([
        {
          _tag: "add",
          inputs: [{ _tag: "link", url: linkOf("CH") }],
          profile: "builtin.audio",
          again: true,
          choices: { libraryType: "music", "filter.tab": ["videos"], duplicates: "skip_present" },
        },
      ]);
    }),
);

// The one edit a take_kind action sends, as its patch, checked to be an edit of
// the task alone.
const takeCall = (a: Rec, task: string) => {
  expect(a["call"]).toEqual({
    _tag: "edit",
    batch: [
      { ref: { _tag: "task", id: task }, patch: expect.anything(), revision: expect.any(String) },
    ],
  });
  return a["call"]["batch"][0]["patch"];
};
const holding = (kinds: ReadonlyArray<ReadonlyArray<"picture" | "sound">>, from = 1) =>
  titled(from, from + kinds.length - 1).map((r, i) => ({ ...r, holds: kinds[i]! }) as WalkRow);
const SONG = ["sound"] as const;
const CLIP = ["picture", "sound"] as const;
// A list task's walk of `rows`, ended Done.
const walkedList = (
  h: Effect.Success<typeof setup>,
  list: string,
  rows: ReadonlyArray<WalkRow>,
  id: string,
) =>
  Effect.gen(function* () {
    const c = yield* h.probeOf(id);
    yield* walk(c, list, header(list), [rows]);
    yield* c.end(listed(list, header(list)));
    return yield* h.until(id, (x) => x["state"]["_tag"] === "done");
  });
// Presses a notice's take_kind: its edit, written as a client sends it.
const press = (h: Effect.Success<typeof setup>, n: Rec, task: string) =>
  h.write(task, takeCall(n["actions"][0], task));
const addCount = (h: Effect.Success<typeof setup>) =>
  Effect.map(h.sql<{ n: number }>`SELECT count(*) AS n FROM tasks_adds`, (r) => r[0]!.n);
// The add made after `old`'s, with its list task.
const againOf = (h: Effect.Success<typeof setup>, old: string) =>
  Effect.gen(function* () {
    const a = (yield* h.sql<{ key: string }>`
      SELECT key FROM tasks_adds WHERE key <> ${old} ORDER BY added DESC, rowid DESC LIMIT 1`)[0]!;
    const t = (yield* h.sql<{ id: string }>`
      SELECT id FROM tasks_tasks WHERE add_key = ${a.key} ORDER BY added, rowid LIMIT 1`)[0]!;
    return { key: a.key, id: t.id };
  });
const decisionsOf = (h: Effect.Success<typeof setup>, key: string) =>
  Effect.map(
    h.sql<{ link: string; code: string }>`
      SELECT link, coalesce(json_extract(reason, '$.code'), 'kept') AS code FROM tasks_decisions
      WHERE add_key = ${key} ORDER BY position`,
    (rows) => rows.map((r) => [r.link.slice(`https://${SITE}/`.length), r.code]),
  );

it.effect(
  "an edit that takes a list's skipped entries again as the kind they have makes an add of only them, once while it stands, and fetches none the list kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const mixed = yield* h.add(linkOf("ML"), { profile: "builtin.1080p" });
      const m = yield* walkedList(h, "ML", holding([CLIP, SONG, CLIP, SONG]), mixed.id);
      const fix = notice(m, "entries_wrong_kind")!;
      // Only this notice's own fix, an edit; the channel-videos fix is an add.
      expect(fix["actions"].map((a: Rec) => a["code"])).toEqual(["take_kind"]);
      const before = yield* addCount(h);

      // Row 1: the songs get tasks, every other entry is turned away not
      // picked, and the clips the list kept are never made again.
      expect((yield* press(h, fix, mixed.id)).changed).toEqual([mixed.id]);
      expect(yield* addCount(h)).toBe(before + 1);
      const again = yield* againOf(h, mixed.key);
      yield* walkedList(h, "ML", holding([CLIP, SONG, CLIP, SONG]), again.id);
      expect(linksOf(yield* h.entryTasks(again.key, again.id))).toEqual(["v2", "v4"]);
      expect(yield* decisionsOf(h, again.key)).toEqual([
        ["v1", "not_picked"],
        ["v2", "kept"],
        ["v3", "not_picked"],
        ["v4", "kept"],
      ]);
      expect(linksOf(yield* h.entryTasks(mixed.key, mixed.id))).toEqual(["v1", "v3"]);

      // Row 2: while the add the press made stands, a second press is unchanged.
      expect((yield* press(h, fix, mixed.id)).unchanged).toEqual([mixed.id]);
      expect(yield* addCount(h)).toBe(before + 1);

      // Row 3: removed, it applies again.
      yield* h.tasks().removeAdd(again.key, undefined, h.session, false);
      expect(yield* addCount(h)).toBe(before);
      expect((yield* press(h, fix, mixed.id)).changed).toEqual([mixed.id]);
      expect(yield* addCount(h)).toBe(before + 1);

      // Row 4: a Retry that turns away a new song, while the add the last
      // press made stands: a press takes the new song alone, then nothing.
      yield* h.write(mixed.id, { retry: true });
      yield* walkedList(h, "ML", holding([CLIP, SONG, CLIP, SONG, SONG]), mixed.id);
      expect((yield* press(h, fix, mixed.id)).changed).toEqual([mixed.id]);
      const grown = yield* againOf(h, mixed.key);
      yield* walkedList(h, "ML", holding([CLIP, SONG, CLIP, SONG, SONG]), grown.id);
      expect(linksOf(yield* h.entryTasks(grown.key, grown.id))).toEqual(["v5"]);
      expect((yield* press(h, fix, mixed.id)).unchanged).toEqual([mixed.id]);
      expect(yield* addCount(h)).toBe(before + 2);

      // Row 5: a list that kept nothing is taken through the same edit.
      const album = yield* h.add(linkOf("AL"), { profile: "builtin.1080p" });
      const r = yield* walkedList(h, "AL", holding([SONG, SONG, SONG]), album.id);
      expect((yield* press(h, notice(r, "entries_wrong_kind")!, album.id)).changed).toEqual([
        album.id,
      ]);
      const all = yield* againOf(h, album.key);
      yield* walkedList(h, "AL", holding([SONG, SONG, SONG]), all.id);
      expect(linksOf(yield* h.entryTasks(all.key, all.id))).toEqual(["v1", "v2", "v3"]);

      // A list that turned nothing away for its kind has nothing to take.
      const plain = yield* h.add(linkOf("PL"));
      const pr = yield* walkedList(h, "PL", titled(1, 2), plain.id);
      expect(notice(pr, "entries_wrong_kind")).toBeUndefined();
      expect(
        (yield* h.write(plain.id, { again: { kind: "audio" } })).skipped.map((s) => s.code),
      ).toEqual(["not_settable"]);
    }),
);

// Bug: a press whose new add was refused reported the list task changed,
// so the person saw success while nothing was added.
it.effect(
  "taking a list's skipped entries again at a site Arroxy no longer downloads from says why and adds nothing, then adds once the site is lifted",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const mixed = yield* h.add(linkOf("ML"), { profile: "builtin.1080p" });
      const fix = notice(
        yield* walkedList(h, "ML", holding([CLIP, SONG]), mixed.id),
        "entries_wrong_kind",
      )!;
      const before = yield* addCount(h);
      h.refusing.add(SITE);
      const refused = yield* press(h, fix, mixed.id);
      expect(refused.changed).toEqual([]);
      expect(refused.skipped).toEqual([
        {
          code: "ignored_input",
          params: { reason: { code: "site_refused", params: { site: SITE } } },
          path: ["patch", "again"],
          ids: [mixed.id],
        },
      ]);
      expect(yield* addCount(h)).toBe(before);
      h.refusing.delete(SITE);
      expect((yield* press(h, fix, mixed.id)).changed).toEqual([mixed.id]);
      expect(yield* addCount(h)).toBe(before + 1);
    }),
);

it.effect(
  "an add whose nested list failed to be walked isn't complete, naming the entry that leads to it, until it is walked again; one whose nested list is gone is",
  () =>
    Effect.gen(function* () {
      const nested = (h: Effect.Success<typeof setup>) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf("CH"));
          const ch = header("CH", { kind: "channel" });
          const c = yield* h.probeOf(id);
          yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
          yield* c.end(listed("CH", ch));
          const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
          return { id, key, ch, videos: videos!, tab: yield* h.probeOf(id, videos!.id) };
        });
      const complete = (h: Effect.Success<typeof setup>, key: string) =>
        Effect.map(h.tasks().addRecord(key, true), (a) => a?.["completeness"] as Rec);
      const h = yield* setup;
      const f = yield* nested(h);
      yield* f.tab.end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "the page failed" } },
      });
      const r = yield* h.until(f.id, (x) => x["state"]["_tag"] === "done");
      const failed = yield* complete(h, f.key);
      expect([failed["complete"], failed["notWalked"]?.["count"]]).toEqual([false, 1]);
      expect(failed["notWalked"]["of"]["where"]["ids"]).toEqual([f.videos.id]);
      expect(notice(r, "list_not_walked")!["params"]["entry"]).toBe(f.videos.id);
      const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "CH" }));
      expect(
        (pl["list"]["completeness"] as ReadonlyArray<Rec>).map(
          (k) => k["completeness"]["complete"],
        ),
      ).toEqual([false]);
      // Walking it again walks the tab, and the add is complete.
      yield* h.write(
        f.id,
        notice(r, "list_not_walked")!["actions"][0]["call"]["batch"][0]["patch"],
      );
      const again = yield* h.probeOf(f.id);
      yield* walk(again, "CH", f.ch, [
        [listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })],
      ]);
      yield* again.end(listed("CH", f.ch));
      const tab2 = yield* h.probeOf(f.id, f.videos.id);
      yield* walk(tab2, "CH-videos", header("CH-videos"), [items(1, 1)]);
      yield* tab2.end(listed("CH-videos", header("CH-videos")));
      yield* h.until(f.id, (x) => x["state"]["_tag"] === "done");
      const walked = yield* complete(h, f.key);
      expect([
        walked["notWalked"]["count"],
        walked["undecided"]["count"],
        walked["listing"],
      ]).toEqual([0, 0, false]);
      expect(
        (
          strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "CH" }))["list"][
            "completeness"
          ] as ReadonlyArray<Rec>
        ).map((k) => k["completeness"]["notWalked"]["count"]),
      ).toEqual([0]);
      const h2 = yield* setup;
      const g = yield* nested(h2);
      yield* g.tab.end({ _tag: "gone" });
      yield* h2.until(g.id, (x) => x["state"]["_tag"] === "done");
      const gone = yield* complete(h2, g.key);
      expect([gone["complete"], gone["notWalked"]["count"]]).toEqual([true, 0]);
    }),
);

const failedTab: SiteEnded<Probed> = {
  _tag: "failed",
  failure: { code: "engine_error", params: { engine: "fake", output: "the page failed" } },
};

it.effect(
  "Download the rest inside an unended walk, its first listing's probe still running, asks the yes to a size it can't count, then lists on, and a later page of the task's own list that fails fails the task; before the walk has listed a list there is no rest",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A link that names a list, not listed yet.
      const early = yield* h.add("http://fixture.test/list/L");
      expect((yield* h.write(early.id, { rest: { sizeOk: true } })).skipped).toEqual([
        expect.objectContaining({ code: "not_settable" }),
      ]);
      const { id } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // A tab and 120 items: the tab counts as one of the first 100, and its
      // walk keeps the task going after the list stops at row 100.
      yield* walk(c, "PL", pl, [
        [listRow("T", 1, { listKind: "tab", tab: "videos" }), ...items(2, 120)],
      ]);
      // The task hasn't ended: Download the rest is `rest` alone.  The list
      // reports no total and isn't listed to its end, so it asks a yes.
      const stopped = yield* h.until(id, (x) => notice(x, "kept_first") !== undefined);
      const take = (notice(stopped, "kept_first")!["actions"] as ReadonlyArray<Rec>)[0]!;
      expect([take["code"], take["call"]["batch"][0]["patch"], take["size"]]).toEqual([
        "take_rest",
        { rest: {} },
        { known: false, ask: true },
      ]);
      // Without the yes it is skipped, and the list stays stopped.
      expect((yield* h.write(id, { rest: {} })).skipped).toEqual([
        expect.objectContaining({
          code: "size_unconfirmed",
          params: { known: false, paused: false },
        }),
      ]);
      expect(notice(yield* h.record(id), "kept_first")).toBeDefined();
      yield* h.write(id, { rest: { sizeOk: true } });
      // Its kept_first goes as the list lists on.
      expect(notice(yield* h.record(id), "kept_first")).toBeUndefined();
      yield* c.end(listed("PL", pl));
      const [tab] = yield* h.library.entriesOf({ site: SITE, id: "PL" }, { isList: true });
      const t = yield* h.probeOf(id, tab!.id);
      const next = yield* h.probeOf(id);
      expect(next.walk?.cursor).toBe("c1");
      const failure: Failed = {
        code: "engine_error",
        params: { engine: "fake", output: "the page failed" },
      };
      yield* next.end({ _tag: "failed", failure });
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "failed");
      expect(r["state"]["failure"]).toMatchObject(failure);
      expect(h.stopped).toContain(stepId(t.step));
      // Retry goes on from where it stopped.
      yield* h.write(id, { retry: true });
      expect((yield* h.probeOf(id)).walk?.cursor).toBe("c1");
    }),
);

// Bug: Download the rest of one list of a walk still under way, asked under
// its add's pause, let every list of the walk list through that pause; under
// the list's own pause it listed nothing until Resume.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each(["its add's", "the list's own"] as const)(
  "Download the rest of one list of an unended walk under %s pause lists that list on through the pause, the entries it adds held, while another list of the walk stays held; the list's task shows no pause while it lists, in its record, its actions, find and Resume add's count, and that pause once only the held list is left",
  (by) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // A tab and 120 items: the list stops at row 100, and the tab's own
      // walk keeps the task going.
      yield* walk(c, "PL", pl, [
        [listRow("T", 1, { listKind: "tab", tab: "videos" }), ...items(2, 120)],
      ]);
      yield* h.until(id, (x) => notice(x, "kept_first") !== undefined);
      yield* c.end(listed("PL", pl));
      const [tab] = yield* h.library.entriesOf({ site: SITE, id: "PL" }, { isList: true });
      const t = yield* h.probeOf(id, tab!.id);
      const pause = (want: "paused" | "go") =>
        by === "its add's"
          ? h.tasks().writeAdd(key, { want }, undefined, h.session, false)
          : h.write(id, { want });
      yield* pause("paused");
      yield* h.until(id, () => h.stopped.includes(stepId(t.step)));
      const tabStarts = () =>
        Effect.map(h.started, (all) => all.filter((x) => x.step.on === tab!.id).length);
      const before = yield* tabStarts();
      const kept = (yield* h.entryTasks(key, id)).length;
      yield* h.write(id, { rest: { sizeOk: true } });
      // The list lists on from where it stopped, and the entries it adds wait.
      const next = yield* h.probeOf(id);
      expect(next.walk?.cursor).toBe("c1");
      // Listing, it shows no pause, in its record, its actions and find,
      // and the downloads Resume add counts are those its set finds.
      const pausedBy = by === "its add's" ? "add" : "task";
      const codes = (r: Rec) => (r["actions"] as ReadonlyArray<Rec>).map((x) => x["code"]);
      const found = (where: Obj) =>
        Effect.map(h.tasks().select(where as never), ({ rows }) => rows.map((r) => r.t.id));
      const listing = (yield* h.record(id))!;
      expect(listing["state"]).toEqual({ _tag: "active" });
      expect(codes(listing)).not.toContain("resume_add");
      expect(yield* found({ pausedBy: [pausedBy] })).not.toContain(id);
      if (by === "its add's") {
        const resume = (
          (yield* h.record((yield* h.entryTasks(key, id))[0]!.id))!["actions"] as ReadonlyArray<Rec>
        ).find((x) => x["code"] === "resume_add")!;
        const of = yield* found(resume["reach"]["of"]["where"]);
        expect(of).not.toContain(id);
        expect(resume["reach"]["count"]).toBe(of.length);
      }
      yield* next.end(listed("PL", pl));
      yield* h.until(id, (x) => notice(x, "kept_first") === undefined);
      // Once its listing's end lands, only the held tab is left.
      const left = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "paused");
      expect(left["state"]).toMatchObject({ wait: { _tag: "paused", by: pausedBy } });
      expect(yield* found({ pausedBy: [pausedBy] })).toContain(id);
      if (by === "its add's") expect(codes(left)).toContain("resume_add");
      const entries = yield* h.entryTasks(key, id);
      expect(entries.length).toBeGreaterThan(kept);
      expect((yield* h.record(entries.at(-1)!.id))!["state"]).toMatchObject({
        wait: { _tag: "paused" },
      });
      // The tab's walk stays held until the pause is lifted.
      expect(yield* tabStarts()).toBe(before);
      yield* pause("go");
      yield* h.probeOf(id, tab!.id);
    }),
);

// An older core kept Download the rest's stamp on the add's budget row for
// the list (`tasks_budgets.rest_at`), not on the walk's row: a database it
// left mid-walk still lists that list through the pause once a newer core
// starts on it.
it.effect(
  "a walk whose Download the rest an older core stamped on the list's budget, under its add's pause, lists that list on through the pause once a core starts on its database, its other list still held",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // A tab and 120 items: the list stops at row 100, and the tab's own
      // walk keeps the task going.
      yield* walk(c, "PL", pl, [
        [listRow("T", 1, { listKind: "tab", tab: "videos" }), ...items(2, 120)],
      ]);
      yield* h.until(id, (x) => notice(x, "kept_first") !== undefined);
      yield* c.end(listed("PL", pl));
      const [tab] = yield* h.library.entriesOf({ site: SITE, id: "PL" }, { isList: true });
      yield* h.probeOf(id, tab!.id);
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      yield* h.write(id, { rest: { sizeOk: true } });
      // As the older core left it: the stamp on the budget row alone.
      yield* h.sql`UPDATE tasks_budgets SET rest_at = (
          SELECT json_extract(w.data, '$.restAt') FROM tasks_walked w
          WHERE w.task = ${id} AND w.row = 'list' AND w.entry = '')
        WHERE add_key = ${key} AND list_site = ${SITE} AND list_id = 'PL'`;
      yield* h.sql`UPDATE tasks_walked SET data = json_remove(data, '$.restAt')
        WHERE task = ${id} AND row = 'list'`;
      yield* h.restart;
      expect((yield* h.probeOf(id)).walk?.cursor).toBe("c1");
      expect((yield* h.started).filter((x) => x.step.on === tab!.id)).toEqual([]);
    }),
);

// Bug: two walks of one add that both list a list shared its Download the
// rest, so asking it in one walk let the other list that list through the
// add's pause too.
it.effect(
  "Download the rest of a list two links of one paste both walk lists it through the add's pause in the walk it was asked of alone, the other walk's listing of it held, and the other walk's end leaves it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(10);
      const { id, key } = yield* h.add(linkOf("A"), {
        inputs: [linkOf("A"), linkOf("B")].map((url) => ({ _tag: "link", url })),
      });
      const [b] = yield* h.entryTasks(key, id);
      const s = header("S");
      // A lists S to its stop at row 10 and ends; B then walks S too, and
      // is listing it when the add is paused.
      const ca = yield* h.probeOf(id);
      yield* walk(ca, "A", header("A"), [[listRow("S", 1)]]);
      yield* ca.end(listed("A", header("A")));
      const [sa] = yield* h.library.entriesOf({ site: SITE, id: "A" }, { isList: true });
      const la = yield* h.probeOf(id, sa!.id);
      yield* walk(la, "S", s, [items(1, 12)]);
      yield* la.end(listed("S", s));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const cb = yield* h.probeOf(b!.id);
      yield* walk(cb, "B", header("B"), [[listRow("S", 1)]]);
      yield* cb.end(listed("B", header("B")));
      const [sb] = yield* h.library.entriesOf({ site: SITE, id: "B" }, { isList: true });
      const lb = yield* h.probeOf(b!.id, sb!.id);
      yield* walk(lb, "S", s, [items(1, 4)]);
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      yield* h.until(b!.id, () => h.stopped.includes(stepId(lb.step)));
      const bStarts = () =>
        Effect.map(h.started, (all) => all.filter((x) => x.step.task === b!.id).length);
      const before = yield* bStarts();
      // Download the rest of S in A walks A again through the pause.
      yield* h.write(id, { rest: { entry: sa!.id, sizeOk: true }, retry: true });
      const again = yield* h.probeOf(id, undefined, 2);
      // B's walk, readied again by its own pause and Resume, keeps S held.
      const readyB = Effect.gen(function* () {
        yield* h.write(b!.id, { want: "paused" });
        yield* h.write(b!.id, { want: "go" });
      });
      yield* readyB;
      expect(yield* bStarts()).toBe(before);
      // Asked of B, S lists on in B, and still does once A's walk ends.
      yield* h.write(b!.id, { rest: { entry: sb!.id, sizeOk: true } });
      const listing = yield* h.probeOf(b!.id, sb!.id);
      yield* walk(again, "A", header("A"), [[listRow("S", 1)]]);
      yield* again.end(listed("A", header("A")));
      const sa2 = yield* h.probeOf(id, sa!.id, 2);
      yield* walk(sa2, "S", s, [items(1, 12)], true);
      yield* sa2.end(listed("S", s));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* walk(listing, "S", s, [items(1, 20)])).toEqual(["more"]);
    }),
);

// An item's offer of sound alone, as an entry probe gets it.
const heard = (id: string): SiteEnded<Probed> => {
  const p = itemProbed(id);
  if (p._tag !== "done") throw new Error("not done");
  const offer = {
    ...p.value.offer,
    parts: [{ id: "sound", kind: "sound" }],
    formats: [{ id: "a", carries: ["sound"] }],
  } as Offer;
  return { ...p, value: { ...p.value, offer } };
};
// An item's offer as an entry probe gets it.
const itemProbed = (id: string, catalog: Obj = {}): SiteEnded<Probed> => ({
  _tag: "done",
  value: {
    item: { site: SITE, id },
    offer: {
      link: linkOf(id),
      catalog: { title: id, ...catalog },
      parts: [{ id: "picture", kind: "picture" }],
      formats: [{ id: "f", carries: ["picture"], height: 720, videoCodec: "h264" }],
      outputs: ["media"],
    } as Offer,
    fetchData: {
      downloader: "fake",
      version: "1",
      route: "direct",
      identity: "anonymous",
      who: "[]",
      link: linkOf(id),
      data: null,
    },
  },
});

it.effect(
  "an entry its listing can't judge gets an entry probe, whose outcome its task takes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // The listing shows no dates: each row waits for its entry probe.
      expect(yield* walk(c, "PL", pl, [items(1, 5)])).toEqual(["more"]);
      yield* c.end(listed("PL", pl));
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const probes = yield* Effect.forEach(es, (e) => h.probeOf(id, e.id));
      expect(probes.map((p) => p.link)).toEqual(range(1, 5).map(linkOf));
      // Each is in line already, while its look-up is still to say whether it fits.
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 5));
      yield* probes[0]!.end(itemProbed("v1", { date: "2026-07-01" }));
      yield* probes[1]!.end(itemProbed("v2", { date: "2026-01-01" }));
      yield* probes[2]!.end({ _tag: "gone" });
      const signIn = {
        code: "sign_in" as const,
        params: { site: SITE, why: "unknown" as const, tried: [] },
        since: 0,
        keys: [`sign_in:${SITE}`],
        startNow: false,
        tryNow: false,
      };
      yield* probes[3]!.end({ _tag: "hold", hold: signIn });
      // A slot, pacing, a site refusing this network or a tool being set up
      // is the entry probe's own to wait out.
      yield* probes[4]!.end({
        _tag: "hold",
        hold: { ...signIn, code: "pacing", params: { site: SITE, cap: false }, until: 1_000 },
      });
      yield* TestClock.adjust("1 second");
      const refused = yield* h.probeOf(id, es[4]!.id);
      yield* refused.end({
        _tag: "hold",
        hold: { ...signIn, code: "blocked", params: { site: SITE }, until: 1_500 },
      });
      yield* TestClock.adjust("1 second");
      const again = yield* h.probeOf(id, es[4]!.id);
      yield* again.end({
        _tag: "hold",
        hold: { ...signIn, code: "tool_setup", params: { tool: "yt-dlp" }, until: 2_000 },
      });
      yield* TestClock.adjust("1 second");
      // So is another lookup of the same item, as the hand-off of a post's
      // video to its site's video downloader, whose hold has lifted.
      const handed = yield* h.probeOf(id, es[4]!.id);
      yield* handed.end({
        _tag: "hold",
        hold: { ...signIn, code: "looking_up", keys: [], until: 3_000 },
      });
      yield* TestClock.adjust("1 second");
      yield* (yield* h.probeOf(id, es[4]!.id)).end(itemProbed("v5", { date: "2026-08-01" }));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const tasks = yield* h.entryTasks(key, id);
      expect(linksOf(tasks)).toEqual(["v1", "v3", "v4", "v5"]);
      const [v1, v3, v4] = yield* Effect.forEach(tasks.slice(0, 3), (t) => h.record(t.id));
      // v1's task has its offer already: it asks the site nothing again.
      expect(v1!["item"]).toEqual({ site: SITE, id: "v1" });
      expect((yield* h.started).some((x) => x.step.task === tasks[0]!.id)).toBe(false);
      expect([v3!["state"]["_tag"], v3!["state"]["failure"]["code"]]).toEqual(["failed", "gone"]);
      expect(v4!["state"]["wait"]["hold"]["code"]).toBe("sign_in");
      // Its entry shows its task's state but never the wait.
      const entry = strict(yield* h.tasks().entries.entryRecord(es[3]!.id, [key]));
      expect(entry["decisions"][0]["decision"]["taskState"]).toEqual({
        _tag: v4!["state"]["_tag"],
      });
    }),
);

// A video with sound in `language`, or in one its site doesn't name, that
// comes to `size` bytes, or to what its site doesn't say.
const spoken = (id: string, language?: string, size?: number): SiteEnded<Probed> => {
  const p = itemProbed(id);
  if (p._tag !== "done") throw new Error("not done");
  const offer = {
    ...p.value.offer,
    parts: [
      { id: "picture", kind: "picture" },
      { id: "sound", kind: "sound", ...(language === undefined ? {} : { language }) },
    ],
    formats: [
      {
        id: "f",
        carries: ["picture", "sound"],
        height: 720,
        videoCodec: "h264",
        audioCodec: "aac",
        ...(size === undefined ? {} : { size }),
      },
    ],
  } as Offer;
  return { ...p, value: { ...p.value, offer } };
};

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  {
    by: "a language",
    choices: { "filter.language": ["uk"] },
    fits: spoken("v2", "uk"),
    unsaid: spoken("v3"),
    code: "filter.language",
    // One added by itself isn't judged by it, so nothing is taken off.
    again: '"again":true',
  },
  {
    by: "a size",
    choices: { "filter.size": { max: 100 } },
    fits: spoken("v2", "en", 100),
    unsaid: spoken("v3", "en"),
    code: "filter.size",
    again: '"filter.size":"none"',
  },
])(
  "a list leaves out the entries $by keeps out and goes on until how many fit, looking up no more than it needs, and none for its question, and offers one it left out again where nothing keeps it out",
  ({ choices, fits, unsaid, code, again }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = header("PL");
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", howMany: 2, ...choices },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 5)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const lookedUp = Effect.map(h.started, (all) =>
        all.flatMap((x) => (x.step.on === undefined ? [] : [x.step.on])),
      );
      expect(yield* lookedUp).toEqual([]);
      yield* send(h, answering(q, { sizeOk: true }));
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      yield* (yield* h.probeOf(id, es[0]!.id)).end(spoken("v1", "en", 101));
      yield* (yield* h.probeOf(id, es[1]!.id)).end(fits);
      // v1 gave its place back, which v3 takes: nothing says it doesn't fit.
      yield* (yield* h.probeOf(id, es[2]!.id)).end(unsaid);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const tasks = yield* h.entryTasks(key, id);
      expect(linksOf(tasks)).toEqual(["v2", "v3"]);
      const out = strict(yield* h.tasks().entries.entryRecord(es[0]!.id, [key]));
      expect(out["decisions"][0]["decision"]).toMatchObject({ reason: { code: "filter" } });
      expect(JSON.stringify(out["decisions"][0]["decision"])).toContain(code);
      const calls = JSON.stringify(out, (k, v) =>
        k === "actions" ? (v as ReadonlyArray<Rec>).map((a) => a["call"]) : (v as unknown),
      );
      expect(calls).toContain(again);
      // The rest are never looked up, nor the kept ones a second time.
      expect(yield* lookedUp).toEqual([]);
      expect((yield* h.started).some((x) => tasks.some((t) => t.id === x.step.task))).toBe(false);
    }),
);

// A search's one result is a video the person asked for, as a pasted link is
// (contract, "filter.language"); several are a list's.  v1 is in English, the
// others in Ukrainian.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { takes: "its one result", choices: {}, looks: 1, kept: ["v1"] },
  {
    takes: "two of its results",
    choices: { howMany: 2 },
    looks: 3,
    out: "1 left out: 1 in other languages",
    kept: ["v2", "v3"],
  },
  {
    takes: "the one result picked, beside one too long",
    choices: { entries: "ask", "filter.duration": { max: 120_000 } },
    long: "v2",
    keep: ["v1"],
    looks: 1,
    out: "1 left out: 1 too long",
    kept: ["v1"],
  },
  {
    takes: "the two results picked",
    choices: { entries: "ask" },
    keep: ["v1", "v2"],
    looks: 2,
    out: "1 left out: 1 in other languages",
    kept: ["v2"],
  },
  {
    takes: "the one of two an answer leaves",
    choices: { entries: "ask", howMany: 2 },
    but: ["v2"],
    looks: 1,
    kept: ["v1"],
  },
] as ReadonlyArray<{
  takes: string;
  choices: Rec;
  long?: string;
  keep?: ReadonlyArray<string>;
  but?: ReadonlyArray<string>;
  looks: number;
  out?: string;
  kept: ReadonlyArray<string>;
}>)(
  "a search under Languages that takes $takes leaves out what is in another language only where it takes several",
  ({ choices, long, keep, but, looks, out, kept }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const sr = header("SR", { kind: "search" });
      const { id, key } = yield* h.add(linkOf("SR"), {
        choices: { "filter.language": ["uk"], ...choices },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "SR", sr, [
        titled(1, 3).map((r) => (r.leadsTo.id === long ? { ...r, duration: 600_000 } : r)),
      ]);
      yield* c.end(listed("SR", sr));
      if (choices["entries"] === "ask") {
        const q = yield* openQuestion(h, id);
        const page = yield* listedOf(h, q);
        const idsOf = (vs: ReadonlyArray<string>) =>
          vs.map((v) => page.find((e) => e["leadsTo"]["id"] === v)!["id"]);
        const pick = but === undefined ? idsOf(keep!) : { preselected: { but: idsOf(but) } };
        yield* send(h, answering(q, { keep: pick }));
      }
      for (let n = 1; n <= looks; n++) {
        const probe = yield* h.nextStarted;
        const v = linksOf([probe])[0]!;
        yield* probe.end(spoken(v, v === "v1" ? "en" : "uk"));
      }
      yield* h.until(id, () => Effect.map(h.toJudge(id), (waiting) => waiting.length === 0));
      expect((yield* h.record(id))["leftOut"]?.["message"]).toBe(out);
      // One left out goes from Downloads once it is counted.
      yield* h.until(id, () =>
        Effect.map(h.entryTasks(key, id), (ts) => linksOf(ts).join() === kept.join()),
      );
      for (const t of yield* h.entryTasks(key, id)) {
        const x = yield* h.until(t.id, (y) => y["item"] !== undefined);
        expect(x["state"]["_tag"]).not.toBe("failed");
      }
    }),
);

it.effect(
  "a search's one result under Languages stays wanted once Download the rest takes more, a Retry of it included, while the rest are judged",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const sr = header("SR", { kind: "search" });
      const { id, key } = yield* h.add(linkOf("SR"), { choices: { "filter.language": ["uk"] } });
      const list = Effect.gen(function* () {
        const c = yield* h.probeOf(id);
        yield* walk(c, "SR", sr, [titled(1, 3)]);
        yield* c.end(listed("SR", sr));
      });
      yield* list;
      const look = (language: string) =>
        Effect.gen(function* () {
          const probe = yield* h.nextStarted;
          yield* probe.end(spoken(linksOf([probe])[0]!, language));
        });
      yield* look("en");
      const [v1] = yield* h.entryTasks(key, id);
      yield* h.until(v1!.id, (x) => x["item"] !== undefined);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(id, { rest: { sizeOk: true }, retry: true });
      yield* list;
      yield* look("en");
      yield* look("uk");
      yield* h.until(id, () => Effect.map(h.entryTasks(key, id), (ts) => ts.length === 2));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v3"]);
      const fetches = () => h.fetches.filter((f) => f.step.task === v1!.id);
      yield* h.until(v1!.id, () => fetches().length === 1);
      const failure = {
        code: "engine_error" as const,
        params: { engine: "fake", output: "it failed" },
      };
      yield* fetches()[0]!.end({ _tag: "failed", failure });
      yield* h.until(v1!.id, (x) => x["state"]["_tag"] === "failed");
      yield* h.write(v1!.id, { retry: true });
      yield* look("en");
      yield* h.until(v1!.id, () => fetches().length === 2);
    }),
);

it.effect(
  "a search's open question follows its How many under Languages: set to one, it no longer marks the top result as left out, and its Download takes that one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const sr = header("SR", { kind: "search" });
      const { id, key } = yield* h.add(linkOf("SR"), {
        choices: {
          entries: "ask",
          howMany: 3,
          "filter.language": ["uk"],
          "filter.views": { min: 1 },
        },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "SR", sr, [titled(1, 3)], true);
      yield* c.end(listed("SR", sr));
      yield* openQuestion(h, id);
      for (const [n, e] of (yield* h.library.entriesOf({ site: SITE, id: "SR" })).entries())
        yield* (yield* h.probeOf(id, e.id)).end(spoken(`v${n + 1}`, n === 0 ? "en" : "uk"));
      const shows = (out: string) =>
        h.until(id, (x) =>
          Effect.map(
            listedOf(h, x["state"]["question"] as Rec),
            (rows) => rows.map((r) => r["out"]?.["params"]["filter"]).join() === out,
          ),
        );
      yield* shows("filter.language,,");
      yield* h.write(id, { choices: { howMany: 1 } });
      yield* shows(",,");
      yield* send(h, answering(yield* openQuestion(h, id), {}));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
    }),
);

it.effect("a pasted post's videos all download, whatever languages a list's filter keeps", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const post = header("PO", { kind: "post" });
    const { id, key } = yield* h.add(linkOf("PO"), { choices: { "filter.language": ["uk"] } });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PO", post, [titled(1, 2)], true);
    yield* c.end(listed("PO", post));
    for (const _ of [1, 2]) {
      const probe = yield* h.nextStarted;
      yield* probe.end(spoken(linksOf([probe])[0]!, "en"));
    }
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const tasks = yield* h.entryTasks(key, id);
    expect(linksOf(tasks)).toEqual(["v1", "v2"]);
    for (const t of tasks) yield* h.until(t.id, () => h.fetches.some((f) => f.step.task === t.id));
  }),
);

// Bug: a playlist under "at least 1,000 views" downloaded the videos its site
// gives no views of, and said nothing.
it.effect(
  "a list says which entries it keeps only since their site doesn't say what a filter reads: on its question's rows once they are looked up, with each one's decision, and in one notice when it is done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = header("PL");
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.views": { min: 1000 }, "filter.language": ["uk"] },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 5)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const said = Effect.map(listedOf(h, q), (rows) =>
        rows.map((r) => r["out"]?.["params"]["filter"] ?? r["unsaid"]),
      );
      expect(yield* said).toEqual([undefined, undefined, undefined, undefined, undefined]);
      const seen = (p: SiteEnded<Probed>, views: number): SiteEnded<Probed> =>
        p._tag === "done" ? { ...p, value: { ...p.value, offer: { ...p.value.offer, views } } } : p;
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const looks = [
        seen(spoken("v1", "uk"), 999),
        seen(spoken("v2", "uk"), 1000),
        seen(spoken("v3"), 1000),
        spoken("v4"),
        // Its look-up failed, so nothing is known of what its site says.
        { _tag: "gone" } as const,
      ];
      for (const [n, look] of looks.entries()) yield* (yield* h.probeOf(id, es[n]!.id)).end(look);
      yield* h.until(id, () =>
        Effect.map(listedOf(h, q), (rows) => rows.every((r) => r["probing"] === false)),
      );
      const both = ["filter.views", "filter.language"];
      expect(yield* said).toEqual([
        "filter.views",
        undefined,
        ["filter.language"],
        both,
        undefined,
      ]);
      yield* send(h, answering(q, { sizeOk: true }));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(done, "kept_unsaid")?.["params"]).toEqual({
        count: 2,
        filters: both,
        entryWord: "items",
      });
      const decided = yield* Effect.forEach(es, (e) =>
        Effect.map(
          h.tasks().entries.entryRecord(e.id, [key]),
          (r) => strict(r)["decisions"][0]["decision"]["unsaid"],
        ),
      );
      expect(decided).toEqual([undefined, undefined, ["filter.language"], both, undefined]);
    }),
);

it.effect(
  "the log is told of a download that fails, of an entry added already failed and of one that waits for a person",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        inputs: [linkOf("PL"), linkOf("solo")].map((url) => ({ _tag: "link", url })),
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const [solo] = yield* h.entryTasks(key, id);
      const failure = {
        code: "engine_error" as const,
        params: { engine: "fake", output: "it failed" },
      };
      yield* (yield* h.probeOf(solo!.id)).end({ _tag: "failed", failure });
      yield* h.until(solo!.id, (x) => x["state"]["_tag"] === "failed");
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 2)]);
      yield* c.end(listed("PL", pl));
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      yield* (yield* h.probeOf(id, es[0]!.id)).end({ _tag: "gone" });
      yield* (yield* h.probeOf(id, es[1]!.id)).end({
        _tag: "hold",
        hold: {
          code: "sign_in",
          params: { site: SITE, why: "unknown", tried: [] },
          since: 0,
          keys: [`sign_in:${SITE}`],
          startNow: false,
          tryNow: false,
        },
      });
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(h.told.map((t) => [t.of, "code" in t ? t.code : undefined])).toEqual(
        expect.arrayContaining([
          ["failure", "engine_error"],
          ["failure", "gone"],
          ["hold", "sign_in"],
        ]),
      );
    }),
);

// A look-up can be large: yt-dlp's for a YouTube video lists every caption
// track, among its formats and, some megabytes, in the downloader's data
// kept unread for the fetch.  A page that waits for its answer reads its
// rows on each look-up's end and on each read of the page.
it.effect(
  "a which-entries page whose entry look-ups are large reads no downloader's data as another look-up ends or the page is read, nor any entry's offer on a read of the page, and an entry it keeps takes its look-up without asking the site again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const FAT = 1_000_000;
      const fat = (v: string): SiteEnded<Probed> => {
        const p = itemProbed(v);
        if (p._tag !== "done") throw new Error("not done");
        const tracks = Array.from({ length: 1000 }, (_, k) => ({
          id: `track-${k}`,
          carries: ["subtitles"],
        }));
        return {
          ...p,
          value: {
            ...p.value,
            offer: { ...p.value.offer, formats: [...p.value.offer.formats, ...tracks] } as Offer,
            fetchData: { ...p.value.fetchData, data: "x".repeat(FAT) },
          },
        };
      };
      const offerSize = JSON.stringify((fat("v1") as { value: Probed }).value.offer).length;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const l = header("PL");
      // No titles: each entry on the page is filled in by its look-up.
      yield* walk(c, "PL", l, [items(1, 6)]);
      yield* c.end(listed("PL", l));
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      for (const [i, e] of es.slice(0, 5).entries())
        yield* (yield* h.probeOf(id, e.id)).end(fat(`v${i + 1}`));
      const last = yield* h.probeOf(id, es[5]!.id);
      // What the core parses of the look-ups' large parts while `f` runs: a
      // text holding an offer's tracks or the downloader's data.  Every other
      // parse in the process is left out, such as the test runner reading a
      // module's source map the first time a stack through it is formatted,
      // which a loaded runner may do inside the window.
      // Such a map holds this file's text, and with it what tells a large part.
      const large = (text: string) =>
        !text.startsWith('{"version":3') &&
        (text.includes('"track-') || text.includes("xxxxxxxxxx"));
      const parsedIn = <A, E, R>(f: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          let parsed = 0;
          const parse = JSON.parse;
          JSON.parse = (text: string, reviver?: Parameters<typeof parse>[1]) => {
            if (large(text)) parsed += text.length;
            return parse(text, reviver);
          };
          const a = yield* f.pipe(Effect.ensuring(Effect.sync(() => void (JSON.parse = parse))));
          return [a, parsed] as const;
        });
      // The page read as a client reads it: its question and its entries.
      const read = Effect.gen(function* () {
        const q = yield* openQuestion(h, id);
        expect((yield* listedOf(h, q)).length).toBe(6);
        return q;
      });
      const [, ending] = yield* parsedIn(Effect.andThen(last.end(fat("v6")), read));
      // The look-up that ended is read, never every entry's on the page.
      expect(ending).toBeLessThan(es.length * offerSize);
      const [q, reading] = yield* parsedIn(read);
      expect(reading).toBeLessThan(offerSize);
      yield* send(h, answering(q, { keep: [{ from: 1, to: 1 }] }));
      const [v1] = yield* h.entryTasks(key, id);
      expect((yield* h.record(v1!.id))!["item"]).toEqual({ site: SITE, id: "v1" });
      expect((yield* h.started).some((x) => x.step.task === v1!.id)).toBe(false);
    }),
);

// A list of thousands is looked up for minutes, in which other downloads and
// the window wait behind whatever each look-up's end reads.
it.effect(
  "look-ups of a long list that end together cost the core about what one does, not that each, and the next ones then start",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(400);
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const l = header("PL");
      // No titles: each entry on the page is filled in by its look-up.
      yield* walk(c, "PL", l, [items(1, 400)]);
      yield* c.end(listed("PL", l));
      const place = (e: { readonly leadsTo: { readonly id: string } }) =>
        Number(e.leadsTo.id.slice(1));
      const es = (yield* h.library.entriesOf({ site: SITE, id: "PL" })).toSorted(
        (a, b) => place(a) - place(b),
      );
      let asked = 0;
      const nextOnes = (n: number) =>
        Effect.forEach(es.slice(asked, (asked += n)), (e) => h.probeOf(id, e.id));
      // Two slots, and three past them for an open question.
      const running = yield* nextOnes(5);
      const rows = yield* walkedRowsRead;
      // Ends `n` look-ups at once, and answers how many rows of the walk were
      // read by the time as many others started.
      const ending = (n: number) =>
        Effect.gen(function* () {
          const before = rows();
          yield* Effect.forEach(
            running.splice(0, n),
            (p) => p.end(itemProbed(`v${place(es.find((e) => e.id === p.step.on)!)}`)),
            { concurrency: "unbounded" },
          );
          running.push(
            ...(yield* Effect.raceFirst(
              nextOnes(n),
              Effect.forever(Effect.andThen(TestClock.adjust(100), Effect.yieldNow)),
            )),
          );
          return rows() - before;
        });
      const one = yield* ending(1);
      const five = yield* ending(5);
      expect(five).toBeLessThan(2 * one);
    }),
);

it.effect(
  "waiting on a list's task, or a set by its origin or under it, takes its entries' tasks, those added later included",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      const waited = () => h.tasks().taskIdsOf({ _tag: "task", id });
      expect(yield* waited()).toEqual([id]);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [tab] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const p = yield* h.probeOf(id, tab!.id);
      yield* walk(p, "CH-videos", header("CH-videos"), [items(1, 2)]);
      const entries = (yield* h.entryTasks(key, id)).map((t) => t.id);
      expect([...(yield* waited())].sort()).toEqual([id, ...entries].sort());
      // `origin` names the same tasks but the list's own; `under` takes them all.
      const origin = yield* h.tasks().select({ origin: [{ site: SITE, id: "CH" }] });
      expect(origin.rows.map((r) => r.t.id).sort()).toEqual([...entries].sort());
      const byTask = yield* h.tasks().select({ origin: [id] });
      expect(byTask.rows.map((r) => r.t.id).sort()).toEqual([...entries].sort());
      const under = yield* h.tasks().select({ under: [id] });
      expect(under.rows.map((r) => r.t.id).sort()).toEqual([id, ...entries].sort());
    }),
);

// A mixed post (see docs/adr/0010-items-keyed-by-site-id.md): a list of kind `post` whose item has images of its
// own and leads to its video.  The task for the images is an item's task,
// and stays one at a Retry, whose probe finds the post's list again.
// Under a set kind, a task taken for the list would end done with its
// missing image never fetched.
it.effect(
  "a mixed post's images task, retried, stays an item task and fetches its missing image",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("post"), { choices: { kind: "images" } });
      const post = header("post", { kind: "post" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "post", post, [items(1, 1)]);
      const own = itemProbed("post") as { readonly value: Probed };
      // The post's probe, as the list's task and a Retry's probe both get it.
      const probed: SiteEnded<Probed> = {
        _tag: "done",
        value: {
          ...own.value,
          offer: {
            ...own.value.offer,
            list: post,
            parts: [
              { id: "image:1", kind: "image" },
              { id: "image:2", kind: "image" },
            ],
            formats: [
              { id: "i1", carries: ["image:1"], container: "jpg" },
              { id: "i2", carries: ["image:2"], container: "jpg" },
            ],
          },
        },
      };
      yield* c.end(probed);
      // The offer's handling adds the images' task and probes the video's entry.
      yield* h.until(id, () => Effect.map(h.entryTasks(key, id), (all) => all.length === 2));
      const self = (yield* h.entryTasks(key, id)).find((t) => t.link === linkOf("post"))!;
      const fetchesOf = () => h.fetches.filter((f) => f.step.task === self.id);
      yield* h.until(self.id, () => fetchesOf().length > 0);
      const first = fetchesOf()[0]!;
      const one = path.join(first.work, "i1.jpg");
      fs.writeFileSync(one, "one");
      yield* first.end({ _tag: "done", value: [{ format: "i1", parts: ["image:1"], path: one }] });
      // The second image's fetch fails.
      yield* h.until(self.id, () => fetchesOf().length > 1);
      const failure: Failed = {
        code: "engine_error",
        params: { engine: "fake", output: "no image" },
      };
      yield* fetchesOf()[1]!.end({ _tag: "failed", failure });
      yield* h.until(self.id, (x) => x["state"]["_tag"] === "failed");
      yield* h.write(self.id, { retry: true });
      const again = yield* h.probeOf(self.id);
      expect(again.walk).toBeUndefined();
      yield* again.end(probed);
      const r = yield* h.until(
        self.id,
        (x) => fetchesOf().length > 2 || x["state"]["_tag"] === "done",
      );
      expect(r["state"]["_tag"]).not.toBe("done");
      expect(fetchesOf().map((f) => f.picks.map((p) => (p as Rec)["format"]))).toEqual([
        ["i1", "i2"],
        ["i2"],
        ["i2"],
      ]);
    }),
);

it.effect("a link naming both takes the item, Automatic, and says so; `list` walks the list", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    // The fixture site's rule: an item link with `list=` names both.
    const both = "http://fixture.test/item/x?list=L";
    const { id } = yield* h.add(both);
    const c = yield* h.probeOf(id);
    expect(c.walk).toBeUndefined();
    yield* c.end(itemProbed("x"));
    const r = yield* h.until(id, (x) => notice(x, "took_item") !== undefined);
    // Download the list is offered once its task has ended.
    expect(notice(r, "took_item")?.["actions"]).toEqual([]);
    yield* h.write(id, { want: "cancelled" });
    const ended = yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
    const [take] = notice(ended, "took_item")!["actions"] as ReadonlyArray<Rec>;
    expect([take!["code"], take!["call"]["batch"][0]["patch"]]).toEqual([
      "take_list",
      { choices: { itemOrList: "list" }, retry: true },
    ]);
    const listed_ = yield* h.add(both, { choices: { itemOrList: "list" } });
    expect((yield* h.probeOf(listed_.id)).walk).toBeDefined();
  }),
);

// Bug: under its add's pause, Download the list on an item a link naming
// both took waited behind that pause and listed nothing.
it.effect(
  "Download the list, on a link naming both whose add is paused, walks the list through the pause, the entries it adds held by it; a Retry that makes the item instead, or of a link to a video, stays held",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      const { id, key } = yield* h.add(both);
      yield* (yield* h.probeOf(id)).end(itemProbed("x"));
      yield* h.until(id, (x) => notice(x, "took_item") !== undefined);
      yield* h.write(id, { want: "cancelled" });
      const ended = yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      const [take] = notice(ended, "took_item")!["actions"] as ReadonlyArray<Rec>;
      yield* h.write(id, take!["call"]["batch"][0]["patch"]);
      const c = yield* h.probeOf(id, undefined, 2);
      const l = header("L");
      yield* walk(c, "L", l, [titled(1, 2)]);
      yield* c.end(listed("L", l));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const entries = yield* h.entryTasks(key, id);
      expect(entries.length).toBeGreaterThan(0);
      for (const e of entries)
        expect((yield* h.record(e.id))!["state"]).toMatchObject({
          wait: { _tag: "paused", by: "add" },
        });
      // Its video alone, made again: an item's Retry its add's pause holds.
      const fetchesOf = (task: string) => h.fetches.filter((f) => f.step.task === task).length;
      const before = fetchesOf(id);
      yield* h.write(id, { choices: { itemOrList: "item" }, retry: true });
      expect((yield* h.record(id))!["state"]).toMatchObject({
        wait: { _tag: "paused", by: "add" },
      });
      expect(fetchesOf(id)).toBe(before);
      // Item or list cleared with a Retry while its list is still being
      // listed, which Automatic takes as the video: its look-up may run
      // through the pause, but its download waits behind it.
      const again = yield* h.add("http://fixture.test/item/y?list=M");
      yield* (yield* h.probeOf(again.id)).end(itemProbed("y"));
      yield* h.until(again.id, (x) => notice(x, "took_item") !== undefined);
      yield* h.write(again.id, { want: "cancelled" });
      const cancelled = yield* h.until(again.id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.tasks().writeAdd(again.key, { want: "paused" }, undefined, h.session, false);
      const [takeAgain] = notice(cancelled, "took_item")!["actions"] as ReadonlyArray<Rec>;
      yield* h.write(again.id, takeAgain!["call"]["batch"][0]["patch"]);
      yield* h.probeOf(again.id, undefined, 2);
      const beforeAgain = fetchesOf(again.id);
      yield* h.write(again.id, { choices: { itemOrList: null }, retry: true });
      yield* (yield* h.probeOf(again.id, undefined, 3)).end(itemProbed("y"));
      yield* h.until(
        again.id,
        (x) => x["state"]["wait"]?.["_tag"] === "paused" && x["state"]["wait"]?.["by"] === "add",
      );
      expect(fetchesOf(again.id)).toBe(beforeAgain);
      // A link to a video only, sent item or list's list all the same.
      const video = yield* h.add(linkOf("solo"));
      yield* (yield* h.probeOf(video.id)).end(itemProbed("solo"));
      yield* h.write(video.id, { want: "cancelled" });
      yield* h.until(video.id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.tasks().writeAdd(video.key, { want: "paused" }, undefined, h.session, false);
      yield* h.write(video.id, { choices: { itemOrList: "list" }, retry: true });
      expect((yield* h.record(video.id))!["state"]).toMatchObject({
        wait: { _tag: "paused", by: "add" },
      });
    }),
);

it.effect(
  "removing a list's task removes only it: its entries keep their origin and its layer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Two inputs, so the list's task has a layer of its own.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("other") },
          ],
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error("not created");
      const id = r.tasks[0]!.id;
      yield* h.write(id, { choices: { "quality.height": 480 } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 1)]);
      yield* c.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [entry] = (yield* h.entryTasks(r.key, id)).filter((t) => t.link === linkOf("v1"));
      const before = yield* h.record(entry!.id);
      expect(before["resolved"]["quality.height"]).toMatchObject({ value: 480, layer: "list" });
      yield* h.write(id, { remove: true });
      expect(yield* h.tasks().taskRecord(id, false)).toBeUndefined();
      const after = yield* h.record(entry!.id);
      expect(after["resolved"]["quality.height"]).toMatchObject({ value: 480, layer: "list" });
      expect(after["origin"]).toEqual(before["origin"]);
    }),
);

it.effect(
  "an entry whose listing row's offer says files were left out, or that nobody could count them, says so on its task",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      const v = itemProbed("v");
      if (v._tag !== "done") throw new Error("not an offer");
      const row = {
        ...items(1, 1, () => "v")[0]!,
        probed: {
          ...v.value,
          offer: {
            ...v.value.offer,
            skipped: ["a.mp3", "b.psd"],
            soundLeftOut: true as const,
            uncounted: true as const,
          },
        },
      };
      yield* walk(c, "PL", header("PL"), [[row]]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [entry] = yield* h.entryTasks(key, id);
      expect(notice(yield* h.record(entry!.id), "files_skipped")).toMatchObject({
        params: { count: 2, names: "a.mp3, b.psd" },
      });
      expect(notice(yield* h.record(entry!.id), "sound_left_out")).toBeDefined();
      expect(notice(yield* h.record(entry!.id), "files_uncounted")).toBeDefined();
    }),
);

it.effect(
  "an entry whose listing gave its whole offer, carried over a Retry before the answer, gives its task that offer: it asks the site nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(1);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const offered = items(1, 2).map((row) => {
        const v = itemProbed(row.leadsTo.id, { title: `${row.leadsTo.id}, as listed` });
        if (v._tag !== "done") throw new Error("not an offer");
        return { ...row, probed: v.value };
      });
      const pl = header("PL");
      // Its listing hasn't ended, so a Retry lists on from where it was.
      yield* walk(yield* h.probeOf(id), "PL", pl, [offered]);
      yield* openQuestion(h, id);
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      yield* (yield* h.probeOf(id, undefined, 2)).end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, id), { keep: [{ from: 1, to: 1 }] }));
      const [v1] = yield* h.entryTasks(key, id);
      const r = (yield* h.record(v1!.id))!;
      // Named by that offer's title.
      expect([r["item"], r["name"]]).toEqual([{ site: SITE, id: "v1" }, "v1, as listed"]);
      expect((yield* h.started).some((x) => x.step.task === v1!.id)).toBe(false);
    }),
);

it.effect(
  "a kept entry whose task was removed offers Add it again, which takes the list's type",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [tab] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const p = yield* h.probeOf(id, tab!.id);
      yield* walk(p, "CH-videos", header("CH-videos", { kind: "tab" }), [items(1, 1)]);
      yield* p.end(listed("CH-videos", header("CH-videos", { kind: "tab" })));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [entry] = yield* h.entryTasks(key, id);
      const [video] = yield* h.library.entriesOf({ site: SITE, id: "CH-videos" });
      yield* h.write(entry!.id, { remove: true });
      const shown = (yield* h.tasks().entryOf(key, video!.id))!;
      expect(shown.decision).toMatchObject({
        _tag: "kept",
        task: { _tag: "removed", withResult: false },
      });
      expect(shown.notices.map((n) => n.code)).toEqual(["entry_removed"]);
      const again = shown.actions[0]!.call as { inputs: ReadonlyArray<Obj>; facts: Obj };
      expect(again.facts).toEqual({ entry: video!.id });
      const added = yield* h.tasks().add(again as never, h.session);
      if (added._tag !== "created") throw new Error("not created");
      const t = (yield* h.sql<{ input: string; library_type: string | null }>`
      SELECT input, library_type FROM tasks_tasks WHERE id = ${added.tasks[0]!.id}`)[0]!;
      // A channel's entries are Channels, as its list task picked.
      expect([JSON.parse(t.input).url, t.library_type]).toEqual([linkOf("v1"), "channels"]);
    }),
);

it.effect(
  "an edit of a site filter on a list reaches an entry whose first probe finds a list, which lists again under it before its first rows, though the edit's report never names the entry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 1, () => "sub")]);
      yield* c.end(listed("PL", header("PL")));
      const sub = (yield* h.entryTasks(key, id)).find((t) => t.link === linkOf("sub"))!;
      const s = yield* h.probeOf(sub.id);
      yield* s.walk!.list({ site: SITE, id: "SUB" }, header("SUB"));
      const w = yield* h.write(id, { choices: { "filter.position": { max: 10 } } });
      expect(w.skipped.flatMap((x) => x.ids ?? [])).not.toContain(sub.id);
      expect(yield* s.walk!.entries(items(1, 2), "c1", [], 0)).toBe("enough");
      yield* s.end(listed("SUB", header("SUB")));
      const again = yield* h.probeOf(sub.id);
      expect(again.walk!.filters).toEqual([{ field: "position", op: "at_most", value: 10 }]);
    }),
);

it.effect(
  "an entry's task reports an older version of the type defaults its list task's layer picks",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const pl = r.tasks[0]!.id;
      yield* h.write(pl, { choices: { libraryType: "music" } });
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [items(1, 1)]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      const [entry] = (yield* h.entryTasks(r.key, pl)).filter((t) => t.link === linkOf("v1"));
      const edited = yield* h.settings.write(
        [
          {
            ref: { _tag: "defaults", libraryType: "music" },
            patch: { choices: { "names.item": "{title}" } },
          },
        ],
        { dryRun: false, who: h.session, at: 2_000_000 },
      );
      if (edited._tag !== "done") throw new Error(JSON.stringify(edited));
      const rec = yield* h.record(entry!.id);
      expect(rec["resolved"]["libraryType"]).toMatchObject({ value: "music" });
      expect(rec["versions"]["older"]).toEqual([
        { layer: "type_defaults", libraryType: "music", choices: ["names.item"] },
      ]);
    }),
);

it.effect("a set by entry number takes the tasks whose own entry's number lies in the range", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [items(1, 4)]);
    const byLink = new Map((yield* h.entryTasks(key, id)).map((t) => [t.id, t.link]));
    const found = yield* h.tasks().select({ number: { by: "place", from: "2", to: "3" } });
    expect(linksOf(found.rows.map((r) => ({ link: byLink.get(r.t.id)! }))).sort()).toEqual([
      "v2",
      "v3",
    ]);
  }),
);

it.effect("a binding kind that leaves none of a list's own parts gives its task wrong_kind", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("post"), { choices: { kind: "audio" } });
    const post = header("post", { kind: "gallery" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "post", post, [[]]);
    const own = itemProbed("post") as { readonly value: Probed };
    yield* c.end({
      _tag: "done",
      value: { ...own.value, offer: { ...own.value.offer, list: post } },
    });
    const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(notice(r, "wrong_kind")?.["params"]).toMatchObject({ kind: "audio" });
    // No task for the parts it can't make.
    expect(yield* h.entryTasks(key, id)).toEqual([]);
    // Its picture asked as video lacks the sound alone, which the notice names.
    const video = yield* h.add(linkOf("post"), { choices: { kind: "video" } });
    const v = yield* h.probeOf(video.id);
    yield* walk(v, "post", post, [[]]);
    yield* v.end({
      _tag: "done",
      value: { ...own.value, offer: { ...own.value.offer, list: post } },
    });
    const vr = yield* h.until(video.id, (x) => x["state"]["_tag"] === "done");
    expect(notice(vr, "wrong_kind")?.["params"]).toMatchObject({ kind: "audio", has: ["picture"] });
  }),
);

// An entry reads its list's profile, so its Add it again carries that
// profile, not the add's, where its list task has one of its own.
it.effect(
  "a turned-away entry's Add it again carries the profile its list task reads, and the paste's choices an answer left as they stood",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 480 });
      // Two inputs, so the list's task has a layer of its own.
      const added = yield* h.tasks().add(
        {
          inputs: [linkOf("PL"), linkOf("other")].map((url) => ({ _tag: "link", url })),
          choices: { "filter.title": { excludes: ["trailer"] }, "quality.height": 720 },
        },
        h.session,
      );
      if (added._tag !== "created") return expect.fail(added._tag);
      const { key } = added;
      const id = added.tasks[0]!.id;
      yield* h.write(id, { profile: "small", choices: { "quality.height": "accepted" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [[{ ...items(1, 1)[0]!, title: "a trailer" }]]);
      const [e] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const shown = (yield* h.tasks().entryOf(key, e!.id))!;
      expect(shown.actions.map((a) => [a.code, a.call])).toMatchObject([
        ["add_item_again", { profile: "small", choices: { "quality.height": 720 } }],
      ]);
      // Once its list's task is removed there is nothing to read it from: the
      // decision kept it.
      yield* h.write(id, { remove: true });
      const gone = (yield* h.tasks().entryOf(key, e!.id))!;
      expect(gone.actions.map((a) => [a.code, (a.call as Obj)["profile"]])).toEqual([
        ["add_item_again", "small"],
      ]);
    }),
);

// ---- Entries, items and completeness as `get` and `find` serve them
// (entries.ts).  Expected values from ARCHITECTURE.md's Library types
// ("completeness"), Library ("`gone`") and Contract and handshake (`get`
// of an entry).

// An item with a picture and a sound, which its entry's task makes as one
// video, as the probe of it reports it.
// A single image's item, as a fake downloader would probe it: hand-written,
// shaped as gallery-dl's offer for one picture.
const imageProbed = (id: string, title: string, date?: string): SiteEnded<Probed> => ({
  _tag: "done",
  value: {
    item: { site: SITE, id },
    offer: {
      link: linkOf(id),
      catalog: date === undefined ? { title } : { title, date },
      parts: [{ id: "image:1", kind: "image" }],
      formats: [{ id: "i1", carries: ["image:1"], container: "jpg" }],
      outputs: ["media"],
    },
    fetchData: {
      downloader: "fake",
      version: "1",
      route: "direct",
      identity: "anonymous",
      who: "[]",
      link: linkOf(id),
      data: null,
    },
  },
});
const avProbed = (id: string): SiteEnded<Probed> => ({
  _tag: "done",
  value: {
    item: { site: SITE, id },
    offer: {
      link: linkOf(id),
      catalog: { title: id },
      parts: [
        { id: "picture", kind: "picture" },
        { id: "sound", kind: "sound" },
      ],
      formats: [
        {
          id: "f",
          carries: ["picture", "sound"],
          height: 720,
          videoCodec: "h264",
          audioCodec: "aac",
        },
      ],
      outputs: ["media"],
    } as Offer,
    fetchData: {
      downloader: "fake",
      version: "1",
      route: "direct",
      identity: "anonymous",
      who: "[]",
      link: linkOf(id),
      data: null,
    },
  },
});
// A `where` as the front hands it on, decoded by the contract's codec.
const entryWhere = (w: Obj) => {
  const d = decodeStrict(EntryWhere, w);
  if (Result.isFailure(d)) throw new Error(JSON.stringify(d.failure));
  return d.success;
};
const itemWhere = (w: Obj) => {
  const d = decodeStrict(ItemWhere, w);
  if (Result.isFailure(d)) throw new Error(JSON.stringify(d.failure));
  return d.success;
};
// A record as the contract's strict codec takes it.
const strict = (r: unknown) => {
  const d = decodeStrict(AnyRecord, r);
  if (Result.isFailure(d)) throw new Error(JSON.stringify(d.failure));
  return r as Rec;
};
// A result of `kind` (a video by default) of item `v` an earlier task
// delivered before the test's add; `lost`: its file is gone from its
// folder since.
const deliveredBefore = (
  h: Effect.Success<typeof setup>,
  v: string,
  lost = false,
  kind: "video" | "audio" | "documents" | "files" = "video",
) =>
  Effect.gen(function* () {
    const folder = yield* Effect.acquireRelease(
      Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-had-"))),
      (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
    );
    const from = path.join(
      folder,
      kind === "video" ? `${v}.mp4` : kind === "audio" ? `${v}.m4a` : `${v}.txt`,
    );
    fs.writeFileSync(from, v);
    const parts =
      kind === "video"
        ? ["picture", "sound"]
        : kind === "audio"
          ? ["sound"]
          : [kind === "files" ? "file:1" : "document"];
    yield* h.library.begin(
      {
        task: `earlier-${v}`,
        epoch: 1,
        item: { site: SITE, id: v, link: linkOf(v) },
        catalog: { title: v },
        kind,
        parts,
        libraryType: "general",
        folder,
        need: 0,
      },
      1,
    );
    // `within` is only the file's journal key here, not Host's.
    const d = yield* h.library.deliver(
      `earlier-${v}`,
      [{ output: "media", parts, at: from, within: path.relative(path.parse(from).root, from) }],
      { engine: "fake", identity: "anonymous", formats: [] },
      2,
      titleOnly(v),
    );
    if (lost && d._tag === "delivered") for (const f of d.files) fs.rmSync(f.path, { force: true });
  });
type Fate = "had" | "lost" | "fetching" | "gone" | "goneRemoved" | "removed" | "away";
// A playlist `PL` of these items, added and walked, each entry's task
// ending as its fate says: `had` ends as a duplicate of a video an earlier
// task delivered before the add; `lost` was delivered so too, but its file
// is gone from its folder since, and its task's probe ends with no wait;
// `fetching` passes `begin` and stays in its fetch; `gone` is gone at its
// site, and `goneRemoved` also has its failed task removed; `removed` has
// its task removed before it made anything; `away` is turned away by the
// add's filters, so it has none.  Each row is listed with its item's id
// as its title and `#<id>` as the site's number.
const playlistOf = (
  h: Effect.Success<typeof setup>,
  fates: ReadonlyArray<readonly [string, Fate]>,
  choices: Obj = {},
) =>
  Effect.gen(function* () {
    for (const [v, fate] of fates)
      if (fate === "had" || fate === "lost") yield* deliveredBefore(h, v, fate === "lost");
    const { id, key } = yield* h.add(linkOf("PL"), { choices });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [
      fates.map(([v], n) => ({
        ...items(n + 1, n + 1, () => v)[0]!,
        siteNumber: `#${v}`,
        title: v,
      })),
    ]);
    yield* c.end(listed("PL", header("PL")));
    const ts = yield* h.entryTasks(key, id);
    for (const [v, fate] of fates) {
      if (fate === "away") continue;
      const t = ts.find((x) => x.link === linkOf(v))!.id;
      if (fate === "removed") yield* h.write(t, { remove: true });
      else if (fate === "gone" || fate === "goneRemoved") {
        yield* (yield* h.probeOf(t)).end({ _tag: "gone" });
        yield* h.until(t, (x) => x["state"]["_tag"] === "failed");
        if (fate === "goneRemoved") yield* h.write(t, { remove: true });
      } else {
        yield* (yield* h.probeOf(t)).end(avProbed(v));
        if (fate === "had") yield* h.until(t, (x) => x["state"]["_tag"] === "done");
        // The probe's end only offers the task to the queue, which starts
        // its fetch on its own turn.
        if (fate === "fetching") yield* h.until(t, (x) => x["state"]["_tag"] === "active");
      }
    }
    const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    return {
      id,
      key,
      tasks: ts,
      entryOf: (v: string) => es.find((e) => e.leadsTo.id === v)!.id,
      named: (ids: ReadonlyArray<string>) => ids.map((e) => es.find((x) => x.id === e)!.leadsTo.id),
    };
  });
const four = [
  ["v1", "had"],
  ["v2", "fetching"],
  ["v3", "gone"],
  ["v4", "removed"],
] as const;

// A list's own files wait at their first step as an item's extras do: a
// folder offline isn't waited out, so they end as notices whose action
// makes them again (ARCHITECTURE.md, Failures, "A task's main output is
// required; extras are optional").
it.effect(
  "a show whose folder is offline at its own files' first step ends with them as notices that make them again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "shows");
      h.offline.add(folder);
      const { id } = yield* h.add(linkOf("SH"), { choices: { libraryType: "shows", folder } });
      const c = yield* h.probeOf(id);
      const sh = header("SH", { kind: "show", title: "The Show" });
      yield* walk(c, "SH", sh, [items(1, 1)]);
      const offer = listed("SH", sh);
      if (offer._tag !== "done") throw new Error("listed");
      const withPoster: SiteEnded<Probed> = {
        ...offer,
        value: { ...offer.value, offer: { ...offer.value.offer, thumbnails: [{ id: "best" }] } },
      };
      yield* c.end(withPoster);
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const reason = { code: "folder_offline", params: { path: folder } };
      // In whichever order their steps met the folder.
      expect(
        (r["notices"] as ReadonlyArray<Rec>)
          .filter((n) => n["code"] === "extra_not_made")
          .map((n) => [n["params"], n["actions"].map((a: Rec) => a["code"])])
          .toSorted((a, b) => String(a[0]["part"]).localeCompare(String(b[0]["part"]))),
      ).toEqual([
        [{ output: "list_files", part: "image", reason }, ["make_extra"]],
        [{ output: "list_files", part: "nfo", reason }, ["make_extra"]],
      ]);
      expect(h.fetches.length + h.made.length).toBe(0);
    }),
);

// ARCHITECTURE.md, Failures, "An error's class stays inside": a fetch whose
// data went stale probes again, as an item's extra does; the list's poster
// is never lost to it.
it.effect(
  "a show's poster whose fetch asks to probe again is fetched from the fresh offer and delivered",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "shows");
      const { id } = yield* h.add(linkOf("SH"), { choices: { libraryType: "shows", folder } });
      const c = yield* h.probeOf(id);
      const sh = header("SH", { kind: "show", title: "The Show" });
      yield* walk(c, "SH", sh, [items(1, 1)]);
      const offer = listed("SH", sh);
      if (offer._tag !== "done") throw new Error("listed");
      const withThumb = (thumb: string): SiteEnded<Probed> => ({
        ...offer,
        value: { ...offer.value, offer: { ...offer.value.offer, thumbnails: [{ id: thumb }] } },
      });
      yield* c.end(withThumb("stale"));
      yield* h.until(id, () => h.fetches.length > 0 && h.made.length > 0);
      const nfo = h.made.find((m) => m.input.output === "list_nfo")!;
      const work = h.fetches[0]!.work;
      fs.writeFileSync(path.join(work, "tvshow.nfo"), "<tvshow/>");
      yield* nfo.end({
        _tag: "done",
        value: { files: [{ path: path.join(work, "tvshow.nfo") }], notices: [] },
      });
      yield* h.fetches[0]!.end({ _tag: "reprobe" });
      // The list is probed again, its walk left as it was.
      const again = yield* Effect.raceFirst(
        h.probeOf(id),
        Effect.as(
          h.until(id, (x) => x["state"]["_tag"] === "done"),
          undefined,
        ),
      );
      expect(again, "the list wasn't probed again").toBeDefined();
      expect(again!.walk).toBeUndefined();
      yield* again!.end(withThumb("fresh"));
      yield* h.until(id, () => h.fetches.length > 1);
      const fetch = h.fetches[1]!;
      expect(fetch.picks).toEqual([{ thumbnail: "fresh" }]);
      const fetched = path.join(fetch.work, "thumbnail.jpg");
      fs.writeFileSync(fetched, "jpeg");
      yield* fetch.end({ _tag: "done", value: [{ format: "fresh", parts: [], path: fetched }] });
      yield* h.until(id, () => h.made.some((m) => m.input.output === "thumbnail"));
      const jpeg = h.made.find((m) => m.input.output === "thumbnail")!;
      const made = path.join(fetch.work, "poster-made.jpg");
      fs.writeFileSync(made, "jpeg");
      yield* jpeg.end({ _tag: "done", value: { files: [{ path: made }], notices: [] } });
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "extra_not_made")).toBeUndefined();
      expect(fs.readdirSync(path.join(folder, "The Show")).sort()).toEqual([
        "poster.jpg",
        "tvshow.nfo",
      ]);
    }),
);

// A delivery whose name needs an open
// same-day count waits until Library counts that day, then names with it.
// `on`: the library type and the kind of newest-first list, a course or a
// channel's tab, whose own names have no place, or a creator's uploads
// listed as a playlist, which no level of Channels files under.
type DayOn =
  | readonly ["courses", "playlist"]
  | readonly ["channels", "tab"]
  | readonly ["channels", "playlist"];
const dayHeld = ([libraryType, kind]: DayOn = ["courses", "playlist"]) =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, libraryType);
    const { id, key } = yield* h.add(linkOf("CL"), {
      choices: {
        libraryType,
        folder,
        "names.item": "{place} {title}",
        "extras.playlist": false,
      },
    });
    const c = yield* h.probeOf(id);
    const cl = header("CL", { kind, newestFirst: true, title: "Course" });
    // Two of one day, newest first: the later listed is the day's first.
    const rows = items(1, 2).map((r) => ({ ...r, date: "2026-01-02", title: `T${r.position}` }));
    yield* walk(c, "CL", cl, [rows]);
    const [e1] = yield* h.entryTasks(key, id);
    const p = yield* h.probeOf(e1!.id);
    yield* p.end(imageProbed("v1", "T1"));
    yield* h.until(e1!.id, () => h.fetches.some((f) => f.step.task === e1!.id));
    const fetch = h.fetches.find((f) => f.step.task === e1!.id)!;
    const file = path.join(fetch.work, "i1.jpg");
    fs.writeFileSync(file, "image");
    yield* fetch.end({ _tag: "done", value: [{ format: "i1", parts: ["image:1"], path: file }] });
    const held = yield* h.until(
      e1!.id,
      (x) => x["state"]["wait"]?.["_tag"] === "held" || x["state"]["_tag"] === "done",
    );
    // It names the list's task, whose walk lists the day.
    expect(held["state"]["wait"]).toMatchObject({
      hold: { code: "day_open", params: { day: "2026-01-02", task: id }, movedBy: "arroxy" },
    });
    return { h, id, c, cl, e1: e1!, folder };
  });
const dayOpen = (how: "ends" | "is removed", on?: DayOn) =>
  Effect.gen(function* () {
    const { h, id, c, cl, e1, folder } = yield* dayHeld(on);
    // The walk ends, or its task goes: Library counts the day, and the
    // delivery names with it.
    if (how === "ends") yield* c.end(listed("CL", cl));
    else yield* h.write(id, { remove: true });
    yield* h.until(e1.id, (x) => x["state"]["_tag"] === "done");
    return fs.readdirSync(path.join(folder, "Course"));
  });
// Bug: a channel's tab under Channels, a type whose own names have no
// place, named its entries with no place where a template had one.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["courses", "playlist"],
  ["channels", "tab"],
] as const)(
  "an entry named by its date number, under %s on a newest-first %s, waits to deliver until its day is counted as its list's task goes, then takes its count",
  (on) =>
    Effect.map(dayOpen("is removed", on), (files) => expect(files).toEqual(["20260102.2 T1.jpg"])),
);

// Bug: a creator's uploads elsewhere than YouTube, such as a Twitch
// channel's videos, list as a newest-first playlist, which no level of
// Channels files under, and its entries' names read no place.  Its entry
// waits on the playlist's day all the same, naming the playlist's task.
it.effect(
  "an entry named by its date number on a newest-first playlist no level of its type files under waits for its day as its list's task goes, then takes its count where it would go alone",
  () =>
    Effect.gen(function* () {
      const { h, id, e1, folder } = yield* dayHeld(["channels", "playlist"]);
      yield* h.write(id, { remove: true });
      yield* h.until(e1.id, (x) => x["state"]["_tag"] === "done");
      expect(fs.readdirSync(folder, { recursive: true })).toEqual(["20260102.2 T1.jpg"]);
    }),
);

// Bug: a channel's Shorts tab, whose listing gives its rows no date, named
// its entries with no place: only a list's own entry probes dated an entry,
// never the entry's download.
// The listing is hand-written, modeled on yt-dlp's YouTube tab extractor,
// which makes a Shorts tab's rows from YouTube's shorts lockups: an id, a
// title and views, no upload date (the app test that reopened this bug saw
// a Shorts entry with no date number).
it.effect(
  "entries of a newest-first list whose listing gave no date take their date numbers from their own downloads' look-ups, after the walk ended, a day's second its next count and the first's kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "channels");
      const { id, key } = yield* h.add(linkOf("CL"), {
        choices: {
          libraryType: "channels",
          folder,
          "names.item": "{place} {title}",
          "extras.playlist": false,
          howMany: 2,
        },
      });
      const c = yield* h.probeOf(id);
      const cl = header("CL", { kind: "tab", tab: "shorts", newestFirst: true, title: "Course" });
      yield* walk(c, "CL", cl, [items(1, 2).map((r) => ({ ...r, title: `T${r.position}` }))]);
      yield* c.end(listed("CL", cl));
      const entries = yield* h.entryTasks(key, id);
      // Each downloads in turn, both of one day: the first takes the day's
      // first count when its look-up dates it, the second the next.
      const download = (n: number) =>
        Effect.gen(function* () {
          const t = entries[n - 1]!.id;
          yield* (yield* h.probeOf(t)).end(imageProbed(`v${n}`, `T${n}`, "2026-01-02"));
          yield* h.until(t, () => h.fetches.some((f) => f.step.task === t));
          const fetch = h.fetches.find((f) => f.step.task === t)!;
          const file = path.join(fetch.work, `i${n}.jpg`);
          fs.writeFileSync(file, "image");
          yield* fetch.end({
            _tag: "done",
            value: [{ format: "i1", parts: ["image:1"], path: file }],
          });
          yield* h.until(t, (x) => x["state"]["_tag"] === "done");
        });
      yield* download(1);
      yield* download(2);
      expect(fs.readdirSync(path.join(folder, "Course")).toSorted()).toEqual([
        "20260102 T1.jpg",
        "20260102.2 T2.jpg",
      ]);
    }),
);

// The changes the hub logged after `at`, each as `type:key`.
const changesSince = (h: Effect.Success<typeof setup>, at: number) =>
  Effect.map(
    Effect.scoped(
      Effect.flatMap(h.hub.since(at), (s) =>
        Stream.runCollect(Stream.take(s!, h.hub.current() - at)),
      ),
    ),
    (es) => [...es].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
  );

// A task removed while Library still moves its main output counts as having
// made it, so its entry isn't missing, and keeps it once the move lands; a
// move that fails instead made nothing.  Its entry's watchers hear each.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["lands", true],
  ["fails", false],
] as const)(
  "a task removed while its media is delivered counts as made, then as the delivery %s, its entry's watchers hearing what its task made, its removal and how the delivery ended",
  ([, lands]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 1)]);
      const [e1] = yield* h.entryTasks(key, id);
      const t = e1!.id;
      const entry = (yield* h.library.entriesOf({ site: SITE, id: "PL" }))[0]!.id;
      const probing = h.hub.current();
      yield* (yield* h.probeOf(t)).end(imageProbed("v1", "T1"));
      yield* h.until(t, () => h.fetches.some((f) => f.step.task === t));
      // What it passed `begin` for is its decision's.
      expect(yield* changesSince(h, probing)).toContain(`entry:${entry}`);
      const fetch = h.fetches.find((f) => f.step.task === t)!;
      const real = fileOps.link;
      const moving = Promise.withResolvers<void>();
      const go = Promise.withResolvers<void>();
      fileOps.link = async (from, dest) => {
        moving.resolve();
        await go.promise;
        if (!lands) throw Object.assign(new Error("refused"), { code: "EACCES" });
        return real(from, dest);
      };
      const removed = Effect.map(
        h.tasks().entries.entryRecord(entry, [key]),
        (r) => (strict(r)["decisions"][0]["decision"] as Rec)["task"],
      );
      yield* Effect.gen(function* () {
        const file = path.join(fetch.work, "i1.jpg");
        fs.writeFileSync(file, "image");
        yield* fetch.end({
          _tag: "done",
          value: [{ format: "i1", parts: ["image:1"], path: file }],
        });
        yield* Effect.promise(() => moving.promise);
        const removing = h.hub.current();
        yield* h.write(t, { remove: true });
        expect(yield* removed).toEqual({ _tag: "removed", withResult: true });
        expect(yield* changesSince(h, removing)).toContain(`entry:${entry}`);
        const from = h.hub.current();
        go.resolve();
        expect(yield* Queue.take(h.landed)).toBe(t);
        expect(yield* removed).toEqual({ _tag: "removed", withResult: lands });
        // The add's and the entry's watchers hear when its entry's count changes.
        const heard = yield* Stream.runCollect(
          Stream.take((yield* h.hub.since(from))!, h.hub.current() - from),
        ).pipe(Effect.scoped);
        if (!lands)
          expect(
            [...heard].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
          ).toEqual(expect.arrayContaining([`add:${key}`, `entry:${entry}`]));
      }).pipe(Effect.ensuring(Effect.sync(() => void (fileOps.link = real))));
    }),
);

it.effect(
  "entries are found by what their add's decisions say, scoped to that add, and by a few letters of their titles alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = yield* playlistOf(h, [...four, ["trailer", "away"]], {
        "filter.title": { excludes: ["trailer"] },
      });
      const found = (w: Obj) => Effect.map(h.tasks().entries.select(entryWhere(w)), pl.named);
      const add = [pl.key];
      expect(yield* found({ add, duplicate: true })).toEqual(["v1"]);
      // Three letters are a title's: none of the entry's own random id.
      expect(yield* found({ add, text: "rai" })).toEqual(["trailer"]);
      expect(yield* found({ add, text: pl.entryOf("v1").slice(2, 5) })).toEqual([]);
      expect(yield* found({ add, text: pl.entryOf("v1") })).toEqual(["v1"]);
      expect(yield* found({ add, gone: true })).toEqual(["v3"]);
      expect(yield* found({ add, taskRemoved: true })).toEqual(["v4"]);
      expect(yield* found({ add, counts: false })).toEqual(["v2", "v4"]);
      expect(yield* found({ add, result: ["present"] })).toEqual(["v1"]);
      expect(yield* found({ add, reason: ["filter"] })).toEqual(["trailer"]);
      expect(yield* found({ add, reason: ["wrong_kind"] })).toEqual([]);
      // By the kind kept under, the add's Automatic one, never the kind made.
      expect(yield* found({ add, kind: ["as_served"] })).toEqual(["v1", "v2", "v3", "v4"]);
      expect(yield* found({ add, kind: ["video"] })).toEqual([]);
      expect(yield* found({ add, number: { by: "site", from: "#v2", to: "#v3" } })).toEqual([
        "v2",
        "v3",
      ]);
      // A second add of the list decides nothing yet: its scope sees every
      // entry undecided, and its record shows none of the first add's decisions.
      const other = yield* h.add(linkOf("PL"));
      const oc = yield* h.probeOf(other.id);
      yield* oc.walk!.list({ site: SITE, id: "PL" }, header("PL"));
      expect(
        yield* found({ list: [{ site: SITE, id: "PL" }], add: [other.key], decision: ["kept"] }),
      ).toEqual([]);
      const both = strict(yield* h.tasks().entries.entryRecord(pl.entryOf("v1")));
      expect(both["decisions"].map((d: Rec) => d["add"])).toEqual([pl.key]);
    }),
);

it.effect(
  "the items a list holds are its entries' items, each once, which results are found by",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* playlistOf(h, four);
      const list = { site: SITE, id: "PL" };
      const held = yield* h.tasks().entries.heldBy([list, list]);
      expect(held.map((k) => k.id).toSorted()).toEqual(["v1", "v2", "v3", "v4"]);
      expect(held.every((k) => k.site === SITE)).toBe(true);
      // Library finds the results of those items (`where.list`).
      const results = yield* h.library.pageResults({ list: [list as never] }, undefined, 10);
      expect(results === "not_a_page" ? 0 : results.total).toBe(1);
    }),
);

it.effect(
  "a list's item record counts its entries and its completeness per kind its add kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* playlistOf(h, four);
      const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
      expect(pl["list"]["entries"]["count"]).toBe(4);
      // One Automatic add: one kind, as served, whatever each task made.
      expect(
        (pl["list"]["completeness"] as ReadonlyArray<Rec>).map((k) => [
          k["kind"],
          k["completeness"]["kept"]["count"],
          k["completeness"]["have"]["count"],
        ]),
      ).toEqual([["as_served", 4, 1]]);
      const v1 = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "v1" }));
      expect(v1["results"].map((r: Rec) => [r["kind"], r["state"]])).toEqual([
        ["video", "present"],
      ]);
      expect(yield* h.library.items.keys(itemWhere({ isList: true }))).toEqual([
        { site: SITE, id: "PL" },
      ]);
    }),
);

it.effect("an entry no walk of the add decided yet is undecided, as its walk's rows show", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: 2 } });
    const c = yield* h.probeOf(id);
    // Two kept; the rows past the budget stay listed, unscreened.
    expect(yield* walk(c, "PL", header("PL"), [items(1, 4)])).toEqual(["enough"]);
    yield* c.end(listed("PL", header("PL")));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const named = (ids: ReadonlyArray<string>) =>
      ids.map((e) => es.find((x) => x.id === e)!.leadsTo.id);
    const t = yield* h.record(id);
    const list = [{ site: SITE, id: "PL" }];
    expect(
      named(yield* h.tasks().entries.select(entryWhere({ add: [key], decision: ["undecided"] }))),
    ).toEqual(["v3", "v4"]);
    expect(
      named(yield* h.tasks().entries.select(entryWhere({ add: [key], decision: ["kept"] }))),
    ).toEqual(["v1", "v2"]);
    expect(
      named(
        yield* h.tasks().entries.select(entryWhere({ walk: [{ task: id, epoch: t["epoch"] }] })),
      ),
    ).toEqual(["v3", "v4"]);
    // An add that never walked the list has none of its entries in scope.
    expect(
      named(
        yield* h
          .tasks()
          .entries.select(entryWhere({ list, add: ["other"], decision: ["undecided"] })),
      ),
    ).toEqual([]);
  }),
);

it.effect(
  "an entry named by the item it leads to is absent, saying several lead to it, when two entries do, each then nearest",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("A", 1, { listKind: "tab", tab: "videos" }),
          listRow("B", 2, { listKind: "tab", tab: "videos" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const [a, b] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      for (const [tab, entry] of [
        ["A", a!],
        ["B", b!],
      ] as const) {
        const p = yield* h.probeOf(id, entry.id);
        yield* walk(p, tab, header(tab), [
          [{ ...items(1, 1, () => "shared")[0]!, siteNumber: `${tab}1` }],
        ]);
        yield* p.end(listed(tab, header(tab)));
      }
      const inA = (yield* h.library.entriesOf({ site: SITE, id: "A" }))[0]!;
      const inB = (yield* h.library.entriesOf({ site: SITE, id: "B" }))[0]!;
      const shared = { item: { site: SITE, id: "shared" } };
      const resolve = h.tasks().entries.resolve;
      // The channel holds the item twice, once in each tab.
      expect(yield* resolve({ site: SITE, id: "CH" }, shared)).toEqual({
        _tag: "absent",
        message: "Several entries lead to that item",
        nearest: [inA, inB].map((e) => ({ _tag: "entry", list: e.list, at: { id: e.id } })),
      });
      expect(yield* resolve({ site: SITE, id: "A" }, shared)).toEqual({
        _tag: "found",
        id: inA.id,
      });
      // By the site's own number, and by id only in its own list.
      expect(yield* resolve({ site: SITE, id: "B" }, { number: "B1" })).toEqual({
        _tag: "found",
        id: inB.id,
      });
      expect((yield* resolve({ site: SITE, id: "B" }, { id: inA.id }))._tag).toBe("absent");
    }),
);

it.effect(
  "an edit of an add's entry filter offers each list its inputs name again, never a list inside one, keeping a duplicates choice that skips what was ever had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          choices: { duplicates: "skip_ever_had" },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl, pm] = r.tasks.map((t) => t.id);
      const m = yield* h.probeOf(pm!);
      yield* walk(m, "PM", header("PM"), [[]]);
      yield* m.end(listed("PM", header("PM")));
      yield* h.until(pm!, (x) => x["state"]["_tag"] === "done");
      // PL holds `sub`, whose task finds a list and walks it.
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [items(1, 1, () => "sub")]);
      yield* c.end(listed("PL", header("PL")));
      const sub = (yield* h.entryTasks(r.key, pl!)).find((t) => t.link === linkOf("sub"));
      const p = yield* h.probeOf(sub!.id);
      yield* walk(p, "sub", header("sub"), [items(1, 1, () => "s1")]);
      yield* p.end(listed("sub", header("sub")));
      yield* h.until(sub!.id, (x) => x["state"]["_tag"] === "done");
      const w = yield* h
        .tasks()
        .writeAdd(r.key, { choices: { "filter.views": { min: 10 } } }, undefined, h.session, false);
      const calls = (w.notices ?? [])
        .filter((n) => n["code"] === "filter_edited")
        .map((n) => (n["actions"] as ReadonlyArray<Rec>)[0]!["call"]);
      expect(calls.map((c) => c["inputs"][0]["url"])).toEqual([linkOf("PL"), linkOf("PM")]);
      expect(calls[0]!["choices"]).toEqual({
        libraryType: "general",
        duplicates: "skip_ever_had",
        "filter.views": { min: 10 },
      });
      const other = yield* h
        .tasks()
        .writeAdd(r.key, { choices: { "filter.language": ["uk"] } }, undefined, h.session, false);
      expect((other.notices ?? []).filter((n) => n["code"] === "filter_edited").length).toBe(2);
    }),
);

const dated = (id: string, position: number, date: string): WalkRow => ({
  ...items(position, position, () => id)[0]!,
  date,
});

// Expected values from `stopsWalk`'s contract: five item entries in a row
// dated before the bound stop a newest-first list's walk, an entry its
// offer leaves undated breaks the run, and an undated one waiting on its
// look-up counts once that ends.
it.effect(
  "a newest-first list's walk stops at its date bound by the dates its entries' look-ups and its listing's whole offers give, and an entry whose look-up gives no date breaks the run",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const old = { date: "2025-01-01" };
      // Landed once its list has judged each.
      const looked = (id: string) =>
        h.until(id, () => Effect.map(h.toJudge(id), (left) => left.length === 0));
      const after = { choices: { "filter.date": { after: "2026-06-01" } } };
      // Five entries the listing gives no date, older than the bound by their look-ups.
      const a = yield* h.add(linkOf("LA"), after);
      const la = header("LA", { newestFirst: true });
      const ca = yield* h.probeOf(a.id);
      expect(yield* walk(ca, "LA", la, [items(1, 5)])).toEqual(["more"]);
      const ea = yield* h.library.entriesOf({ site: SITE, id: "LA" });
      for (const [i, e] of ea.entries())
        yield* (yield* h.probeOf(a.id, e.id)).end(itemProbed(`v${i + 1}`, old));
      yield* looked(a.id);
      expect(yield* ca.walk!.entries(items(6, 6), "c2", [], 1)).toBe("enough");
      // The fifth's look-up gives no date: the run starts again after it.
      const b = yield* h.add(linkOf("LB"), after);
      const lb = header("LB", { newestFirst: true });
      const cb = yield* h.probeOf(b.id);
      expect(yield* walk(cb, "LB", lb, [items(1, 5)])).toEqual(["more"]);
      const eb = yield* h.library.entriesOf({ site: SITE, id: "LB" });
      for (const [i, e] of eb.entries())
        yield* (yield* h.probeOf(b.id, e.id)).end(itemProbed(`v${i + 1}`, i < 4 ? old : {}));
      yield* looked(b.id);
      expect(yield* cb.walk!.entries([dated("v6", 6, old.date)], "c2", [], 1)).toBe("more");
      // Five whose listing gives each whole offer, dated there alone.
      const c = yield* h.add(linkOf("LC"), after);
      const offered = items(1, 5).map((row) => {
        const v = itemProbed(row.leadsTo.id, old);
        if (v._tag !== "done") throw new Error("not an offer");
        return { ...row, probed: v.value };
      });
      expect(
        yield* walk(yield* h.probeOf(c.id), "LC", header("LC", { newestFirst: true }), [offered]),
      ).toEqual(["enough"]);
    }),
);

it.effect(
  "an entry probe and a list's own probe that land while it is paused decide nothing; on Resume their tasks go",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const two = yield* h.add(linkOf("PL2"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const pl2 = header("PL2");
      const c2 = yield* h.probeOf(two.id);
      yield* walk(c2, "PL2", pl2, [items(1, 1, () => "w1")]);
      // The list's own probe, which finds parts of its own, lands paused.
      yield* h.write(two.id, { want: "paused" });
      const own = itemProbed("PL2") as { readonly value: Probed };
      yield* c2.end({
        _tag: "done",
        value: { ...own.value, offer: { ...own.value.offer, list: pl2 } },
      });
      // Landed once its listing shows done.
      yield* h.until(two.id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).some(
          (st) => st["kind"] === "probe" && st["state"] === "done",
        ),
      );
      expect(linksOf(yield* h.entryTasks(two.key, two.id))).toEqual(["w1"]);
      yield* h.write(two.id, { want: "go" });
      // The look-up of w1, which its listing gave no date, lands paused too:
      // it is known to fit, and waits for Resume.
      const w1 = (yield* h.library.entriesOf({ site: SITE, id: "PL2" })).find(
        (e) => e.leadsTo.id === "w1",
      );
      const p = yield* h.probeOf(two.id, w1!.id);
      yield* h.write(two.id, { want: "paused" });
      yield* p.end(itemProbed("w1", { date: "2026-07-01" }));
      yield* h.until(two.id, () => Effect.map(h.toJudge(two.id), (left) => left.length === 0));
      expect((yield* h.entryTasks(two.key, two.id)).map((e) => e.want)).toEqual([
        "paused",
        "paused",
      ]);
      yield* h.write(two.id, { want: "go" });
      yield* h.until(two.id, () =>
        Effect.map(h.entryTasks(two.key, two.id), (all) => all.length === 2),
      );
      const kept = yield* h.entryTasks(two.key, two.id);
      expect(linksOf(kept).sort()).toEqual(["PL2", "w1"]);
      expect(kept.every((e) => e.want === "go" || e.want === null)).toBe(true);

      // A list with no entries, whose own parts are all it keeps, isn't
      // done while they wait for Resume.
      const three = yield* h.add(linkOf("PL3"));
      const pl3 = header("PL3");
      const c3 = yield* h.probeOf(three.id);
      yield* walk(c3, "PL3", pl3, [[]]);
      yield* h.write(three.id, { want: "paused" });
      const own3 = itemProbed("PL3") as { readonly value: Probed };
      yield* c3.end({
        _tag: "done",
        value: { ...own3.value, offer: { ...own3.value.offer, list: pl3 } },
      });
      const landed = yield* h.until(three.id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).some(
          (st) => st["kind"] === "probe" && st["state"] === "done",
        ),
      );
      expect(landed["state"]).not.toBe("done");
      yield* h.write(three.id, { want: "go" });
      const ownTasks = yield* h.entryTasks(three.key, three.id);
      expect(linksOf(ownTasks)).toEqual(["PL3"]);
      expect(ownTasks[0]!.want === "go" || ownTasks[0]!.want === null).toBe(true);
      yield* h.until(three.id, (x) => x["state"]["_tag"] === "done");
    }),
);

// A video that runs `seconds`, dated `date`, as its look-up finds it.
const runs = (id: string, seconds: number, date = "2026-07-01"): SiteEnded<Probed> => {
  const p = itemProbed(id, { date });
  if (p._tag !== "done") throw new Error("not done");
  return { ...p, value: { ...p.value, offer: { ...p.value.offer, duration: seconds * 1000 } } };
};
// A list whose rows don't say how long their videos run, listed to its end,
// under a filter that takes a minute and more: its files, by their entries.
const unsaidList = (h: Effect.Success<typeof setup>, count: number, choices: Obj = {}) =>
  Effect.gen(function* () {
    const { id, key } = yield* h.add(linkOf("PL"), {
      choices: { "filter.duration": { min: 60_000 }, ...choices },
    });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [items(1, count)], true);
    yield* c.end(listed("PL", header("PL")));
    const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const fileOf = (v: string) =>
      Effect.map(h.entryTasks(key, id), (all) => all.find((t) => t.link === linkOf(v))!.id);
    const look = (v: string, seconds: number, date?: string) =>
      Effect.gen(function* () {
        const e = es.find((x) => x.leadsTo.id === v)!;
        yield* (yield* h.probeOf(id, e.id)).end(runs(v, seconds, date));
      });
    const judged = (n: number) =>
      h.until(id, () => Effect.map(h.toJudge(id), (left) => left.length === n));
    return { id, key, fileOf, look, judged, files: Effect.map(h.entryTasks(key, id), linksOf) };
  });

it.effect(
  "a list says how many files it left out and for what, the commonest first, and finds them, and a wait on one says why it left",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const l = yield* unsaidList(h, 5, { "filter.date": { after: "2026-01-01" } });
      const v2 = yield* l.fileOf("v2");
      expect((yield* h.record(l.id))["leftOut"]).toBeUndefined();
      yield* l.look("v1", 90);
      yield* l.look("v2", 8);
      yield* l.look("v3", 90, "2025-05-01");
      yield* l.look("v4", 9);
      yield* h.until(l.id, () => Effect.map(l.files, (all) => all.length === 2));
      // It counts up while the last is still to look up.
      const left = (yield* h.record(l.id))["leftOut"] as Rec;
      expect([left["count"], left["message"]]).toEqual([3, "3 left out: 2 too short, 1 too old"]);
      const found = (of: Rec) =>
        Effect.gen(function* () {
          const ids = yield* h.tasks().entries.select(of["where"] as never);
          const es = yield* Effect.forEach(ids, (e) => h.library.entry(e));
          return es.map((e) => e!.leadsTo.id);
        });
      expect(yield* found(left["of"])).toEqual(["v2", "v3", "v4"]);
      expect(yield* found(left["reasons"][0]["of"])).toEqual(["v2", "v4"]);
      expect(yield* h.tasks().leftOutTask(v2)).toMatchObject({
        list: { id: l.id },
        reason: { code: "filter", params: { filter: "filter.duration", miss: "short" } },
      });
      expect(yield* l.files).toEqual(["v1", "v5"]);
    }),
);

it.effect(
  "files past a date limit leave the line once the look-ups of a newest-first list reach it, and count as too old",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("NF"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const nf = header("NF", { newestFirst: true });
      const c = yield* h.probeOf(id);
      yield* walk(c, "NF", nf, [items(1, 9)], true);
      yield* c.end(listed("NF", nf));
      const es = yield* h.library.entriesOf({ site: SITE, id: "NF" });
      // The first is new; five in a row are too old.
      for (const [i, e] of es.slice(0, 6).entries())
        yield* (yield* h.probeOf(id, e.id)).end(
          itemProbed(`v${i + 1}`, { date: i === 0 ? "2026-07-01" : "2025-01-01" }),
        );
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      yield* h.until(id, () => Effect.map(h.entryTasks(key, id), (all) => all.length === 1));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
      expect(r["leftOut"]["message"]).toBe("8 left out: 8 too old");
      expect(yield* h.tasks().entries.select(r["leftOut"]["of"]["where"])).toHaveLength(8);
    }),
);

it.effect(
  "a list's files that wait to be looked up, as while a VPN is down, are still judged by its filters once they are",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.down.set(linkOf("v1"), {
        code: "route_down",
        params: { route: "vpn" },
        since: 0,
        keys: ["route"],
        startNow: false,
        tryNow: false,
      });
      const l = yield* unsaidList(h, 2);
      const v1 = yield* l.fileOf("v1");
      yield* h.until(v1, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "route_down");
      yield* l.look("v2", 90);
      yield* l.judged(1);
      h.down.clear();
      yield* h.wake("route");
      yield* l.look("v1", 8);
      yield* h.until(l.id, () => Effect.map(l.files, (all) => all.length === 1));
      expect(yield* l.files).toEqual(["v2"]);
    }),
);

// Bug: a pasted playlist, its Download pressed before its entries were looked
// up, said Looking up for as long as its site stayed closed, and never why.
it.effect(
  "a list whose files all wait to be looked up says what holds the one that goes on first and until when, tells its watchers as that changes, ends a wait that would last as theirs does, and says nothing of it while one is looked up or downloads",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const at = yield* now;
      const MINUTE = 60_000_000;
      const closed = (site: string, minutes: number): Hold => ({
        code: "cooldown",
        params: { site },
        since: at,
        keys: [site],
        until: (at + minutes * MINUTE) as Micros,
        startNow: false,
        tryNow: true,
      });
      h.down.set(linkOf("v1"), closed("one.test", 50));
      h.down.set(linkOf("v2"), closed("two.test", 40));
      h.down.set(linkOf("v3"), closed("three.test", 60));
      yield* h.loadLimit(3);
      const { key, ids } = yield* pasted(h, [linkOf("PL")]);
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      // More of it is left than it takes, so its own listing may go on once one is left out.
      const head = header("PL", { total: 6 });
      yield* walk(c, "PL", head, [items(1, 5)]);
      yield* c.end(listed("PL", head));
      yield* openQuestion(h, id);
      expect((yield* sendAdd(h, yield* addActionOf(h, key, "accept"))).outcome).toBe("changed");
      const says = (r: Rec) => {
        const hold = r["state"]["wait"]?.["hold"];
        return [r["state"]["wait"]?.["_tag"], hold?.["params"]["site"], hold?.["until"]];
      };
      const until = (minutes: number) => rfc3339((at + minutes * MINUTE) as Micros);
      // The next record its watchers are told of that says `what`.
      const toldThat = (what: ReadonlyArray<unknown>, change: Effect.Effect<unknown, unknown>) =>
        Effect.gen(function* () {
          const changes = (yield* h.hub.since(h.hub.current()))!;
          yield* change;
          // A list looks at them a few times a second, so the clock goes on
          // until it is told.
          const told = yield* changes.pipe(
            Stream.filter((e) => "change" in e && e.change.type === "task" && e.change.key === id),
            Stream.mapEffect(() => h.record(id)),
            Stream.filter((r) => JSON.stringify(says(r)) === JSON.stringify(what)),
            Stream.runHead,
            Effect.forkScoped,
          );
          while (told.pollUnsafe() === undefined) {
            yield* TestClock.adjust("10 millis");
            yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
          }
          yield* Fiber.join(told);
        }).pipe(Effect.scoped);
      const first = yield* h.until(id, (r) => says(r)[1] === "two.test");
      expect(says(first)).toEqual(["held", "two.test", until(40)]);
      // Its files say it themselves, each counted once.
      expect([first["needsPerson"], first["trouble"]]).toEqual([false, undefined]);
      // Closed for half an hour more, it keeps a `wait` on the list no longer.
      expect((yield* h.tasks().waitAnswer([id], 20)).settled).toBe(true);
      // The site that opens first stays closed for longer than the other.
      h.down.set(linkOf("v2"), closed("two.test", 90));
      yield* toldThat(["held", "one.test", until(50)], h.wake("two.test"));
      // One is looked up, then one after it, the first gone: the list goes on.
      const all = yield* h.entryTasks(key, id);
      const [v2, v3] = ["v2", "v3"].map((v) => all.find((x) => x.link === linkOf(v))!.id);
      const nothing = [undefined, undefined, undefined];
      h.down.delete(linkOf("v2"));
      yield* toldThat(nothing, h.wake("two.test"));
      yield* toldThat(
        ["held", "one.test", until(50)],
        Effect.flatMap(h.probeOf(v2!), (p) => p.end({ _tag: "gone" })),
      );
      // Its list has judged it, and told all it tells of that, before the next one starts.
      yield* h.until(id, () =>
        Effect.map(
          h.sql`SELECT 1 FROM tasks_walked WHERE task = ${id} AND state = 'checking'`,
          (rows) => rows.length === 2,
        ),
      );
      yield* h.write(id, { want: "go" });
      h.down.delete(linkOf("v3"));
      yield* toldThat(nothing, h.wake("three.test"));
      // Then what that one's download waits for, sooner over than the first's
      // look-up, and nothing once it runs.
      const probe = yield* h.probeOf(v3!);
      const soon = (at + 30 * MINUTE) as Micros;
      Object.assign(h.spaced, { on: true, last: soon - 6_000_000 });
      yield* toldThat(["held", "fixture", rfc3339(soon)], probe.end(itemProbed("v3")));
      yield* TestClock.adjust("30 minutes");
      yield* h.wake("spacing");
      yield* h.until(v3!, (r) =>
        (r["steps"] as ReadonlyArray<Rec>).some(
          (x) => x["kind"] === "fetch" && x["state"] === "running",
        ),
      );
      // Its offer is over once its lock is free, and its step has left the line then.
      yield* h.write(v3!, { want: "go" });
      yield* Effect.promise(() => new Promise((r) => setImmediate(r)));
      yield* TestClock.adjust("1 second");
      expect(says(yield* h.record(id))).toEqual(nothing);
    }),
);

it.effect(
  "a link added while a list is still to look its video up downloads, though the list then leaves that video out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const l = yield* unsaidList(h, 2);
      const own = yield* h.add(linkOf("v1"), { again: false });
      yield* (yield* h.probeOf(own.id)).end(runs("v1", 8));
      yield* l.look("v1", 8);
      yield* h.until(l.id, () => Effect.map(l.files, (all) => all.length === 1));
      yield* h.until(own.id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).some(
          (st) => st["kind"] === "fetch" && st["state"] === "running",
        ),
      );
      expect(yield* l.files).toEqual(["v2"]);
    }),
);

// A newest-first list whose rows say no date, under a date filter, with its
// entries by their names.
const undatedList = (h: Effect.Success<typeof setup>, count: number) =>
  Effect.gen(function* () {
    const { id, key } = yield* h.add(linkOf("CL"), {
      choices: { "filter.date": { after: "2025-01-01" } },
    });
    const cl = header("CL", { newestFirst: true });
    const c = yield* h.probeOf(id);
    yield* walk(c, "CL", cl, [items(1, count)], true);
    yield* c.end(listed("CL", cl));
    const entryOf = (v: string) =>
      Effect.map(h.library.entriesOf({ site: SITE, id: "CL" }), (es) =>
        es.find((e) => e.leadsTo.id === v)!,
      );
    const look = (v: string, date: string) =>
      Effect.gen(function* () {
        yield* (yield* h.probeOf(id, (yield* entryOf(v)).id)).end(itemProbed(v, { date }));
      });
    const countOf = (v: string) => Effect.map(entryOf(v), (e) => e.numbers.date?.count);
    const fileOf = (v: string) =>
      Effect.map(h.entryTasks(key, id), (all) => all.find((t) => t.link === linkOf(v))!.id);
    return { id, look, countOf, fileOf };
  });

it.effect(
  "a file paused before its look-up holds up neither the day numbers of its newest-first list's other files nor the turns of a Reversed list's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const l = yield* undatedList(h, 3);
      const v2 = yield* l.fileOf("v2");
      yield* l.look("v1", "2026-01-04");
      yield* l.look("v3", "2026-01-03");
      yield* h.write(v2, { want: "paused" });
      yield* h.until(l.id, () => Effect.map(l.countOf("v1"), (n) => n !== undefined));
      // Its own day is counted once it goes on, after those numbered already.
      yield* h.write(v2, { want: "go" });
      yield* l.look("v2", "2026-01-04");
      yield* h.until(l.id, () => Effect.map(l.countOf("v2"), (n) => n !== undefined));
      expect([yield* l.countOf("v1"), yield* l.countOf("v2")]).toEqual([1, 2]);

      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { order: "reversed", howMany: 2, "filter.duration": { min: 60_000 } },
      });
      const c = yield* h.probeOf(id);
      const rows = items(1, 3, (n) => `r${n}`).map((r, i) =>
        i === 0 ? { ...r, duration: 90_000 } : r,
      );
      yield* walk(c, "PL", header("PL"), [rows], true);
      yield* c.end(listed("PL", header("PL")));
      const files = Effect.map(h.entryTasks(key, id), linksOf);
      yield* h.until(id, () => Effect.map(files, (all) => all.length === 1));
      yield* h.write((yield* h.entryTasks(key, id))[0]!.id, { want: "paused" });
      yield* h.until(id, () => Effect.map(files, (all) => all.includes("r1")));
    }),
);

// Without its list nothing says any more what doesn't fit, so none of these
// may go on to download.
it.effect(
  "a list removed while it still looks files up and others it left out are going takes both with it, though Arroxy stops before they are gone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("NF"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const nf = header("NF", { newestFirst: true });
      const c = yield* h.probeOf(id);
      yield* walk(c, "NF", nf, [items(1, 9)], true);
      yield* c.end(listed("NF", nf));
      const es = yield* h.library.entriesOf({ site: SITE, id: "NF" });
      const past = new Set(
        (yield* h.entryTasks(key, id))
          .filter((t) => ["v7", "v8", "v9"].includes(linksOf([t])[0]!))
          .map((t) => t.id),
      );
      // v1 is still to look up; the five after it are too old, so the rest go,
      // each being looked up.  The first of those never gets further.
      const old = (n: number) =>
        Effect.flatMap(h.probeOf(id, es[n - 1]!.id), (p) =>
          p.end(itemProbed(`v${n}`, { date: "2025-01-01" })),
        );
      for (const n of [2, 3, 4, 5]) yield* old(n);
      yield* h.until(id, () => Effect.map(h.entryTasks(key, id), (all) => all.length === 5));
      for (const e of es.slice(6)) yield* h.probeOf(id, e.id);
      const going = yield* h.holdLog((x) => x.type === "task" && past.has(x.key));
      yield* old(6);
      yield* Deferred.await(going.entered);
      yield* h
        .tasks()
        .writeItem({ _tag: "task", id }, { remove: true }, undefined, h.session, false);
      yield* h.restart;
      expect(yield* h.sql`SELECT id FROM tasks_tasks WHERE ended IS NULL`).toEqual([]);
    }),
);

// What a stop or a crash leaves: a file looked up that its list hadn't
// judged, one its list had left out and that still stood, and, from before a
// list's files were in line at once, an entry with no file yet.
it.effect(
  "a list goes on after a crash where its files stood: one looked up is judged without asking its site again, one left out or whose list was removed is gone, and one an older Arroxy was still to look up joins the line",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const l = yield* unsaidList(h, 5);
      yield* l.look("v1", 90);
      yield* l.look("v2", 8);
      yield* l.look("v3", 90);
      yield* h.until(l.id, () => Effect.map(l.files, (all) => all.length === 4));
      yield* l.judged(2);
      const [v1, v3, v4] = [yield* l.fileOf("v1"), yield* l.fileOf("v3"), yield* l.fileOf("v4")];
      const v5 = yield* l.fileOf("v5");
      // v1 again as just looked up, and v3 as left out, neither landed.
      const row = (v: string, state: string) => h.sql`INSERT INTO tasks_walked
          (task, add_key, epoch, row, list_site, list_id, entry, seq, position, state, data)
        SELECT ${l.id}, d.add_key, 1, 'entry', d.list_site, d.list_id, d.entry, d.position,
          d.position, ${state}, json_object('link', d.link, 'row', json_object('leadsTo',
            json_object('site', d.leads_site, 'id', d.leads_id), 'isList', json('false'),
            'position', d.position, 'link', d.link))
        FROM tasks_decisions d WHERE d.link = ${linkOf(v)}`;
      // At once, since the core that stops here still works.
      yield* h.sql.withTransaction(
        Effect.gen(function* () {
          yield* row("v1", "checking");
          yield* h.sql`UPDATE tasks_tasks SET to_judge = 1 WHERE id = ${v1}`;
          yield* h.sql`INSERT INTO tasks_left (task, list, entry, reason)
            SELECT ${v3}, ${l.id}, entry, '{"code":"filter","params":{"filter":"filter.duration"}}'
            FROM tasks_decisions WHERE task = ${v3}`;
          yield* h.sql`UPDATE tasks_decisions SET decision = 'turned_away', kind = NULL, task = NULL,
              about = 'item', reason = '{"code":"filter","params":{"filter":"filter.duration"}}'
            WHERE task = ${v3}`;
          // v4 as an older core kept it: its row alone.
          yield* h.sql`DELETE FROM tasks_decisions WHERE task = ${v4}`;
          yield* h.sql`DELETE FROM tasks_tasks WHERE id = ${v4}`;
          yield* h.sql`UPDATE tasks_walked SET state = 'probing' WHERE state = 'checking'
            AND entry IN (SELECT id FROM library_entries WHERE leads_id = 'v4')`;
          // v5 as its list was removed under it.
          yield* h.sql`DELETE FROM tasks_decisions WHERE task = ${v5}`;
          yield* h.sql`DELETE FROM tasks_walked WHERE state = 'checking'
            AND entry IN (SELECT id FROM library_entries WHERE leads_id = 'v5')`;
          yield* h.sql`UPDATE tasks_tasks SET to_judge = 2 WHERE id = ${v5}`;
        }),
      );
      yield* h.restart;
      yield* l.judged(1);
      expect((yield* l.files).toSorted()).toEqual(["v1", "v4"]);
      expect(yield* h.sql`SELECT id FROM tasks_tasks WHERE id = ${v5}`).toEqual([]);
      expect((yield* h.started).some((x) => x.step.task === v1)).toBe(false);
      yield* l.look("v4", 9);
      yield* h.until(l.id, (x) => x["state"]["_tag"] === "done");
      expect(yield* l.files).toEqual(["v1"]);
    }),
);

it.effect(
  "a file cancelled before its look-up holds its list no longer, and retried later it is still judged by the list's filters; one its list was removed before is gone with it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const l = yield* unsaidList(h, 2);
      const v2 = yield* l.fileOf("v2");
      yield* h.write(v2, { want: "cancelled" });
      yield* l.look("v1", 90);
      yield* h.until(l.id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(v2, { retry: true });
      yield* (yield* h.probeOf(v2, undefined, 2)).end(runs("v2", 8));
      yield* h.until(l.id, () => Effect.map(l.files, (all) => all.length === 1));
      expect((yield* h.tasks().leftOutTask(v2))?.reason).toMatchObject({ code: "filter" });

      const other = yield* unsaidList(h, 2);
      yield* other.look("v1", 90);
      yield* other.judged(1);
      yield* h
        .tasks()
        .writeItem({ _tag: "task", id: other.id }, { remove: true }, undefined, h.session, false);
      yield* h.until(l.id, () => Effect.map(other.files, (all) => all.length === 1));
      expect(yield* other.files).toEqual(["v1"]);
    }),
);

// A listed row may carry its own id at its site, as a feed episode's
// GUID, which keys its entry; its task knows its item by that key.
it.effect("an entry's task knows its item by its entry's key, never its probe's link", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("FEED"), {
      choices: { "filter.date": { after: "2000-01-01" } },
    });
    const feed = header("FEED", { kind: "feed", newestFirst: true });
    const c = yield* h.probeOf(id);
    const row = (guid: string, file: string, position: number): WalkRow => ({
      leadsTo: { site: SITE, id: guid },
      isList: false,
      position,
      link: linkOf(file),
    });
    yield* walk(c, "FEED", feed, [[row("guid-1", "ep1.mp3", 1), row("guid-2", "ep2.mp3", 2)]]);
    yield* c.end(listed("FEED", feed));
    const [e1, e2] = yield* h.library.entriesOf({ site: SITE, id: "FEED" });
    // One entry probe's offer names the file's own link; the other entry's
    // task probes for itself.
    yield* (yield* h.probeOf(id, e1!.id)).end(itemProbed("ep1.mp3"));
    yield* (yield* h.probeOf(id, e2!.id)).end({
      _tag: "hold",
      hold: {
        code: "sign_in",
        params: { site: SITE, why: "unknown", tried: [] },
        since: 0,
        keys: [],
        startNow: false,
        tryNow: false,
      },
    });
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const tasks = yield* h.entryTasks(key, id);
    const t2 = tasks.find((t) => t.link === linkOf("ep2.mp3"))!;
    // The second's own probe, once its hold lifts, gets an offer of its own.
    yield* h.write(t2.id, { want: "paused" });
    yield* h.write(t2.id, { want: "go" });
    yield* (yield* h.probeOf(t2.id)).end(itemProbed("ep2.mp3"));
    yield* h.until(t2.id, (x) => x["item"] !== undefined);
    const items_ = yield* Effect.forEach(tasks, (t) =>
      Effect.map(h.record(t.id), (r) => [t.link, r["item"]["id"]]),
    );
    expect(items_.sort()).toEqual([
      [linkOf("ep1.mp3"), "guid-1"],
      [linkOf("ep2.mp3"), "guid-2"],
    ]);
  }),
);

it.effect("an edit to an entry filter offers a list two inputs lead to again once", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const r = yield* h.tasks().add(
      {
        inputs: [
          { _tag: "link", url: linkOf("A") },
          { _tag: "link", url: linkOf("B") },
        ],
      } as never,
      h.session,
    );
    if (r._tag !== "created") throw new Error("not created");
    // Both inputs lead to one list, the second's walk listing an entry
    // more, which it decides, so both tasks stay.
    for (const [n, t] of r.tasks.map((x) => x.id).entries()) {
      const c = yield* h.probeOf(t);
      yield* walk(c, "A", header("A"), [items(1, 1 + n, (k) => `A${k}`)]);
      yield* c.end(listed("A", header("A")));
      yield* h.until(t, (x) => x["state"]["_tag"] === "done");
    }
    for (const t of r.tasks) expect(yield* h.record(t.id)).toBeDefined();
    expect((yield* h.tasks().addRecord(r.key))?.["repeats"]).toEqual([]);
    const w = yield* h
      .tasks()
      .writeAdd(
        r.key,
        { choices: { "filter.title": { excludes: ["x"] } } },
        undefined,
        h.session,
        false,
      );
    expect((w.notices ?? []).filter((n) => n["code"] === "filter_edited").length).toBe(1);
  }),
);

it.effect(
  "a Retry lists a list from its top once it was listed to its end or bounded, or once it changes a filter the site applies, which drops the rows a stop left and keeps what was kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(id, { retry: true });
      expect((yield* h.probeOf(id)).walk?.cursor).toBeUndefined();
      const b = yield* h.add(linkOf("NF"), { choices: { "filter.date": { after: "2026-06-01" } } });
      const nf = header("NF", { newestFirst: true });
      const d = yield* h.probeOf(b.id);
      const old = Array.from({ length: 5 }, (_, i) => dated(`o${i}`, i + 1, "2026-01-01"));
      expect(yield* walk(d, "NF", nf, [old])).toEqual(["enough"]);
      yield* d.end(listed("NF", nf));
      yield* h.until(b.id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(b.id, { retry: true });
      expect((yield* h.probeOf(b.id)).walk?.cursor).toBeUndefined();
      // Stopped at its budget with s3 and s4 listed past it; the Retry takes
      // the rest under a length bound the site applies, and the site now
      // leaves s3 out.  Rows listed under the old filters would mix with
      // the new.
      const shown = (from: number, to: number) =>
        items(from, to, (n) => `s${n}`).map((r) => ({
          ...r,
          title: r.leadsTo.id,
          duration: 60_000,
        }));
      const s = yield* h.add(linkOf("SF"), { choices: { howMany: 2 } });
      const sf = header("SF");
      const e = yield* h.probeOf(s.id);
      expect(yield* walk(e, "SF", sf, [shown(1, 4)])).toEqual(["enough"]);
      yield* e.end(listed("SF", sf));
      yield* h.until(s.id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(s.id, { choices: { "filter.duration": { max: 120_000 } } });
      yield* h.write(s.id, { rest: { sizeOk: true }, retry: true });
      const top = yield* h.probeOf(s.id);
      expect([top.walk?.filters, top.walk?.cursor]).toEqual([
        [{ field: "length", op: "at_most", value: 120_000 }],
        undefined,
      ]);
      expect(linksOf(yield* h.entryTasks(s.key, s.id))).toEqual(["s1", "s2"]);
      yield* walk(top, "SF", sf, [[...shown(1, 2), ...shown(4, 4)]]);
      yield* top.end(listed("SF", sf));
      yield* h.until(s.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(s.key, s.id))).toEqual(["s1", "s2", "s4"]);
      // A channel's tab stopped the same way settles before its own probe
      // lists it again: its rows past the stop wait for that listing.
      const g = yield* h.add(linkOf("SC"), { choices: { howMany: 2 } });
      const sc = header("SC", { kind: "channel" });
      const gc = yield* h.probeOf(g.id);
      yield* walk(gc, "SC", sc, [[listRow("SC-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* gc.end(listed("SC", sc));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "SC" });
      const tab = yield* h.probeOf(g.id, videos!.id);
      expect(yield* walk(tab, "SC-videos", header("SC-videos"), [shown(1, 4)])).toEqual(["enough"]);
      yield* tab.end(listed("SC-videos", header("SC-videos")));
      yield* h.until(g.id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(g.id, { choices: { "filter.duration": { max: 120_000 } } });
      yield* h.write(g.id, { rest: { entry: videos!.id, sizeOk: true }, retry: true });
      const again = yield* h.probeOf(g.id);
      yield* walk(again, "SC", sc, [[listRow("SC-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* again.end(listed("SC", sc));
      yield* h.probeOf(g.id, videos!.id);
      expect(linksOf(yield* h.entryTasks(g.key, g.id))).toEqual(["s1", "s2"]);
    }),
);

// ---- The list's question (ARCHITECTURE.md, Questions).
// Expected values are the rule's: a page is the load limit's entries (100,
// as shipped), shown with their positions and preselected; the answer
// decides the page.

// The records the hub told of since `at`, each as `type:key`.
const heardSince = (h: Effect.Success<typeof setup>, at: number) =>
  Effect.gen(function* () {
    const es = yield* Stream.runCollect(
      Stream.take((yield* h.hub.since(at))!, h.hub.current() - at),
    ).pipe(Effect.scoped);
    return [...es].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : ""));
  });

// Item rows a listing shows whole, title and length included, which no
// entry probe fills in.
const titled = (from: number, to: number, ids?: (n: number) => string): ReadonlyArray<WalkRow> =>
  items(from, to, ids).map((r) => ({ ...r, title: r.leadsTo.id, duration: 60_000 }));
// The task's question, once its record says it is open.
const openQuestion = (h: Effect.Success<typeof setup>, id: string) =>
  Effect.map(
    h.until(
      id,
      (x) =>
        x["state"]["question"] !== undefined && x["state"]["question"]["pending"] === undefined,
    ),
    (r) => r["state"]["question"] as Rec,
  );
const entriesPrompt = (q: Rec) =>
  (q["prompts"] as ReadonlyArray<Rec>).find((p) => p["_tag"] === "entries")!;
// The question's listed entries, read from the records its prompt's
// `listed` names, in listing order, each with its entry's id as `id`.
const listedOf = (h: Effect.Success<typeof setup>, q: Rec) =>
  Effect.map(
    h.tasks().listed.records(entriesPrompt(q)["listed"]["of"]["where"]["walk"]),
    (rs) => rs.map((r) => ({ ...r, id: (r.ref as Rec)["entry"] })) as ReadonlyArray<Rec>,
  );
// The question's answer, as composed, with `pick` and `choices` put in.
const answering = (q: Rec, pick: Obj, choices: Obj = {}) => {
  const item = q["answer"]["call"]["batch"][0];
  return {
    ref: item.ref,
    revision: item.revision,
    patch: {
      ...item.patch,
      pick: { ...item.patch.pick, ...pick },
      choices: { ...item.patch.choices, ...choices },
    } as TaskPatch,
  };
};
const send = (h: Effect.Success<typeof setup>, a: ReturnType<typeof answering>) =>
  Effect.map(h.tasks().writeItem(a.ref, a.patch, a.revision, h.session, false), (out) =>
    h.tasks().summarize(out, 1),
  );
// An action's call's one item, as `send` sends it.
const itemOf = (a: Rec) => {
  const item = a["call"]["batch"][0];
  return { ref: item.ref, revision: item.revision, patch: item.patch as TaskPatch };
};
// One of the question's actions, as composed, its call's one item.
const acting = (q: Rec, code: string) => {
  const a = (q["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === code);
  if (a === undefined) throw new Error(`the question offers no ${code}`);
  return itemOf(a);
};
// The Accept that plan over a task's draft answer (`answering`'s) offers,
// if any.
const acceptOf = (h: Effect.Success<typeof setup>, draft: ReturnType<typeof answering>) =>
  Effect.map(
    h.tasks().preview(
      {
        _tag: "edit",
        items: [
          { ref: draft.ref, patch: draft.patch as Obj, checked: { invalid: {}, notBuilt: [] } },
        ],
      },
      h.session,
    ),
    (r) =>
      ((r.planned[0] as Rec)["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "accept"),
  );
// What plan over a task's draft answer reports of the entries it keeps
// under each profile it gives them, if anything.
const screenedOf = (h: Effect.Success<typeof setup>, draft: ReturnType<typeof answering>) =>
  Effect.map(
    h.tasks().preview(
      {
        _tag: "edit",
        items: [
          { ref: draft.ref, patch: draft.patch as Obj, checked: { invalid: {}, notBuilt: [] } },
        ],
      },
      h.session,
    ),
    (r) => (r.planned[0] as Rec)["screened"] as Rec | undefined,
  );
const codesOf = (q: Rec) => (q["actions"] as ReadonlyArray<Rec>).map((x) => x["code"] as string);

it.effect(
  "under a how many the user set, the question says whether the preselection takes the rest not listed yet, and how many of it: not when its places go to the listed entries the filters leave in, which it ticks, but when they outlast them, the places left",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const open = (choices: Rec) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf("PL"), {
            choices: { entries: "ask", "filter.title": { excludes: ["v2"] }, ...choices },
          });
          const c = yield* h.probeOf(id);
          const pl = header("PL");
          yield* walk(c, "PL", pl, [titled(1, 6)]);
          yield* c.end(listed("PL", pl));
          const q = yield* openQuestion(h, id);
          return {
            ticked: (yield* listedOf(h, q)).flatMap((e) =>
              e["preselected"] === true ? [e["leadsTo"]["id"]] : [],
            ),
            rest: entriesPrompt(q)["preselectsRest"],
            upTo: entriesPrompt(q)["preselectsRestUpTo"],
          };
        });
      // 3 places: v2 is left out by the filter, so v1, v3 and v4 take them,
      // and nothing is left for what isn't listed yet.
      expect(yield* open({ howMany: 3 })).toEqual({
        ticked: ["v1", "v3", "v4"],
        rest: undefined,
        upTo: undefined,
      });
      // 5 places fit the 5 entries the filter keeps, and leave none either.
      expect(yield* open({ howMany: 5 })).toEqual({
        ticked: ["v1", "v3", "v4", "v5", "v6"],
        rest: undefined,
        upTo: undefined,
      });
      // 8 places outlast the page: the rest is preselected too, as far as
      // the 3 places the 5 ticked leave.
      expect(yield* open({ howMany: 8 })).toEqual({
        ticked: ["v1", "v3", "v4", "v5", "v6"],
        rest: true,
        upTo: 3,
      });
      // An entry you have takes its place too, as a duplicate the download skips.
      yield* deliveredBefore(h, "v1");
      expect(yield* open({ howMany: 8 })).toEqual({
        ticked: ["v1", "v3", "v4", "v5", "v6"],
        rest: true,
        upTo: 3,
      });
    }),
);

it.effect(
  "a search's question shows its whole page of results with only the top one ticked, which an answer naming no entries keeps",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("SR"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const sr = header("SR", { kind: "search" });
      yield* walk(c, "SR", sr, [titled(1, 6)]);
      yield* c.end(listed("SR", sr));
      const q = yield* openQuestion(h, id);
      expect(
        (yield* listedOf(h, q)).map((e) => [e["leadsTo"]["id"], e["preselected"] === true]),
      ).toEqual(range(1, 6).map((v) => [v, v === "v1"]));
      yield* send(h, answering(q, {}));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
    }),
);

it.effect(
  "under a how many the user set, a filter edited while the question is open moves the ticks to the first entries it keeps then: the entry that loses its tick is sent again to a watch, and an answer naming no entries keeps exactly the ticked ones",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", howMany: 2, "filter.title": { excludes: ["v1"] } },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 6)]);
      yield* c.end(listed("PL", pl));
      const q0 = yield* openQuestion(h, id);
      const ticked = (rows: ReadonlyArray<Rec>) =>
        rows.flatMap((e) => (e["preselected"] === true ? [e["leadsTo"]["id"]] : []));
      // v1 is left out, so v2 and v3 take the 2 places.
      const page = yield* listedOf(h, q0);
      expect(ticked(page)).toEqual(["v2", "v3"]);
      const walkRef = entriesPrompt(q0)["listed"]["of"]["where"]["walk"];
      const before = new Map(
        (yield* h.tasks().listed.rows(walkRef)).map((r) => [r.entry, r.stamp]),
      );
      yield* h
        .tasks()
        .writeAdd(
          key,
          { choices: { "filter.title": { excludes: ["v9"] } } },
          undefined,
          h.session,
          false,
        );
      const q = yield* openQuestion(h, id);
      // v1 is kept now and takes the first place: v3, whose own row didn't change, loses its tick.
      expect(ticked(yield* listedOf(h, q))).toEqual(["v1", "v2"]);
      const after = new Map((yield* h.tasks().listed.rows(walkRef)).map((r) => [r.entry, r.stamp]));
      const idOf = (v: string) => page.find((e) => e["leadsTo"]["id"] === v)!["id"];
      expect(after.get(idOf("v3"))).not.toBe(before.get(idOf("v3")));
      expect(after.get(idOf("v2"))).toBe(before.get(idOf("v2")));
      yield* send(h, answering(q, { sizeOk: true }));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2"]);
    }),
);

// The size rule: a list's answer, Accept and Download the rest that keep
// more than 1,000 entries, or an unknown number, need the person's yes.
const sizeOf = (q: Rec, code: string) =>
  code === "answer"
    ? q["answer"]["size"]
    : (q["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)!["size"];

// What a list's answer adds waits paused when its add's pause holds the
// list's task, so its size says so; a newer Start now on the list lets its
// entries go, so its sizes say they start; Add without starting's always
// adds paused.
it.effect(
  "a list's question under its add's pause sizes its answer, its Accept and plan's Accept over a draft answer as adding paused, and after a Start now on the list as starting; its Add without starting always adds paused",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 3 });
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      // The question's own sizes, and plan's over a draft answer.
      const sizes = (q: Rec) =>
        Effect.map(acceptOf(h, answering(q, { keep: [{ from: 1, to: 2 }] })), (draft) => [
          ...["answer", "accept", "answer_paused"].map((code) => sizeOf(q, code)?.["paused"]),
          draft?.["size"]?.["paused"],
        ]);
      expect(yield* sizes(yield* openQuestion(h, id))).toEqual([
        undefined,
        undefined,
        true,
        undefined,
      ]);
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      expect(yield* sizes(yield* openQuestion(h, id))).toEqual([true, true, true, true]);
      yield* h.write(id, { want: "now" });
      expect(yield* sizes(yield* openQuestion(h, id))).toEqual([
        undefined,
        undefined,
        true,
        undefined,
      ]);
    }),
);

it.effect(
  "under a how many the user set, a draft that gives entries profiles says which shown entries its preselection keeps: one the download's profile leaves out but its own profile keeps takes a place, which the next entry then loses, or, past the page, the entries not listed yet",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("no-v2", { "filter.title": { excludes: ["v2"] } });
      const { id } = yield* h.add(linkOf("PL"), {
        profile: "no-v2",
        choices: { entries: "ask", howMany: 2 },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 6)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const page = yield* listedOf(h, q);
      const idOf = (v: string) => page.find((e) => e["leadsTo"]["id"] === v)!["id"];
      // Judged under the download's profile: v2 is left out, v1 and v3 take the 2 places.
      expect(page.flatMap((e) => (e["preselected"] === true ? [e["leadsTo"]["id"]] : []))).toEqual([
        "v1",
        "v3",
      ]);
      // Given a profile that keeps it, v2 takes the second place: v3 is not kept.
      const s = yield* screenedOf(
        h,
        answering(q, { profiles: [{ entries: [idOf("v2")], profile: "small" }] }),
      );
      expect(s?.["preselected"]).toEqual([idOf("v1"), idOf("v2")]);
      expect(s?.["preselectsRest"]).toBeUndefined();
      // 8 places outlast the page: judged under the download's profile its 5
      // kept leave the question 3 for the entries not listed yet; v2, kept
      // under small, takes one of them.
      const wide = yield* h.add(linkOf("PL"), {
        profile: "no-v2",
        choices: { entries: "ask", howMany: 8 },
      });
      const c8 = yield* h.probeOf(wide.id);
      yield* walk(c8, "PL", pl, [titled(1, 6)]);
      yield* c8.end(listed("PL", pl));
      const q8 = yield* openQuestion(h, wide.id);
      expect([
        entriesPrompt(q8)["preselectsRest"],
        entriesPrompt(q8)["preselectsRestUpTo"],
      ]).toEqual([true, 3]);
      const page8 = yield* listedOf(h, q8);
      const s8 = yield* screenedOf(
        h,
        answering(q8, {
          profiles: [
            { entries: [page8.find((e) => e["leadsTo"]["id"] === "v2")!["id"]], profile: "small" },
          ],
        }),
      );
      expect([
        s8?.["preselected"]?.length,
        s8?.["preselectsRest"],
        s8?.["preselectsRestUpTo"],
      ]).toEqual([6, true, 2]);
    }),
);

it.effect(
  "an answer's size counts the had entries past its page too, listed rows no page shows, so Download all and Download the rest say how many of them the add skips",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      // v2 is on the page, v8 and v9 are listed past it, v9 had as audio only,
      // which counts as had where the kind is as served.
      yield* deliveredBefore(h, "v2");
      yield* deliveredBefore(h, "v8");
      yield* deliveredBefore(h, "v9", false, "audio");
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 10 });
      yield* walk(c, "PL", pl, [titled(1, 10)]);
      const q = yield* openQuestion(h, id);
      expect(sizeOf(q, "accept")).toEqual({ count: 10, known: true, skipped: 3 });
      // Judged as audio, which the answer gives every entry, only v9 is had.
      expect((yield* acceptOf(h, answering(q, { profile: "builtin.audio" })))?.["size"]).toEqual({
        count: 10,
        known: true,
        skipped: 1,
      });
      // Keeping only the first of the page leaves none past it to skip.
      const [e1] = yield* listedOf(h, q);
      expect((yield* acceptOf(h, answering(q, { keep: [e1!["id"]] })))?.["size"]).toEqual({
        count: 1,
        known: true,
      });
    }),
);

it.effect(
  "a list says you have its file you already downloaded, though it is asked for video",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1", false, "files");
      const { id } = yield* h.add(linkOf("PL"), { choices: { kind: "video" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 2, (n) => `v${n}`)]);
      yield* c.end(listed("PL", header("PL")));
      expect((yield* h.record(id))["summary"]["list"]["had"]).toBe(1);
    }),
);

it.effect(
  "a list's question says what each of its downloads is made as, under the choices changed in it and the profile its answer gives them all, naming a codec only where Convert makes it; nothing where some entries get another profile or the kind takes whatever a link has",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("hd", { kind: "video", "quality.height": 1080 });
      yield* h.profile("song", { kind: "audio", "container.audio": "mp3" });
      const { id } = yield* h.add(linkOf("PL"), { profile: "hd", choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const said = (r: Rec) => (r["planned"] as ReadonlyArray<Rec>)[0]!["each"]?.["message"];
      expect(said(q["plan"])).toBe("Each video: up to 1080p");
      const entry = (yield* listedOf(h, q))[0]!["id"];
      const drafts: ReadonlyArray<readonly [Obj, Obj, string | undefined]> = [
        [{}, { "quality.height": 720, "container.video": "mp4" }, "Each video: up to 720p, MP4"],
        [{}, { "quality.height": "any", "quality.codec": "h264" }, "Each video: best quality"],
        [
          {},
          { "quality.codec": "h264", "convert.missing": true },
          "Each video: up to 1080p, H.264",
        ],
        [{}, { kind: "picture" }, "Each video, without sound: up to 1080p"],
        [{ profile: "song" }, {}, "Audio only, MP3"],
        [{ profiles: [{ entries: [entry], profile: "song" }] }, {}, undefined],
        [{}, { kind: "as_served" }, undefined],
        [{}, { kind: "images" }, undefined],
      ];
      for (const [pick, choices, words] of drafts) {
        const a = answering(q, pick, choices);
        const planned = yield* h.tasks().preview(
          {
            _tag: "edit",
            items: [{ ref: a.ref, patch: a.patch as Obj, checked: { invalid: {}, notBuilt: [] } }],
          },
          h.session,
        );
        expect(said(planned as unknown as Rec)).toBe(words);
      }
    }),
);

it.effect(
  "a list's question asks once, for all the shown entries its profile's kind leaves none of, which profile they read, preselecting none, whether the list was added asking which entries, asking everything or looked up first, as a paste is, and a kind the draft picks instead judges them again: the answer's missing profile keeps them, and left out they are turned away as before; an answer under a profile the user doesn't have writes nothing, not even its other choices; a kind the add set asks nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("vid", { kind: "video" });
      // v1 holds a picture and sound, v2 and v3 only files.
      const rows = (): ReadonlyArray<WalkRow> =>
        items(1, 3, (n) => `v${n}`).map((r, i) => ({
          ...r,
          title: r.leadsTo.id,
          duration: 60_000,
          holds: i === 0 ? (["picture", "sound"] as const) : (["document"] as const),
        })) as ReadonlyArray<WalkRow>;
      const ask = (list: string, p: Obj = {}) =>
        Effect.gen(function* () {
          const added = yield* h.add(linkOf(list), { choices: { entries: "ask" }, ...p });
          const c = yield* h.probeOf(added.id);
          yield* walk(c, list, header(list), [rows()]);
          yield* c.end(listed(list, header(list)));
          return { ...added, q: yield* openQuestion(h, added.id) };
        });
      const missingOf = (q: Rec) =>
        (q["prompts"] as ReadonlyArray<Rec>).find((x) => x["_tag"] === "missing");
      const { id, key, q } = yield* ask("PL", { profile: "vid" });
      expect(missingOf(q)).toMatchObject({
        kind: "video",
        has: ["documents"],
        from: "profile",
        entries: 2,
        skip: true,
      });
      const options = (missingOf(q)!["options"] as ReadonlyArray<Rec>).map((o) => o["value"]);
      expect(options).toContain("builtin.everything");
      expect(options).toContain("builtin.documents");
      expect(options).not.toContain("builtin.1080p");
      // The answer holds a slot for it, and none is filled by default.
      const slots = q["answer"]["slots"] as ReadonlyArray<Rec>;
      expect(slots.find((x) => x["at"].at(-1) === "missing")).toMatchObject({
        need: "answer",
        prompt: (q["prompts"] as ReadonlyArray<Rec>).findIndex((x) => x["_tag"] === "missing"),
      });
      expect(q["answer"]["call"]["batch"][0]["patch"]["pick"]["missing"]).toBeUndefined();
      // Its draft counts what the answer keeps under that profile: all three.
      const [e1, e2, e3] = yield* listedOf(h, q);
      expect(
        (yield* acceptOf(h, answering(q, { missing: "builtin.everything" })))?.["size"],
      ).toEqual({ count: 3, known: true });
      // Left out, they are turned away as before.
      expect((yield* acceptOf(h, answering(q, {})))?.["size"]).toEqual({ count: 1, known: true });
      expect(yield* screenedOf(h, answering(q, { missing: "builtin.everything" }))).toMatchObject({
        preselected: [e1!["id"], e2!["id"], e3!["id"]],
      });
      // A profile row for one of them wins over the answer's.
      expect(
        (yield* acceptOf(
          h,
          answering(q, {
            missing: "builtin.everything",
            profiles: [{ entries: [e2!["id"]], profile: "vid" }],
          }),
        ))?.["size"],
      ).toEqual({ count: 2, known: true });
      // A profile the user doesn't have is refused as any other, naming it.
      expect((yield* send(h, answering(q, { missing: "builtin.nothere" }))).skipped).toMatchObject([
        { code: "not_found", about: { _tag: "profile", key: "builtin.nothere" } },
      ]);
      // Bug: the choices beside it were written, and the question stayed open.
      const beside = answering(q, { missing: "builtin.nothere" }, { "quality.height": 480 });
      expect((yield* send(h, beside)).skipped).toMatchObject([
        { code: "not_found", about: { _tag: "profile", key: "builtin.nothere" } },
      ]);
      expect((yield* h.record(id))["spec"]["choices"] ?? {}).not.toHaveProperty(["quality.height"]);
      // `null` takes back a missing profile a saved answer held: they are left out again.
      expect((yield* acceptOf(h, answering(q, { missing: null })))?.["size"]).toEqual({
        count: 1,
        known: true,
      });
      expect((yield* send(h, answering(q, { missing: "builtin.everything" }))).skipped).toEqual([]);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const kept = yield* h.entryTasks(key, id);
      expect(linksOf(kept)).toEqual(["v1", "v2", "v3"]);
      // v1 reads its add's profile, none of its own; the two with no video read the answer's.
      expect(
        yield* Effect.forEach(kept, (t) => Effect.map(h.record(t.id), (x) => x["spec"]["profile"])),
      ).toEqual([undefined, "builtin.everything", "builtin.everything"]);

      // Unanswered, the preselection turns them away as before.
      const left = yield* ask("PM", { profile: "vid" });
      const [, f2] = yield* listedOf(h, left.q);
      expect((yield* send(h, answering(left.q, {}))).skipped).toEqual([]);
      yield* h.until(left.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(left.key, left.id))).toEqual(["v1"]);
      expect((yield* h.tasks().entryOf(left.key, f2!["id"]))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "wrong_kind" },
      });

      // Asking every choice, or looked up first, it says the same of each entry and asks the
      // same, tells which of them a kind picked instead judges otherwise, and follows the profile
      // its add is given meanwhile.
      const outs = (x: Rec) =>
        Effect.map(listedOf(h, x), (es) => es.map((e) => (e["out"] as Rec)?.["code"]));
      for (const [list, facts] of [
        ["PO", {}],
        ["PQ", { facts: { lookUp: true } }],
      ] as const) {
        const all = yield* ask(list, { profile: "vid", choices: { "*": "ask" }, ...facts });
        expect(yield* outs(all.q)).toEqual([undefined, "wrong_kind", "wrong_kind"]);
        expect(missingOf(all.q)).toEqual(missingOf(q));
        expect(all.q["answer"]["size"]).toEqual(q["answer"]["size"]);
        const documents = yield* screenedOf(h, answering(all.q, {}, { kind: "documents" }));
        expect(documents?.["entries"].map((e: Rec) => e["out"]?.["code"])).toEqual([
          "wrong_kind",
          undefined,
          undefined,
        ]);
        const switched = { profile: "builtin.everything" };
        expect(
          (yield* h.tasks().writeAdd(all.key, switched, undefined, h.session, false)).skipped,
        ).toEqual([]);
        const wide = yield* h.until(all.id, (x) => missingOf(x["state"]["question"]) === undefined);
        expect(yield* outs(wide["state"]["question"])).toEqual([undefined, undefined, undefined]);
      }

      // A kind the add set asks nothing: the person asked for that kind.
      const set = yield* ask("PN", { choices: { entries: "ask", kind: "video" } });
      expect(missingOf(set.q)).toBeUndefined();
    }),
);

it.effect(
  "an answer judges and counts each entry under the profile it gives it, with the add's own filters and the choices about the list the answer sets: one turned away there is left out of the size its Accept shows and of its draft's plan, which shows why, and turned away at the answer; that plan counts each profile's share of the Accept's size within the list's budget, the download's first, then the draft's order, with each entry's had mark under its profile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      // v2's listing gives its whole offer: a video with no sound part.
      const [r1, r2, r3] = titled(1, 3);
      const v2 = itemProbed("v2");
      if (v2._tag !== "done") throw new Error("not an offer");
      yield* walk(c, "PL", header("PL"), [[r1!, { ...r2!, probed: v2.value }, r3!]]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const accept = yield* acceptOf(
        h,
        answering(q, {
          profiles: [{ entries: [{ from: 2, to: 2 }], profile: "builtin.audio" }],
        }),
      );
      expect(accept?.["size"]).toEqual({ count: 2, known: true });
      const [e1, e2, e3] = yield* listedOf(h, q);
      expect(
        yield* screenedOf(
          h,
          answering(q, { profiles: [{ entries: [e2!["id"]], profile: "builtin.audio" }] }),
        ),
      ).toEqual({
        // v2 is turned away under the audio profile, so it isn't preselected.
        preselected: [e1!["id"], e3!["id"]],
        preselectsRest: true,
        byProfile: [
          { count: 2, known: true },
          { profile: "builtin.audio", count: 0, known: true },
        ],
        entries: [
          {
            entry: e2!["id"],
            out: expect.objectContaining({
              code: "wrong_kind",
              params: expect.objectContaining({ kind: "audio" }),
            }),
          },
        ],
      });
      expect((yield* send(h, itemOf(accept!))).skipped).toEqual([]);
      expect((yield* h.tasks().entryOf(key, e2!["id"]))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "wrong_kind" },
      });
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v3"]);

      // A place filter the answer sets holds under the profile it gives
      // every entry: v1 and v2.
      yield* h.profile("small", { "quality.height": 360 });
      const placed = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const p = yield* h.probeOf(placed.id);
      yield* walk(p, "PL", header("PL"), [titled(1, 3)]);
      yield* p.end(listed("PL", header("PL")));
      const pq = yield* openQuestion(h, placed.id);
      const sized = yield* acceptOf(
        h,
        answering(
          pq,
          { profiles: [{ entries: [{ from: 1, to: 3 }], profile: "small" }] },
          { "filter.position": { max: 2 } },
        ),
      );
      expect(sized?.["size"]).toEqual({ count: 2, known: true });
      expect((yield* send(h, itemOf(sized!))).skipped).toEqual([]);
      // The answer set a filter the site applies, so the list is listed again.
      const again = yield* h.probeOf(placed.id);
      yield* walk(again, "PL", header("PL"), [titled(1, 3)]);
      yield* again.end(listed("PL", header("PL")));
      yield* h.until(placed.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(placed.key, placed.id))).toEqual(["v1", "v2"]);

      // The add's own filter leaves v2 out under small too: 1,000, no yes.
      yield* h.loadLimit(3);
      const own = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.title": { excludes: ["v2"] } },
      });
      const o = yield* h.probeOf(own.id);
      const pl = header("PL", { total: 1001 });
      yield* walk(o, "PL", pl, [titled(1, 10)]);
      yield* o.end(listed("PL", pl));
      const oq = yield* openQuestion(h, own.id);
      const small = yield* acceptOf(
        h,
        answering(oq, { profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }] }),
      );
      expect(small?.["size"]).toEqual({ count: 1000, known: false });
      const [, o2] = yield* listedOf(h, oq);
      expect((yield* send(h, itemOf(small!))).skipped).toEqual([]);
      expect((yield* h.tasks().entryOf(own.key, o2!["id"]))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "filter", params: { filter: "filter.title" } },
      });

      // An answered how many of 2 is shared: v1 under the download's, v2
      // under Audio only and had as audio, and v3, given small, past it.
      yield* deliveredBefore(h, "v2", false, "audio");
      const two = yield* h.add(linkOf("PL"), { choices: { howMany: "ask" } });
      const t = yield* h.probeOf(two.id);
      yield* walk(t, "PL", header("PL"), [titled(1, 3)]);
      yield* t.end(listed("PL", header("PL")));
      const tq = yield* openQuestion(h, two.id);
      const [, t2, t3] = yield* listedOf(h, tq);
      const shared = answering(tq, {
        howMany: 2,
        profiles: [
          { entries: [t3!["id"]], profile: "small" },
          { entries: [t2!["id"]], profile: "builtin.audio" },
        ],
      });
      expect((yield* acceptOf(h, shared))?.["size"]).toEqual({
        count: 2,
        known: true,
        skipped: 1,
      });
      expect(yield* screenedOf(h, shared)).toEqual({
        byProfile: [
          { count: 1, known: true },
          { profile: "small", count: 0, known: true },
          { profile: "builtin.audio", count: 0, known: true },
        ],
        entries: [{ entry: t2!["id"], had: true }, { entry: t3!["id"] }],
      });
    }),
);

it.effect(
  "a turn-away about an item made under the profile an answer gave one entry turns away another entry of that item under the same profile, never under another",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      // A video with no sound part, which Audio only can't make, in PL and
      // again in each of the playlists PL keeps below it: L2 under the
      // download's profile, L3 under Audio only.
      const v = itemProbed("v");
      if (v._tag !== "done") throw new Error("not an offer");
      const row = { ...items(1, 1, () => "v")[0]!, probed: v.value };
      yield* walk(c, "PL", header("PL"), [[row, listRow("L2", 2), listRow("L3", 3)]]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const [e1, e2, e3] = yield* listedOf(h, q);
      expect(
        (yield* send(
          h,
          answering(q, {
            keep: [e1!["id"], e2!["id"], e3!["id"]],
            profiles: [{ entries: [e1!["id"], e3!["id"]], profile: "builtin.audio" }],
            sizeOk: true,
          }),
        )).skipped,
      ).toEqual([]);
      const p2 = yield* h.probeOf(id, e2!["id"]);
      yield* walk(p2, "L2", header("L2"), [[row]]);
      yield* p2.end(listed("L2", header("L2")));
      // L3 lists it with no offer: only the shared turn-away decides it.
      const p3 = yield* h.probeOf(id, e3!["id"]);
      yield* walk(p3, "L3", header("L3"), [items(1, 1, () => "v")]);
      yield* p3.end(listed("L3", header("L3")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.tasks().entryOf(key, e1!["id"]))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "wrong_kind" },
      });
      // In L2, under the download's profile, the video is kept.
      const [inL2] = yield* h.library.entriesOf({ site: SITE, id: "L2" });
      expect((yield* h.tasks().entryOf(key, inL2!.id))!.decision).toMatchObject({
        _tag: "kept",
      });
      const [inL3] = yield* h.library.entriesOf({ site: SITE, id: "L3" });
      expect((yield* h.tasks().entryOf(key, inL3!.id))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "wrong_kind", params: { sameItemAs: e1!["id"] } },
      });
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v"]);
    }),
);

it.effect(
  "an answer's size is unknown, so it asks, where what it takes past its page may hold lists, whose entries no one has counted: a list among the rows listed past the page, or entries not listed yet of a list that has listed a list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      // L1, listed before, holds 3 entries as Library recorded them.
      const l1 = { site: SITE, id: "L1" };
      yield* h.library.noteList(
        l1,
        { link: linkOf("L1"), kind: "playlist", newestFirst: false, total: 3 },
        1,
      );
      yield* h.library.noteEntries(l1, titled(1, 3), 1, {
        id: "listing of L1",
        fromTop: true,
      });
      const pl = header("PL", { total: 10 });
      for (const row of [
        // Items alone: the page's 2, v3 listed past it and the 7 not listed yet.
        { rows: [...titled(1, 3)], size: { count: 10, known: false } },
        // L1 listed past the page, the listing at its end.
        {
          rows: [...titled(1, 2), listRow("L1", 3)],
          ends: true,
          size: { known: false, ask: true },
        },
        // L1 on the page, counted by its total; past it, v3 and the 7 not
        // listed yet, any of which may be a list.
        {
          rows: [...titled(1, 1), listRow("L1", 2), ...items(3, 3)],
          size: { known: false, ask: true },
        },
      ]) {
        const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", pl, [row.rows], "ends" in row);
        yield* c.end(listed("PL", pl));
        expect(sizeOf(yield* openQuestion(h, id), "answer")).toEqual(row.size);
      }
    }),
);

it.effect(
  "a list's answer counts each list it keeps as a list below an answer is taken: by the total Library recorded for it, within a set or answered how many, or within the load limit after an answer that asks no entries; unknown where Library has no total and no how many is set, has never listed it, or the list holds lists",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      // Listed before, so Library holds their totals.
      for (const [tab, total] of [
        ["CH-videos", 600],
        ["CH-shorts", 500],
        ["CH-podcasts", undefined],
      ] as const)
        yield* h.library.noteList(
          { site: SITE, id: tab },
          { link: linkOf(tab), kind: "tab", newestFirst: false, ...(total && { total }) },
          1,
        );
      // A tab of 3 playlists, each with entries of its own.
      const playlists = { site: SITE, id: "CH-playlists" };
      yield* h.library.noteList(
        playlists,
        { link: linkOf(playlists.id), kind: "tab", newestFirst: false, total: 3 },
        1,
      );
      yield* h.library.noteEntries(
        playlists,
        [1, 2, 3].map((n) => listRow(`PL${n}`, n)),
        1,
        { id: "listing of CH-playlists", fromTop: true },
      );
      const open = (choices: Rec, tabs: ReadonlyArray<string> = ["videos", "shorts"]) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf("CH"), {
            choices: { "filter.tab": tabs, ...choices },
          });
          const ch = header("CH", { kind: "channel" });
          const c = yield* h.probeOf(id);
          yield* walk(c, "CH", ch, [
            tabs.map((tab, i) => listRow(`CH-${tab}`, i + 1, { listKind: "tab", tab, title: tab })),
          ]);
          yield* c.end(listed("CH", ch));
          return yield* openQuestion(h, id);
        });
      const which = yield* open({ entries: "ask" });
      expect(sizeOf(which, "answer")).toEqual({ count: 1100, known: false, ask: true });
      const [videos] = yield* listedOf(h, which);
      expect((yield* send(h, answering(which, { keep: [videos!["id"]] }))).skipped).toEqual([]);
      expect(sizeOf(yield* open({ entries: "ask", howMany: 50 }), "answer")).toEqual({
        count: 100,
        known: false,
      });
      // Listed, with no total: a set how many bounds it, else nothing does.
      expect(
        sizeOf(yield* open({ entries: "ask", howMany: 50 }, ["videos", "podcasts"]), "answer"),
      ).toEqual({
        count: 100,
        known: false,
      });
      expect(sizeOf(yield* open({ entries: "ask" }, ["videos", "podcasts"]), "answer")).toEqual({
        known: false,
        ask: true,
      });
      expect(sizeOf(yield* open({ "quality.height": "ask" }), "answer")).toEqual({
        count: 4,
        known: false,
      });
      // An asked how many bounds each tab too, as prefilled with the load
      // limit or as typed: 550 of the 600 videos and the 500 shorts.
      const howMany = yield* open({ howMany: "ask" });
      expect(sizeOf(howMany, "answer")).toEqual({ count: 4, known: false });
      expect((yield* send(h, answering(howMany, { howMany: 550 }))).skipped).toEqual([
        expect.objectContaining({
          code: "size_unconfirmed",
          params: { count: 1050, known: false, paused: false },
        }),
      ]);
      for (const other of ["streams", "playlists"])
        for (const choices of [{ entries: "ask" }, { entries: "ask", howMany: 50 }])
          expect(sizeOf(yield* open(choices, ["videos", other]), "answer")).toEqual({
            known: false,
            ask: true,
          });
    }),
);

it.effect(
  "everything-but keeps every entry but those it names, entries listed past the page included, whatever the list's how many, as an answer saved before the preselection could be edited does, and turns those away not picked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(10);
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", howMany: 12 },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 16 });
      yield* walk(c, "PL", pl, [titled(1, 15)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const v2 = (yield* listedOf(h, q))[1]!["id"];
      yield* send(h, answering(q, { keep: { allBut: [v2] } }));
      const next = yield* h.probeOf(id);
      yield* walk(next, "PL", pl, [titled(16, 16)]);
      yield* next.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const links = linksOf(yield* h.entryTasks(key, id));
      expect([links.length, links.includes("v2"), links.includes("v16")]).toEqual([
        15,
        false,
        true,
      ]);
      expect((yield* h.tasks().entryOf(key, v2))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "not_picked" },
      });
    }),
);

// A list whose question showed v1-v3 of v1-v6 listed, until a filter change listed it again
// from its top: its new page shows v1-v3, v4 listed past it.  Each entry's id is the
// one its first listing gave it (`idOf`).
const relisted = (h: Effect.Success<typeof setup>, choices: Obj = {}) =>
  Effect.gen(function* () {
    yield* h.loadLimit(3);
    const pl = header("PL");
    const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask", ...choices } });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", pl, [titled(1, 6)]);
    yield* c.end(listed("PL", pl));
    yield* openQuestion(h, id);
    const ids = new Map(
      (yield* h.library.entriesOf({ site: SITE, id: "PL" })).map((e) => [e.leadsTo.id, e.id]),
    );
    yield* h.write(id, { choices: { "filter.duration": { max: 120_000 } } });
    const again = yield* h.probeOf(id);
    yield* walk(again, "PL", pl, [titled(1, 4)]);
    yield* again.end(listed("PL", pl));
    const q = yield* openQuestion(h, id);
    return { id, key, pl, q, idOf: (v: string) => ids.get(v)! };
  });

it.effect(
  "ticks past the page survive a filter change: an answer may name entries the list listed before it was listed again from its top, and the walk lists on, as far as those listings reached, until each is listed, keeping it, and one its filters leave out is turned away by them, and the walk still stops",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const row of [
        {
          pick: (v: (x: string) => string) => ({ keep: [v("v1"), v("v5"), v("v6")] }),
          kept: ["v1", "v5"],
        },
        // Under a how many of 2, v5 also kept is kept outside its places.
        {
          choices: { howMany: 2 },
          pick: (v: (x: string) => string) => ({
            keep: { preselected: { also: [v("v5"), v("v6")] } },
          }),
          kept: ["v1", "v2", "v5"],
        },
      ]) {
        const r = yield* relisted(h, row.choices);
        const answered = yield* send(
          h,
          answering(r.q, row.pick(r.idOf), { "filter.title": { excludes: ["v6"] } }),
        );
        expect(answered.skipped).toEqual([]);
        // v5 and v6 sit past v4, which the first listing reached.
        const next = yield* h.probeOf(r.id);
        expect(yield* walk(next, "PL", r.pl, [titled(5, 6)])).toEqual(["enough"]);
        yield* next.end(listed("PL", r.pl));
        const done = yield* h.until(r.id, (x) => x["state"]["_tag"] === "done");
        expect(linksOf(yield* h.entryTasks(r.key, r.id)).sort()).toEqual(row.kept);
        expect((yield* h.tasks().entryOf(r.key, r.idOf("v6")))!.decision).toMatchObject({
          _tag: "turned_away",
          reason: { code: "filter", params: { filter: "filter.title" } },
        });
        expect(notice(done, "kept_first")).toBeDefined();
      }
    }),
);

it.effect(
  "after a filter change, a name past where the listings before it reached waits: the walk lists on only that far",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* relisted(h);
      const answered = yield* send(h, answering(r.q, { keep: [r.idOf("v1"), "e_never_listed"] }));
      expect(answered.skipped).toEqual([]);
      const next = yield* h.probeOf(r.id);
      // At v6 it has listed as far as before, and stops looking.
      expect(yield* walk(next, "PL", r.pl, [titled(5, 6), titled(7, 8)])).toEqual(["enough"]);
      yield* next.end(listed("PL", r.pl));
      yield* h.until(r.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(r.key, r.id))).toEqual(["v1"]);
    }),
);

it.effect(
  "an answer may name entries its page doesn't show, each applied when the walk lists it: a list of entries keeps one, everything-but leaves one out, the preselection leaves one out in the place it would take, unless a filter turns it away, and also keeps one, in a place while one is left, else outside them, and Download again downloads one again; a row the list holds past the page takes what the answer says of it, whatever an earlier answer marked on it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const pl = header("PL");
      // An earlier add listed v1-v6, so their entries have ids; this one lists v1-v4.
      const seen = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const s = yield* h.probeOf(seen.id);
      yield* walk(s, "PL", pl, [titled(1, 6)]);
      yield* s.end(listed("PL", pl));
      const ids = new Map(
        (yield* h.library.entriesOf({ site: SITE, id: "PL" })).map((e) => [e.leadsTo.id, e.id]),
      );
      const v = (x: string) => ids.get(x)!;
      for (const row of [
        // v4 is listed past the page: the answer reaches its row.
        { pick: { keep: [v("v1"), v("v4")] }, kept: ["v1", "v4"] },
        // An earlier answer left v4 out: this one keeps it.
        {
          held: { left: true, unshown: true },
          pick: { keep: [v("v1"), v("v4")] },
          kept: ["v1", "v4"],
        },
        // An earlier answer kept v4 outside its places: this one leaves it
        // out in the 4th of 5, so v5 takes the 5th.
        {
          choices: { howMany: 5 },
          held: { picked: true, unshown: true, outside: true },
          pick: { keep: { preselected: { but: [v("v4")] } } },
          kept: ["v1", "v2", "v3", "v5"],
        },
        // An earlier answer named v4 to download again: this one keeps it only.
        {
          held: { picked: true, unshown: true, again: true },
          pick: { keep: [v("v1"), v("v4")] },
          kept: ["v1", "v4"],
        },
        { pick: { keep: { allBut: [v("v5")] } }, kept: ["v1", "v2", "v3", "v4", "v6"] },
        // How many 5: v1-v4 take 4 places, v5 left out the last.
        {
          choices: { howMany: 5 },
          pick: { keep: { preselected: { but: [v("v5")] } } },
          kept: ["v1", "v2", "v3", "v4"],
        },
        // Filtered out, v5 left out takes no place, so v6 has the last.
        {
          choices: { howMany: 5 },
          pick: { keep: { preselected: { but: [v("v5")] } } },
          answer: { "filter.title": { excludes: ["v5"] } },
          kept: ["v1", "v2", "v3", "v4", "v6"],
        },
        {
          choices: { howMany: 4 },
          pick: { keep: { preselected: { also: [v("v6")] } } },
          kept: ["v1", "v2", "v3", "v4", "v6"],
        },
        // How many 5: v5 also kept takes the last place, which v6 then lacks.
        {
          choices: { howMany: 5 },
          pick: { keep: { preselected: { also: [v("v5")] } } },
          kept: ["v1", "v2", "v3", "v4", "v5"],
        },
        {
          pick: { keep: { allBut: [] }, again: [v("v6")] },
          kept: ["v1", "v2", "v3", "v4", "v5", "v6"],
        },
      ]) {
        const { id, key } = yield* h.add(linkOf("PL"), {
          choices: { entries: "ask", ...row.choices },
        });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", pl, [titled(1, 4)]);
        yield* c.end(listed("PL", pl));
        const q = yield* openQuestion(h, id);
        // What an earlier answer that named v4 left on its row.
        if ("held" in row)
          yield* h.sql`UPDATE tasks_walked SET data = json_patch(data, ${JSON.stringify(row.held)})
            WHERE task = ${id} AND row = 'entry' AND entry = ${v("v4")}`;
        // Everything-but's size isn't known: the yes to any size.
        expect(
          (yield* send(h, answering(q, { ...row.pick, sizeOk: true }, row.answer))).skipped,
        ).toEqual([]);
        const next = yield* h.probeOf(id);
        yield* walk(next, "PL", pl, [titled(5, 6)]);
        yield* next.end(listed("PL", pl));
        yield* h.until(id, (x) => x["state"]["_tag"] === "done");
        const tasks = yield* h.entryTasks(key, id);
        expect(linksOf(tasks).sort()).toEqual(row.kept);
        if ("again" in row.pick) {
          const v6 = tasks.find((t) => t.link === linkOf("v6"))!;
          expect((yield* h.record(v6.id))["resolved"]["duplicates"]).toMatchObject({
            value: "again",
            layer: "task",
          });
        }
        // Kept, v4 doesn't download again unless this answer says so.
        const v4 = tasks.find((t) => t.link === linkOf("v4"));
        if ("held" in row && v4 !== undefined)
          expect((yield* h.record(v4.id))["resolved"]["duplicates"]?.["layer"]).not.toBe("task");
        if ("allBut" in (row.pick.keep as Obj) && row.kept.length === 5)
          expect((yield* h.tasks().entryOf(key, v("v5")))!.decision).toMatchObject({
            _tag: "turned_away",
            reason: { code: "not_picked" },
          });
      }
    }),
);

it.effect(
  "a draft naming entries its question doesn't show offers its Accept, which counts each it keeps as one, in the group of the profile it gives it, its count no longer known, as everything-but's naming one is not",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const a = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(a.id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, a.id);
      const [e1] = yield* listedOf(h, q);
      const draft = answering(q, {
        keep: [e1!["id"], "e_not_listed_yet", "e_nor_this"],
        profiles: [{ entries: ["e_nor_this"], profile: "builtin.audio" }],
      });
      expect((yield* acceptOf(h, draft))?.["size"]).toEqual({ count: 3, known: false });
      expect(yield* screenedOf(h, draft)).toEqual({
        byProfile: [
          { count: 2, known: false },
          { profile: "builtin.audio", count: 1, known: false },
        ],
        entries: [],
      });
      // Everything-but may keep the one it gives a profile, and leave out the one it names,
      // once listed: neither group knows its count.
      expect(
        yield* screenedOf(
          h,
          answering(q, {
            keep: { allBut: ["e_not_listed_yet"] },
            profiles: [{ entries: ["e_nor_this"], profile: "builtin.audio" }],
          }),
        ),
      ).toEqual({
        byProfile: [
          { count: 3, known: false },
          { profile: "builtin.audio", count: 0, known: false },
        ],
        entries: [],
      });
    }),
);

it.effect(
  "under a how many, the preselection edited keeps it less the entries it leaves out, each keeping its place, and with those it also keeps, which take none: its Accept counts that, the entries listed past the page fill only the places left, and naming an entry both ways is refused",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(5);
      const pl = header("PL", { total: 12 });
      const ask = (howMany: number) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask", howMany } });
          const c = yield* h.probeOf(id);
          yield* walk(c, "PL", pl, [titled(1, 10)]);
          yield* c.end(listed("PL", pl));
          const q = yield* openQuestion(h, id);
          const idOf = new Map(
            (yield* listedOf(h, q)).map((e: Rec) => [e["leadsTo"]["id"], e["id"]]),
          );
          return { id, key, q, idOf: (v: string) => idOf.get(v)! };
        });
      // How many 8, 5 shown: v2 left out keeps its place, so 3 of the rest are kept, not 4.
      const wide = yield* ask(8);
      const leftOut = answering(wide.q, { keep: { preselected: { but: [wide.idOf("v2")] } } });
      expect((yield* acceptOf(h, leftOut))?.["size"]).toEqual({ count: 7, known: true });
      expect(
        (yield* send(
          h,
          answering(wide.q, {
            keep: { preselected: { but: [wide.idOf("v2")], also: [wide.idOf("v2")] } },
          }),
        )).skipped,
      ).toMatchObject([{ code: "pick_both" }]);
      yield* send(h, leftOut);
      yield* h.until(wide.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(wide.key, wide.id)).sort()).toEqual(
        ["v1", "v3", "v4", "v5", "v6", "v7", "v8"].sort(),
      );
      // A filter set beside the answer leaves v2 out: left out too, it takes no place, so 4 of
      // the rest are kept, as its Accept counts.
      const refiltered = yield* ask(8);
      const outAndLeftOut = answering(
        refiltered.q,
        { keep: { preselected: { but: [refiltered.idOf("v2")] } } },
        { "filter.title": { excludes: ["v2"] } },
      );
      expect((yield* acceptOf(h, outAndLeftOut))?.["size"]).toEqual({ count: 8, known: true });
      yield* send(h, outAndLeftOut);
      yield* h.until(refiltered.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(refiltered.key, refiltered.id)).sort()).toEqual(
        ["v1", "v3", "v4", "v5", "v6", "v7", "v8", "v9"].sort(),
      );
      // The same over a list of 2,000 under a how many of 1,001: the size the answer asks a yes
      // for counts v2 in no place either, so it is 1,001, past the 1,000 that need one.
      const big = header("PL", { total: 2000 });
      const long = yield* h.add(linkOf("PL"), { choices: { entries: "ask", howMany: 1001 } });
      const cl = yield* h.probeOf(long.id);
      yield* walk(cl, "PL", big, [titled(1, 10)]);
      yield* cl.end(listed("PL", big));
      const ql = yield* openQuestion(h, long.id);
      const v2l = (yield* listedOf(h, ql)).find((e) => e["leadsTo"]["id"] === "v2")!["id"];
      expect(
        (yield* send(
          h,
          answering(
            ql,
            { keep: { preselected: { but: [v2l] } } },
            { "filter.title": { excludes: ["v2"] } },
          ),
        )).skipped,
      ).toMatchObject([{ code: "size_unconfirmed", params: { count: 1001 } }]);
      // How many 3 set beside the answer, 5 shown: v1 left out keeps its place, v5 also kept
      // takes none, and nothing moves up into v1's.
      const narrow = yield* ask(8);
      const edited = answering(
        narrow.q,
        { keep: { preselected: { but: [narrow.idOf("v1")], also: [narrow.idOf("v5")] } } },
        { howMany: 3 },
      );
      expect((yield* acceptOf(h, edited))?.["size"]).toEqual({ count: 3, known: true });
      yield* send(h, edited);
      yield* h.until(narrow.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(narrow.key, narrow.id)).sort()).toEqual([
        "v2",
        "v3",
        "v5",
      ]);
    }),
);

it.effect(
  "under a how many, an answer of the preselection turns away an entry its filters leave out on the page instead of leaving it undecided, and the list, fully listed, ends with no Kept the first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", howMany: 5, "filter.title": { excludes: ["v2"] } },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 6)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const v2 = (yield* listedOf(h, q)).find((e) => e["leadsTo"]["id"] === "v2")!["id"];
      yield* send(h, answering(q, {}));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(["v1", "v3", "v4", "v5", "v6"]);
      expect((yield* h.tasks().entryOf(key, v2))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "filter" },
      });
      expect(notice(done, "kept_first")).toBeUndefined();
    }),
);

it.effect(
  "under a how many, an entry another link of the paste downloads, also kept, takes no place: the preselection's entries stay kept beside it, its Accept counts them all, and a draft's screened preselection leaves it out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      yield* h.profile("small", { "quality.height": 360 });
      const { key, ids } = yield* pasted(h, [linkOf("PL"), "http://fixture.test/item/v2"], {
        howMany: 3,
      });
      const [pl, video] = ids as [string, string];
      yield* (yield* h.probeOf(video)).end(itemProbed("v2"));
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 5)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, pl);
      const idOf = new Map(
        (yield* listedOf(h, q)).map((e: Rec) => [e["leadsTo"]["id"], e["id"]] as const),
      );
      const also = answering(q, { keep: { preselected: { also: [idOf.get("v2")] } } });
      expect((yield* acceptOf(h, also))?.["size"]).toMatchObject({ count: 4 });
      const screened = yield* screenedOf(
        h,
        answering(q, {
          keep: { preselected: { also: [idOf.get("v2")] } },
          profiles: [{ entries: [idOf.get("v3")], profile: "small" }],
        }),
      );
      // The page shows v1-v3: v1 and v3 take 2 places, leaving 1 for the rest.
      expect([screened?.["preselected"], screened?.["preselectsRestUpTo"]]).toEqual([
        [idOf.get("v1"), idOf.get("v3")],
        1,
      ]);
      yield* send(h, also);
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual([
        "v1",
        "v2",
        "v3",
        "v4",
      ]);
    }),
);

it.effect(
  "under a how many, an entry another link of the paste downloads, named to download again, is kept outside the places: the entries listed later still fill the places left, as its Accept counts",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const { key, ids } = yield* pasted(h, [linkOf("PL"), "http://fixture.test/item/v2"], {
        howMany: 3,
      });
      const [pl, video] = ids as [string, string];
      yield* (yield* h.probeOf(video)).end(itemProbed("v2"));
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 5)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, pl);
      const v2 = (yield* listedOf(h, q)).find((e) => e["leadsTo"]["id"] === "v2")!["id"];
      const again = answering(q, { keep: { preselected: {} }, again: [v2] });
      expect((yield* acceptOf(h, again))?.["size"]).toMatchObject({ count: 4 });
      yield* send(h, again);
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual([
        "v1",
        "v2",
        "v3",
        "v4",
      ]);
    }),
);

it.effect(
  "Download again names kept entries, whose tasks set duplicates to again in their own layer; naming one the answer doesn't keep is refused, and so is naming a list, shown, listed past the page, or not listed by this walk yet but known from an earlier listing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const [e1, e2] = yield* listedOf(h, q);
      const refused = yield* send(h, answering(q, { keep: [e1!["id"]], again: [e2!["id"]] }));
      expect(refused.skipped).toMatchObject([
        { code: "pick_refused", params: { why: "again_not_kept" } },
      ]);
      yield* send(h, answering(q, { keep: [e1!["id"], e2!["id"]], again: [e1!["id"]] }));
      const [t1, t2] = yield* h.entryTasks(key, id);
      expect((yield* h.record(t1!.id))["resolved"]["duplicates"]).toMatchObject({
        value: "again",
        layer: "task",
      });
      expect((yield* h.record(t2!.id))["resolved"]["duplicates"]["value"]).not.toBe("again");
      // An earlier listing of PM reached the list L3; this walk lists a page
      // of 2 over v1 and the list L1, the list L2 past it, and not L3 yet.
      const pm = { site: SITE, id: "PM" };
      yield* h.library.noteList(
        pm,
        { link: linkOf("PM"), kind: "playlist", newestFirst: false },
        1,
      );
      yield* h.library.noteEntries(
        pm,
        [...titled(1, 1), listRow("L1", 2), listRow("L2", 3), listRow("L3", 4)],
        1,
        { id: "earlier listing of PM", fromTop: true },
      );
      yield* h.loadLimit(2);
      const nested = yield* h.add(linkOf("PM"), { choices: { entries: "ask" } });
      const n = yield* h.probeOf(nested.id);
      yield* walk(n, "PM", header("PM"), [[...titled(1, 1), listRow("L1", 2), listRow("L2", 3)]]);
      yield* n.end(listed("PM", header("PM")));
      const nq = yield* openQuestion(h, nested.id);
      const entryOf = new Map(
        (yield* h.library.entriesOf({ site: SITE, id: "PM" })).map((e) => [e.leadsTo.id, e.id]),
      );
      for (const list of ["L1", "L2", "L3"]) {
        const sent = yield* send(
          h,
          answering(nq, { keep: { allBut: [] }, again: [entryOf.get(list)!], sizeOk: true }),
        );
        expect({ list, skipped: sent.skipped }).toMatchObject({
          list,
          skipped: [{ code: "pick_refused", params: { why: "again_list" } }],
        });
      }
    }),
);

it.effect(
  "an answer naming entries it can't is refused, and plan over a draft naming them offers no Accept: a range past what is listed, one that counts backwards, or one on a list whose positions shift (newest first, or different at each listing, as its prompt says)",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const a = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(a.id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, a.id);
      const past = yield* send(h, answering(q, { keep: [{ from: 2, to: 5 }] }));
      expect(past.skipped).toMatchObject([
        { code: "pick_refused", params: { why: "past_listing" } },
      ]);
      const backwards = yield* send(h, answering(q, { keep: [{ from: 3, to: 1 }] }));
      expect(backwards.skipped).toMatchObject([
        { code: "pick_refused", params: { why: "range_reversed" } },
      ]);
      // Plan over a draft naming them offers no Accept, as over one it takes.
      expect(yield* acceptOf(h, answering(q, {}))).toBeDefined();
      for (const pick of [{ keep: [{ from: 2, to: 5 }] }, { keep: [{ from: 3, to: 1 }] }])
        expect(yield* acceptOf(h, answering(q, pick))).toBeUndefined();

      const b = yield* h.add(linkOf("CH-videos"), { choices: { entries: "ask" } });
      const v = yield* h.probeOf(b.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos", newestFirst: true });
      // Dated rows: the prompt says every listed entry has a date.
      yield* walk(v, "CH-videos", vh, [
        titled(1, 3).map((r, i) => ({ ...r, date: `2026-01-0${i + 1}` })),
      ]);
      yield* v.end(listed("CH-videos", vh));
      const vq = yield* openQuestion(h, b.id);
      expect([entriesPrompt(vq)["positions"], entriesPrompt(vq)["list"]["newestFirst"]]).toEqual([
        undefined,
        true,
      ]);
      expect(entriesPrompt(vq)["dated"]).toBe(true);
      const shifting = yield* send(h, answering(vq, { keep: [{ from: 1, to: 2 }] }));
      expect(shifting.skipped).toMatchObject([
        { code: "pick_refused", params: { why: "positions_change" } },
      ]);

      const m = yield* h.add(linkOf("MX"), { choices: { entries: "ask" } });
      const x = yield* h.probeOf(m.id);
      const mx = header("MX", { kind: "mix", changes: true });
      yield* walk(x, "MX", mx, [titled(1, 3)]);
      yield* x.end(listed("MX", mx));
      const xq = yield* openQuestion(h, m.id);
      expect([entriesPrompt(xq)["positions"], entriesPrompt(xq)["list"]["changes"]]).toEqual([
        undefined,
        true,
      ]);
      const mixed = yield* send(h, answering(xq, { again: [{ from: 1, to: 1 }] }));
      expect(mixed.skipped).toMatchObject([
        { code: "pick_refused", params: { why: "positions_change" } },
      ]);
    }),
);

// Bug: a Mix's card counted 461 videos while its How many said its size
// wasn't known yet: only a channel's tab took its count to the row.
it.effect(
  "a list no site counts, listed to its end, says its count on its row as its question does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const m = yield* h.add(linkOf("MX"), { choices: { entries: "ask" } });
      const x = yield* h.probeOf(m.id);
      const mx = header("MX", { kind: "mix", changes: true });
      yield* walk(x, "MX", mx, [titled(1, 3)]);
      yield* x.end(listed("MX", mx));
      const q = yield* openQuestion(h, m.id);
      expect(entriesPrompt(q)["total"]).toBe(3);
      expect((yield* h.record(m.id))["summary"]?.["list"]?.["total"]).toBe(3);
      // One batch past the page, as a channel's tab gives its rows: the
      // page's `enough` stops nothing when no row follows the batch, and
      // the count takes the rows read past the page too; where the
      // `enough` stopped the listing, the list's end is unknown, and where
      // a position filter cut it, the end listed is the filter's.
      yield* h.loadLimit(4);
      const totalOf = (id: string, ends: boolean, choices: Obj = {}) =>
        Effect.gen(function* () {
          const a = yield* h.add(linkOf(id), { choices: { entries: "ask", ...choices } });
          const p = yield* h.probeOf(a.id);
          const th = header(id, { kind: "tab" });
          expect(yield* walk(p, id, th, [titled(1, 7)], ends)).toEqual(["enough"]);
          yield* p.end(listed(id, th));
          const tq = yield* openQuestion(h, a.id);
          expect((yield* listedOf(h, tq)).length).toBe(4);
          return [
            entriesPrompt(tq)["total"],
            (yield* h.record(a.id))["summary"]?.["list"]?.["total"],
          ];
        });
      expect(yield* totalOf("TB", true)).toEqual([7, 7]);
      expect(yield* totalOf("TC", false)).toEqual([undefined, undefined]);
      expect(yield* totalOf("TD", true, { "filter.position": { max: 7 } })).toEqual([
        undefined,
        undefined,
      ]);
    }),
);

it.effect(
  "the page marks an entry the library has as had under the add's duplicates choice and of the kind and parts its task would make, and none under download again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1");
      const marksOf = (id: string) =>
        Effect.gen(function* () {
          const q = yield* openQuestion(h, id);
          const shown = yield* listedOf(h, q);
          return [entriesPrompt(q)["had"], shown.map((e) => e["had"] === true)];
        });
      const asked = (choices: Obj, list: string) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf(list), { choices: { entries: "ask", ...choices } });
          const c = yield* h.probeOf(id);
          yield* walk(c, list, header(list), [titled(1, 2)]);
          yield* c.end(listed(list, header(list)));
          return id;
        });
      const marks = (choices: Obj, list: string) => Effect.flatMap(asked(choices, list), marksOf);
      // The prompt counts them.
      const pl = yield* asked({}, "PL");
      expect(yield* marksOf(pl)).toEqual([1, [true, false]]);
      // The one it has says where its file is, and opens it, while it is there.
      const placesOf = (id: string) =>
        Effect.gen(function* () {
          const shown = yield* listedOf(h, yield* openQuestion(h, id));
          // Else no answer that holds the entry leaves the core.
          expect(strayActions(shown)).toEqual([]);
          return shown.map((e) =>
            (e["actions"] as ReadonlyArray<Rec>).map((a) => [
              a["code"],
              a["params"] === undefined ? undefined : fs.readFileSync(a["params"]["path"], "utf8"),
            ]),
          );
        });
      expect(yield* placesOf(pl)).toEqual([
        [
          ["open_file", undefined],
          ["open_with", undefined],
          ["show_folder", "v1"],
        ],
        [],
      ]);
      // Download again set while the question is open.
      yield* h.write(pl, { choices: { duplicates: "again" } });
      expect(yield* marksOf(pl)).toEqual([0, [false, false]]);
      expect(yield* marks({ duplicates: "again" }, "PM")).toEqual([0, [false, false]]);
      // Only a result of the add's kind counts: v1 is had as a video.
      const pn = yield* asked({ kind: "video" }, "PN");
      expect(yield* marksOf(pn)).toEqual([1, [true, false]]);
      yield* h.write(pn, { choices: { kind: "audio" } });
      expect(yield* marksOf(pn)).toEqual([0, [false, false]]);
      expect(yield* marks({ kind: "audio" }, "PO")).toEqual([0, [false, false]]);
      // As served, the kind is what the entry's item holds, as its listing
      // says: v1 holding only sound would make audio, which isn't had; v3,
      // had as audio only, would make a video, which isn't either.  While
      // the listing says nothing of an entry's parts, a result of any kind
      // marks it, as the item may make that kind.
      yield* deliveredBefore(h, "v3", false, "audio");
      type Holds = ReadonlyArray<"picture" | "sound"> | undefined;
      // Rows v1 and v3, each holding what its listing says, if it says.
      const rows = (v1: Holds, v3: Holds): ReadonlyArray<WalkRow> =>
        items(1, 2, (n) => (n === 1 ? "v1" : "v3")).map((r, i) => {
          const holds = i === 0 ? v1 : v3;
          return { ...r, title: r.leadsTo.id, duration: 60_000, ...(holds ? { holds } : {}) };
        });
      const served = (list: string, listing: ReadonlyArray<WalkRow>, choices: Obj = {}) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf(list), { choices: { entries: "ask", ...choices } });
          const c = yield* h.probeOf(id);
          yield* walk(c, list, header(list), [listing]);
          yield* c.end(listed(list, header(list)));
          return id;
        });
      const servedMarks = (list: string, listing: ReadonlyArray<WalkRow>) =>
        Effect.flatMap(served(list, listing), marksOf);
      const pp = yield* served("PP", rows(["sound"], ["picture", "sound"]));
      expect(yield* marksOf(pp)).toEqual([0, [false, false]]);
      expect(yield* servedMarks("PQ", rows(["picture", "sound"], ["sound"]))).toEqual([
        2,
        [true, true],
      ]);
      expect(yield* servedMarks("PR", rows(undefined, undefined))).toEqual([2, [true, true]]);
      // Its part filters narrow what it would make of: keeping only sound,
      // v3 would make audio, which is had.
      yield* h.write(pp, { choices: { "filter.media": ["audio"] } });
      expect(yield* marksOf(pp)).toEqual([1, [false, true]]);
      // An entry probe's offer says it once it ends, over what the listing
      // said: v3, listed as a video, offers only sound, which is had.
      const psId = yield* served(
        "PS",
        items(1, 1, () => "v3").map((r) => ({ ...r, holds: ["picture", "sound"] as const })),
      );
      expect(yield* marksOf(psId)).toEqual([0, [false]]);
      const [e1] = yield* listedOf(h, yield* openQuestion(h, psId));
      yield* (yield* h.probeOf(psId, e1!["id"] as string)).end(heard("v3"));
      yield* h.until(psId, (x) => entriesPrompt(x["state"]["question"])["had"] === 1);
      expect(yield* marksOf(psId)).toEqual([1, [true]]);
      // Of the parts it would take, as its task judges: v3, had as audio
      // of one sound track, offering another that the language filter
      // keeps, would make audio of that one, which isn't had; keeping the
      // first, it would make what is had.
      const puId = yield* served(
        "PU",
        items(1, 1, () => "v3").map((r) => ({ ...r, holds: ["picture", "sound"] as const })),
        { kind: "audio", "filter.language": ["de"] },
      );
      expect(yield* marksOf(puId)).toEqual([1, [true]]);
      const [u1] = yield* listedOf(h, yield* openQuestion(h, puId));
      const probed = itemProbed("v3");
      if (probed._tag !== "done") throw new Error("not done");
      // Hand-written, modeled on a video with a dubbed sound track as
      // yt-dlp lists it: a sound format per language, the original marked.
      const dubbed = {
        ...probed.value.offer,
        parts: [
          { id: "picture", kind: "picture" },
          { id: "sound", kind: "sound", language: "en", original: true },
          { id: "sound-de", kind: "sound", language: "de" },
        ],
        formats: [
          ...probed.value.offer.formats,
          { id: "a", carries: ["sound"] },
          { id: "b", carries: ["sound-de"] },
        ],
      } as Offer;
      yield* (yield* h.probeOf(puId, u1!["id"] as string)).end({
        ...probed,
        value: { ...probed.value, offer: dubbed },
      });
      yield* h.until(puId, (x) => entriesPrompt(x["state"]["question"])["had"] === 0);
      expect(yield* marksOf(puId)).toEqual([0, [false]]);
      yield* h.write(puId, { choices: { "filter.language": ["en"] } });
      yield* h.until(puId, (x) => entriesPrompt(x["state"]["question"])["had"] === 1);
      expect(yield* marksOf(puId)).toEqual([1, [true]]);
      // A kind its item can't make leaves it unmarked: v1, had as a video,
      // listed with only sound.
      const pt = yield* served("PT", rows(["sound"], undefined), { kind: "video" });
      expect(yield* marksOf(pt)).toEqual([0, [false, false]]);
    }),
);

// ---- Files old Arroxy downloaded (old-files.ts).  Its folders are made up
// here, as 0.7.4 writes its settings and its playlists' folders.

// The id of a video as YouTube's are.
const oldId = (n: number) => `aB3dE-fGh_${n}`;
// Old Arroxy, which downloads to `out`, with `files` where it put them.
const oldArroxy = (
  h: Effect.Success<typeof setup>,
  files: { readonly [file: string]: string },
  more: { readonly settings?: string; readonly playlist?: string } = {},
) => {
  const put = (file: string, text: string) => {
    const at = path.join(h.dir, file);
    fs.mkdirSync(path.dirname(at), { recursive: true });
    fs.writeFileSync(at, text);
  };
  put(
    "old-arroxy/settings.json",
    more.settings ?? JSON.stringify({ common: { defaultOutputDir: path.join(h.dir, "out") } }),
  );
  if (more.playlist !== undefined) {
    const outputDir = path.join(h.dir, more.playlist);
    const items = [{ videoId: oldId(1), title: "One" }];
    put(
      "old-arroxy/playlist-manifests.json",
      JSON.stringify({
        byGroup: { g1: { playlistGroupId: "g1", playlistTitle: "Talks", outputDir, items } },
      }),
    );
  }
  for (const [file, text] of Object.entries(files)) put(file, text);
};
// A playlist of videos with `ids`, asked which of them to download, and which
// are marked as downloaded.
const askedOf = (h: Effect.Success<typeof setup>, list: string, ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { id } = yield* h.add(linkOf(list), { choices: { entries: "ask", kind: "video" } });
    const c = yield* h.probeOf(id);
    const rows = items(1, ids.length, (n) => ids[n - 1]!);
    yield* walk(c, list, header(list), [rows.map((r) => ({ ...r, title: "T", duration: 1000 }))]);
    yield* c.end(listed(list, header(list)));
    const shown = yield* listedOf(h, yield* openQuestion(h, id));
    return shown.map((e) => e["had"] === true);
  });

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["a playlist's folder in its download folder", "out/Talks/One", {}],
  ["the folder it kept for a playlist elsewhere", "far/Talks/One", { playlist: "far/Talks" }],
  ["the system's Downloads, its settings lost", "home/Downloads/One", { settings: "{" }],
] as const)(
  "a playlist's video that old Arroxy downloaded, on no list of its, is marked as downloaded, and one it didn't isn't: in %s",
  ([, file, more]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      oldArroxy(h, { [`${file} [${oldId(1)}].mp4`]: "one" }, more);
      expect(yield* askedOf(h, "PL", [oldId(1), oldId(2)])).toEqual([true, false]);
    }),
);

it.effect(
  "a folder of old Arroxy's on a drive that gives no answer holds a playlist up two seconds in all, and its videos are marked once it answers",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const gate = { asked: yield* Deferred.make<void>(), open: yield* Deferred.make<void>() };
      h.silent.set(path.join(h.dir, "out"), gate);
      oldArroxy(h, { [`out/One [${oldId(1)}].mp4`]: "one" });
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const l = header("PL");
      yield* c.walk!.list({ site: SITE, id: "PL" }, l);
      const rows = items(1, 2, oldId).map((r) => ({ ...r, title: "T", duration: 1000 }));
      const page = yield* Effect.forkChild(c.walk!.entries([rows[0]!], "c1", [], 0));
      yield* Deferred.await(gate.asked);
      const from = yield* Clock.currentTimeMillis;
      yield* Effect.raceFirst(
        Fiber.join(page),
        Effect.forever(Effect.andThen(TestClock.adjust(100), Effect.yieldNow)),
      );
      // Nothing moves the clock from here on, so a second wait would never end.
      const waited = (yield* Clock.currentTimeMillis) - from;
      expect(waited).toBeGreaterThanOrEqual(2000);
      expect(waited).toBeLessThan(4000);
      yield* c.walk!.entries([rows[1]!], "c2", [], 0, true);
      yield* c.end(listed("PL", l));
      expect(entriesPrompt(yield* openQuestion(h, id))["had"]).toBe(0);
      yield* Deferred.succeed(gate.open, undefined);
      yield* h.until(id, (x) => entriesPrompt(x["state"]["question"])["had"] === 1);
    }),
);

it.effect(
  "a folder of old Arroxy's that wasn't there is looked in after a later start, and one looked in never again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      oldArroxy(h, { [`out/One [${oldId(1)}].mp4`]: "one" }, { playlist: "away/Talks" });
      expect(yield* askedOf(h, "PL", [oldId(1), oldId(2)])).toEqual([true, false]);
      yield* h.restart;
      oldArroxy(
        h,
        {
          [`away/Talks/Two [${oldId(2)}].mp4`]: "two",
          [`out/Three [${oldId(3)}].mp4`]: "three",
        },
        { playlist: "away/Talks" },
      );
      expect(yield* askedOf(h, "PM", [oldId(2), oldId(3)])).toEqual([true, false]);
    }),
);

it.effect(
  "old Arroxy's file marks only the video whose id its name ends with, whole and of the kind asked for, never by text that is hardly an id, and not once the person removed it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      oldArroxy(h, {
        [`out/Sound [${oldId(1)}].mp3`]: "sound",
        [`out/Clip [${oldId(2)}] [10s-20s].mp4`]: "clip",
        [`out/Empty [${oldId(3)}].mp4`]: "",
        "out/Film [1080p].mp4": "film",
        [`out/Whole [${oldId(4)}].mp4`]: "whole",
      });
      const ids = [oldId(1), oldId(2), oldId(3), "1080p", oldId(4)];
      expect(yield* askedOf(h, "PL", ids)).toEqual([false, false, false, false, true]);
      // As Remove leaves it, but for the trash, which is this computer's own.
      yield* h.sql`UPDATE library_results SET deleted = made WHERE item_id = ${oldId(4)}`;
      expect(yield* askedOf(h, "PM", [oldId(4)])).toEqual([false]);
    }),
);

it.effect(
  "a question open across a restart follows a delivery of a listed entry's item after it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const [v1] = (yield* listedOf(h, q)).map((e) => e["id"] as string);
      yield* h.restart;
      const delivering = h.hub.current();
      yield* deliveredBefore(h, "v1");
      const changes = (yield* h.hub.since(delivering))!;
      yield* changes.pipe(
        Stream.filter((x) => "change" in x && x.change.type === "task" && x.change.key === id),
        Stream.mapEffect(() => listedOf(h, q)),
        Stream.filter((es) => es.find((e) => e["id"] === v1)?.["had"] === true),
        Stream.runHead,
      );
      expect(entriesPrompt((yield* h.record(id))["state"]["question"])["had"]).toBe(1);
    }).pipe(Effect.scoped),
);

it.effect(
  "an entry an answer gives another profile is screened, and kept, under that profile's filters and kind, in a list taken last first too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("short", { "filter.duration": { max: 30_000 } });
      yield* h.profile("still", { kind: "picture" });
      for (const order of [{}, { order: "reversed" }]) {
        const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask", ...order } });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
        yield* c.end(listed("PL", header("PL")));
        const q = yield* openQuestion(h, id);
        const [, e2, e3] = yield* listedOf(h, q);
        yield* send(
          h,
          answering(q, {
            profiles: [
              { entries: [e2!["id"]], profile: "short" },
              { entries: [e3!["id"]], profile: "still" },
            ],
          }),
        );
        expect((yield* h.tasks().entryOf(key, e2!["id"]))!.decision).toMatchObject({
          _tag: "turned_away",
          reason: { code: "filter", params: { filter: "filter.duration" } },
        });
        // A binding kind is what the listing can't judge: its entry probe does.
        yield* (yield* h.probeOf(id, e3!["id"])).end(itemProbed("v3"));
        yield* h.until(id, (x) => x["state"]["_tag"] === "done");
        expect([order, (yield* h.tasks().entryOf(key, e3!["id"]))!.decision]).toMatchObject([
          order,
          { _tag: "kept", kind: "picture" },
        ]);
        // Made in the order they take their turn.
        expect(linksOf(yield* h.entryTasks(key, id))).toEqual(
          "order" in order ? ["v3", "v1"] : ["v1", "v3"],
        );
      }
    }),
);

it.effect(
  "a look-up lists its list while queued, not looked up while its question is pending, as its add reports it too, then looked up and titled by its list's header before its probe ends, not started, outside Needs you, and its answer starts it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "*": "ask" },
        facts: { lookUp: true },
      });
      const c = yield* h.probeOf(id);
      // Probing, its question pending, it isn't looked up yet: no wait, as
      // the add's report and a read show it.
      const probing = [
        ((yield* h.tasks().taskRecord(id, false, true)) as unknown as Rec)["state"]["wait"],
        (yield* h.record(id))["state"]["wait"],
      ];
      expect(probing).toEqual([undefined, undefined]);
      const pl = header("PL", { total: 160, title: "Fixture PL" });
      yield* walk(c, "PL", pl, [titled(1, 150)]);
      // Its page listed, it is looked up, named by its list, before its probe ends.
      const listing = yield* h.record(id);
      expect([listing["state"]["wait"]["_tag"], listing["summary"]?.["title"]]).toEqual([
        "looked_up",
        "Fixture PL",
      ]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const r = yield* h.record(id);
      expect([r["state"]["_tag"], r["state"]["wait"]["_tag"], r["needsPerson"]]).toEqual([
        "queued",
        "looked_up",
        false,
      ]);
      expect(r["state"]["wait"]["step"]).toBe(q["step"]);
      yield* send(h, answering(q, {}));
      // Its answer keeps the load limit's first entries of the page and
      // ends: no longer looked up.
      const after = yield* h.record(id);
      expect(after["state"]["_tag"]).toBe("done");
      expect(after["state"]["wait"]?.["_tag"]).not.toBe("looked_up");
      // The tasks its answer added are no look-ups: a failure needs a person.
      const [first] = yield* h.entryTasks(key, id);
      yield* (yield* h.probeOf(first!.id)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "it failed" } },
      });
      const f = yield* h.until(first!.id, (x) => x["state"]["_tag"] === "failed");
      expect(f["needsPerson"]).toBe(true);
    }),
);

// A paste lists a link's list at once, so its row names the list
// before anything is asked; its video alone is one action of the add away.
// Each item of an action's batch, as the front runs them, in order.
const runBatch = (h: Effect.Success<typeof setup>, a: Rec | undefined) =>
  Effect.gen(function* () {
    if (a === undefined) throw new Error("the add offers no such action");
    for (const item of a["call"]["batch"] as ReadonlyArray<Rec>)
      yield* item["ref"]["_tag"] === "task"
        ? h.tasks().writeItem(item["ref"], item["patch"], item["revision"], h.session, false)
        : h.tasks().writeAdd(item["ref"]["key"], item["patch"], item["revision"], h.session, false);
  });

const promptsOf = (q: Rec) => (q["prompts"] as ReadonlyArray<Rec>).map((p) => p["choice"]);

it.effect(
  "a pasted link naming both lists its list at once, asking nothing, names the video pasted with its own key, title, maker and length, and its add offers the video alone: Download this video looks the video up instead and downloads it, and its Add without starting adds it paused, looking the video up through that pause",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      // As the plan's Look up writes it.
      const { key, ids } = yield* pasted(h, [both], { itemOrList: "list" });
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      expect(c.walk).toBeDefined();
      const head = header("L", { total: 3, title: "Fixture L" });
      // The pasted video is the list's second entry, by the key its link names.
      const entries = titled(1, 3).map((r) =>
        r.position === 2
          ? {
              ...r,
              leadsTo: { site: "fixture", id: "x" },
              title: "Fixture x",
              catalog: { uploader: "Fixture Channel" },
              duration: 95_000,
            }
          : r,
      );
      yield* walk(c, "L", head, [entries]);
      yield* c.end(listed("L", head));
      const q = yield* openQuestion(h, id);
      expect(promptsOf(q)).not.toContain("itemOrList");
      const listedRow = yield* h.record(id);
      // Its row names the list, and which video of it was pasted, with that
      // video's own facts: its key, whose thumbnail is its picture, its
      // maker and its length.
      expect([
        listedRow["state"]["wait"]["_tag"],
        listedRow["summary"]?.["title"],
        listedRow["summary"]?.["named"],
      ]).toEqual([
        "looked_up",
        "Fixture L",
        {
          item: { site: "fixture", id: "x" },
          title: "Fixture x",
          by: "Fixture Channel",
          duration: 95_000,
        },
      ]);
      // Download all is the add's Download; its video alone is offered too.
      expect(yield* addActionOf(h, key, "accept")).toBeDefined();
      yield* runBatch(h, yield* addActionOf(h, key, "download_item"));
      const again = yield* h.probeOf(id);
      expect([again.link, again.walk]).toEqual([both, undefined]);
      yield* again.end(itemProbed("x"));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "active");
      expect(done["state"]["question"]).toBeUndefined();
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      // Nothing left to download this way.
      expect(yield* addActionOf(h, key, "download_item")).toBeUndefined();

      const later = yield* pasted(h, ["http://fixture.test/item/y?list=M"], { itemOrList: "list" });
      const m = later.ids[0]!;
      const listing = yield* h.probeOf(m);
      yield* walk(listing, "M", header("M"), [titled(1, 2)]);
      yield* listing.end(listed("M", header("M")));
      yield* openQuestion(h, m);
      yield* runBatch(h, yield* addActionOf(h, later.key, "download_item_paused"));
      // Looking the video up through the pause, it shows none.
      const lookingUp = yield* h.record(m);
      expect(lookingUp["state"]["wait"]?.["by"]).toBeUndefined();
      expect(
        lookingUp["state"]["question"]["plan"]["planned"][0]["choices"]["itemOrList"].value,
      ).toBe("item");
      const video = yield* h.probeOf(m);
      expect([video.link, video.walk, h.stopped]).toEqual([
        "http://fixture.test/item/y?list=M",
        undefined,
        expect.not.arrayContaining([stepId(video.step)]),
      ]);
      yield* video.end(itemProbed("y"));
      const lookedUp = yield* h.until(m, (x) => x["summary"]?.["title"] === "y");
      expect([lookedUp["state"]["wait"]["_tag"], lookedUp["state"]["wait"]["by"]]).toEqual([
        "paused",
        "add",
      ]);
      expect(yield* h.entryTasks(later.key, m)).toEqual([]);
    }),
);

// A row says how long its video runs, as a list's entry does: Downloads and
// the link's card have nothing else to say it with.  A list's entry added
// paused is never looked up until it is resumed, so its row has only what
// the listing said.
it.effect(
  "a video's row says how long it runs, from its look-up or, for a list's entry added paused and not yet looked up, from its listing, and a live stream's says nothing, there or among its list's entries, as its length is still to come",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id: list, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(list);
      const head = header("PL", { total: 2 });
      const more: ReadonlyArray<Partial<WalkRow>> = [
        { duration: 61_000 },
        { duration: 62_000, live: "live" },
      ];
      yield* walk(c, "PL", head, [
        items(1, 2).map((r, i) => ({ ...r, title: r.leadsTo.id, ...more[i] })),
      ]);
      yield* c.end(listed("PL", head));
      const q = yield* openQuestion(h, list);
      expect((yield* listedOf(h, q)).map((e) => e["duration"])).toEqual([61_000, undefined]);
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      yield* send(h, answering(q, { keep: [{ from: 1, to: 2 }] }));
      const entries = yield* h.entryTasks(key, list);
      expect(entries.map((t) => t.link)).toEqual([linkOf("v1"), linkOf("v2")]);
      const rows = yield* Effect.forEach(entries, (t) => h.record(t.id));
      expect(rows.map((r) => [r!["summary"]?.["title"], r!["summary"]?.["duration"]])).toEqual([
        ["v1", 61_000],
        ["v2", undefined],
      ]);

      const probed = (id: string, more: Obj): SiteEnded<Probed> => {
        const p = itemProbed(id) as { _tag: "done"; value: Probed };
        return { ...p, value: { ...p.value, offer: { ...p.value.offer, ...more } as Offer } };
      };
      const lengthOf = (id: string, more: Obj) =>
        Effect.gen(function* () {
          const { id: task } = yield* h.add(`http://fixture.test/item/${id}`);
          yield* (yield* h.probeOf(task)).end(probed(id, more));
          const r = yield* h.until(task, (x) => x["summary"]?.["title"] === id);
          return r["summary"]["duration"];
        });
      expect([
        yield* lengthOf("v", { duration: 95_000 }),
        yield* lengthOf("w", { duration: 95_000, live: "live" }),
      ]).toEqual([95_000, undefined]);
    }),
);

it.effect(
  "a pasted link naming both, switched to its video alone, adds its list's entries paused from Add the playlist without starting, listing it through that pause",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      const { key, ids } = yield* pasted(h, [both], { itemOrList: "list" });
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      const head = header("L", { total: 3, title: "Fixture L" });
      yield* walk(c, "L", head, [titled(1, 3)]);
      yield* c.end(listed("L", head));
      yield* openQuestion(h, id);
      yield* runBatch(h, yield* addActionOf(h, key, "choose_item"));
      const alone = yield* h.probeOf(id);
      yield* alone.end(itemProbed("x"));
      yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      const act = yield* addActionOf(h, key, "download_list_paused");
      // The list was counted when it was listed: no yes is asked for 3, which
      // it adds paused.
      expect(act?.["size"]).toEqual({ count: 3, known: true, paused: true });
      yield* runBatch(h, act);
      const again = yield* h.probeOf(id);
      expect(again.link).toBe(both);
      // The pause written with the switch lets its listing go on.
      expect(h.stopped).not.toContain(stepId(again.step));
      yield* walk(again, "L", head, [titled(1, 3)]);
      yield* again.end(listed("L", head));
      // Looked up again as its list, covered by the paused Download, which
      // adds its 3 entries held by that pause, and they stand for it.
      const list = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect([list["summary"]?.["title"], list["summary"]?.["list"]]).toEqual([
        "Fixture L",
        { total: 3, kind: "playlist", entryWord: "items" },
      ]);
      const entries = yield* h.entryTasks(key, id);
      expect(entries).toHaveLength(3);
      for (const e of entries)
        expect((yield* h.record(e.id))!["state"]["wait"]).toMatchObject({
          _tag: "paused",
          by: "add",
        });
    }),
);

// Bug: each link a new paste removed told every other link of the old one, so
// a paste of 400 links over one of 200 held the core for 15 s and more.
it.effect(
  "a paste over a large one tells a few changes a link, not one for each pair of links",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const links = (name: string) => Array.from({ length: 40 }, (_, i) => linkOf(`${name}${i}`));
      yield* pasted(h, links("old"));
      const before = Number(h.hub.current());
      yield* pasted(h, links("new"));
      expect(Number(h.hub.current()) - before).toBeLessThan(40 * 10);
    }),
);

// Bug: a tick, and the end of each look-up, had every other link of the paste read and sent
// again: 5,000 records for one click.
it.effect(
  "unticking a video of a paste, or its look-up's end, has the paste's list read again, which takes the video itself once unticked, and none of the paste's other videos",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL"), ...["v1", "x", "y"].map(linkOf)]);
      const [list, v1, x, y] = ids as [string, string, string, string];
      const c = yield* h.probeOf(list);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* openQuestion(h, list);
      const taken = Effect.map(
        h.tasks().addRecord(key),
        (r) => ((r!["paste"] as Rec)["lists"] as ReadonlyArray<Rec>)[0]!["takes"]["count"],
      );
      const told = (at: number) =>
        Effect.map(heardSince(h, at), (es) =>
          [list, v1, x, y].filter((id) => es.includes(`task:${id}`)),
        );
      for (const [id, item] of [
        [x, "x"],
        [y, "y"],
        [v1, "v1"],
      ] as const) {
        const at = h.hub.current();
        yield* (yield* h.probeOf(id)).end(itemProbed(item));
        yield* openQuestion(h, id);
        // An edit waits for the link's look-up to have told all it tells.
        yield* h.write(id, { ticked: true });
        expect(yield* told(at)).toEqual([list, id]);
      }
      expect(yield* taken).toBe(2);
      const at = h.hub.current();
      yield* h.write(v1, { ticked: false });
      expect(yield* told(at)).toEqual([list, v1]);
      expect(yield* taken).toBe(3);
    }),
);

// Bug: a video pasted with its podcast's playlist, taken alone, stayed typed
// as podcasts, so it was saved as sound only, among them.
it.effect(
  "a link naming a video and its list is typed as the one it leads to, each time it is switched to the other",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, ["http://fixture.test/item/x?list=L"], {
        itemOrList: "list",
      });
      const id = ids[0]!;
      const head = header("L", { total: 3, kind: "channel" });
      const asList = Effect.gen(function* () {
        const c = yield* h.probeOf(id);
        yield* walk(c, "L", head, [titled(1, 3)]);
        yield* c.end(listed("L", head));
        yield* openQuestion(h, id);
      });
      const type = Effect.map(h.record(id), (r) => r!["resolved"]["libraryType"]["value"]);
      yield* asList;
      expect(yield* type).toBe("channels");
      yield* runBatch(h, yield* addActionOf(h, key, "choose_item"));
      yield* (yield* h.probeOf(id)).end(itemProbed("x"));
      yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      expect(yield* type).toBe("general");
      yield* runBatch(h, yield* addActionOf(h, key, "choose_list"));
      yield* asList;
      expect(yield* type).toBe("channels");
    }),
);

it.effect(
  "a pasted list still listing its first page, given Add without starting, goes on listing through that pause and names its list, the entries it adds held by it; one its own pause holds, though switched to its video before, stays held",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL")]);
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      yield* runBatch(h, yield* addActionOf(h, key, "answer_paused"));
      expect(h.stopped).not.toContain(stepId(c.step));
      expect((yield* h.record(id))["state"]["wait"]?.["by"]).toBeUndefined();
      const head = header("PL", { total: 3, title: "Fixture PL" });
      yield* walk(c, "PL", head, [titled(1, 3)]);
      yield* c.end(listed("PL", head));
      const list = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(list["summary"]?.["title"]).toBe("Fixture PL");
      const entries = yield* h.entryTasks(key, id);
      expect(entries).toHaveLength(3);
      for (const e of entries)
        expect((yield* h.record(e.id))!["state"]["wait"]).toMatchObject({
          _tag: "paused",
          by: "add",
        });

      // Switched to its video, then paused on its own: Add without starting
      // leaves its own pause holding its look-up.
      const both = yield* pasted(h, ["http://fixture.test/item/z?list=N"], { itemOrList: "list" });
      const z = both.ids[0]!;
      yield* h.probeOf(z);
      yield* runBatch(h, yield* addActionOf(h, both.key, "choose_item"));
      const video = yield* h.probeOf(z);
      yield* h.write(z, { want: "paused" });
      expect(h.stopped).toContain(stepId(video.step));
      yield* runBatch(h, yield* addActionOf(h, both.key, "answer_paused"));
      expect((yield* h.record(z))!["state"]["wait"]).toMatchObject({ _tag: "paused", by: "task" });
    }),
);

it.effect(
  "a pasted link naming both whose list is still being listed, before its first page or after it, stops that listing on Download this video and looks the video up instead",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const [n, pages] of [
        [0, []],
        [1, [titled(1, 2)]],
      ] as const) {
        const both = `http://fixture.test/item/x${n}?list=L${n}`;
        const { key, ids } = yield* pasted(h, [both], { itemOrList: "list" });
        const id = ids[0]!;
        const c = yield* h.probeOf(id);
        // The list holds 5, its later pages still to come.
        if (pages.length > 0) yield* walk(c, `L${n}`, header(`L${n}`, { total: 5 }), [...pages]);
        yield* runBatch(h, yield* addActionOf(h, key, "download_item"));
        expect(h.stopped).toContain(stepId(c.step));
        const again = yield* h.probeOf(id);
        expect([again.link, again.walk]).toEqual([both, undefined]);
        yield* again.end(itemProbed(`x${n}`));
        yield* h.until(id, (x) => x["state"]["_tag"] === "active");
        expect(yield* h.entryTasks(key, id)).toEqual([]);
      }
    }),
);

it.effect(
  "a pasted link that goes for another leading to the same download leaves its tick to the one kept, so an unticked link merged with a ticked one is still downloaded",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { ids } = yield* pasted(h, [
        "http://fixture.test/item/x?list=L",
        "http://fixture.test/item/x",
      ]);
      const [both, bare] = ids as [string, string];
      const tick = (id: string, ticked: boolean) =>
        h.tasks().writeItem({ _tag: "task", id }, { ticked }, undefined, h.session, false);
      yield* tick(both, false);
      yield* (yield* h.probeOf(bare)).end(itemProbed("x"));
      yield* openQuestion(h, bare);
      yield* send(h, answering(yield* openQuestion(h, both), {}, { itemOrList: "item" }));
      yield* (yield* h.probeOf(both)).end(itemProbed("x"));
      yield* h.until(both, () => Effect.map(h.record(bare), (r) => r === undefined));
      expect((yield* h.record(both))["unticked"]).toBeUndefined();
    }),
);

// A watch page's look-up is the device's second look-up, beside the paste:
// its video's Download is what the page offers, and it ends with the
// session that plays it.
const watched = (
  h: Effect.Success<typeof setup>,
  url: string,
  session: NonNullable<Parameters<typeof pasted>[3]>,
) =>
  Effect.gen(function* () {
    const r = yield* h.tasks().add(
      {
        inputs: [{ _tag: "link", url }],
        choices: { itemOrList: "ask", "*": "ask" },
        facts: { lookUp: true, holder: "watch" },
      } as never,
      session,
    );
    if (r._tag !== "created") throw new Error(JSON.stringify(r));
    return { key: r.key, id: r.tasks[0]!.id };
  });

it.effect(
  "a watch look-up ends with the session that played it: its task and add go, another session's watch and the device's paste stay",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const mine = { ...h.session, client: "renderer", id: "s_mine" };
      const other = { ...h.session, client: "renderer", device: "d_phone", id: "s_other" };
      const paste = yield* pasted(h, [VA], {}, mine);
      const watch = yield* watched(h, VB, mine);
      const elsewhere = yield* watched(h, VB, other);
      yield* h.tasks().endWatches(mine);
      expect(yield* h.record(watch.id)).toBeUndefined();
      expect(yield* h.tasks().addRecord(watch.key)).toBeUndefined();
      expect(yield* h.record(paste.ids[0]!)).toBeDefined();
      expect(yield* h.record(elsewhere.id)).toBeDefined();
    }),
);

// The CLI's `plan --look-up` and an agent's look-up: what a link holds,
// without taking the person's paste in the window, and gone with the call.
it.effect(
  "a look-up from a client that shows no paste is its session's: the device's paste stays, a second replaces only its own session's first, and it ends with its session",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const window = { ...h.session, client: "renderer", id: "s_window" };
      const cli = { ...h.session, client: "cli", id: "s_cli" };
      const agent = { ...h.session, client: "mcp", id: "s_agent" };
      // A client the core doesn't know yet is no window either.
      const newer = { ...h.session, client: "watchface", id: "s_newer" };
      const paste = yield* pasted(h, [VA], {}, window);
      const first = yield* pasted(h, [VB], {}, cli);
      const second = yield* pasted(h, [VA], {}, cli);
      const agents = yield* pasted(h, [VB], {}, agent);
      const newers = yield* pasted(h, [VB], {}, newer);
      // The window's paste is untouched by every caller's look-up.
      expect(yield* h.record(paste.ids[0]!)).toBeDefined();
      expect((yield* h.tasks().addRecord(second.key))?.["facts"]).toMatchObject({
        lookUp: true,
        holder: "caller",
      });
      expect(yield* h.tasks().addRecord(first.key)).toBeUndefined();
      expect(yield* h.record(agents.ids[0]!)).toBeDefined();
      expect((yield* h.tasks().addRecord(newers.key))?.["facts"]).toMatchObject({
        holder: "caller",
      });
      yield* h.tasks().endWatches(cli);
      expect(yield* h.tasks().addRecord(second.key)).toBeUndefined();
      expect(yield* h.record(agents.ids[0]!)).toBeDefined();
      expect(yield* h.record(paste.ids[0]!)).toBeDefined();
    }),
);

// Bug: SQLite left a removed add whose facts a drive had damaged in the index
// that names the look-ups a session held, so every later start stopped there.
it.effect(
  "an agent's look-up whose stored facts its drive damaged can be removed, and the next start still goes on with a download under way",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(VA);
      yield* h.probeOf(id);
      const agent = { ...h.session, client: "mcp", id: "s_agent" };
      const look = yield* pasted(h, [VB], {}, agent);
      const [stored] = yield* h.sql<{ facts: string }>`
        SELECT facts FROM tasks_adds WHERE key = ${look.key}`;
      damage(h.dir, stored!.facts);
      yield* h.tasks().removeAdd(look.key, undefined, agent, false);
      expect(yield* h.tasks().addRecord(look.key)).toBeUndefined();
      yield* h.restart;
      yield* h.probeOf(id);
    }),
);

it.effect(
  "only a watch look-up's probe is for watching, and a live stream it found is played but never downloaded: its Download is refused as coming later and starts nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const session = { ...h.session, client: "renderer", id: "s_one" };
      const paste = yield* pasted(h, [VA], {}, session);
      expect((yield* h.probeOf(paste.ids[0]!)).watching).toBeUndefined();
      const watch = yield* watched(h, VB, session);
      const probe = yield* h.probeOf(watch.id);
      expect(probe.watching).toBe(true);
      const found = itemProbed("b");
      if (found._tag !== "done") throw new Error("not an offer");
      yield* probe.end({
        ...found,
        value: { ...found.value, offer: { ...found.value.offer, live: "live" } },
      });
      yield* h.until(watch.id, (x) => x["summary"]?.["title"] === "b");
      const accept = yield* addActionOf(h, watch.key, "accept");
      const refused = yield* sendAdd(h, accept);
      expect(refused.outcome).toBe("refused");
      expect(refused.skipped).toEqual([
        { code: "live_download_later", path: ["patch", "accept"], ids: [watch.id] },
      ]);
      // Still the session's look-up, so it still plays.
      const played = yield* h
        .tasks()
        .writeItem({ _tag: "task", id: watch.id }, { play: true }, undefined, session, false);
      expect(h.tasks().summarize(played, 1).playback).toBeDefined();
    }),
);

it.effect(
  "a Download that covered a watch look-up takes it from the player: it can't be played, and removing the task ends its playbacks",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const session = { ...h.session, id: "s_one" };
      const watch = yield* watched(h, VB, session);
      yield* (yield* h.probeOf(watch.id)).end(itemProbed("b"));
      yield* h.until(watch.id, (x) => x["summary"]?.["title"] === "b");
      expect(yield* h.tasks().playTaskOf(watch.id, "s_one")).toBeDefined();
      yield* sendAdd(h, yield* addActionOf(h, watch.key, "accept"));
      expect(yield* h.tasks().playTaskOf(watch.id, "s_one")).toBeUndefined();
      const other = yield* watched(h, VA, session);
      yield* h.write(other.id, { remove: true });
      expect(h.played.ended).toContain(other.id);
    }),
);

it.effect(
  "play answers the session that writes it with its paths, alone in its patch and only from a session a daemon opened",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const session = { ...h.session, id: "s_one" };
      const watch = yield* watched(h, VB, session);
      const play = (patch: TaskPatch, as: typeof session | typeof h.session, dry = false) =>
        Effect.map(
          h.tasks().writeItem({ _tag: "task", id: watch.id }, patch, undefined, as, dry),
          (out) => h.tasks().summarize(out, 1),
        );
      const ok = yield* play({ play: true }, session);
      expect(ok.playback).toMatchObject({ manifest: "/play/x/manifest.mpd" });
      expect(h.played.opened).toEqual([`s_one ${watch.id}`]);
      // Asked again at once, it says so, apart from a task it can't play.
      expect((yield* play({ play: true }, session)).skipped).toEqual([
        { code: "play_too_soon", path: ["play"], ids: [watch.id] },
      ]);
      // Beside another write, from a session with no id, or dry: nothing opens.
      expect((yield* play({ play: true, ticked: false } as TaskPatch, session)).skipped).toEqual([
        { code: "not_settable", ids: [watch.id] },
      ]);
      expect((yield* play({ play: true }, h.session)).skipped).toEqual([
        { code: "not_settable", ids: [watch.id] },
      ]);
      expect((yield* play({ play: true }, session, true)).changed).toEqual([watch.id]);
      expect(h.played.opened).toHaveLength(1);
    }),
);

it.effect(
  "a refused play says why, dry or not: another session's task, one still being looked up, one whose look-up failed, one that is a list, one a Download took, and what the playback itself refuses",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const session = { ...h.session, id: "s_one" };
      const skipped = (id: string, as: typeof session, dry: boolean) =>
        Effect.map(
          h.tasks().writeItem({ _tag: "task", id }, { play: true }, undefined, as, dry),
          (out) => h.tasks().summarize(out, 1).skipped,
        );
      const code = (id: string, c: string) => [{ code: c, path: ["play"], ids: [id] }];
      // The playback's own refusals, as it gives them.
      const watch = yield* watched(h, VB, session);
      h.played.refuse = "no_format";
      for (const dry of [false, true])
        expect(yield* skipped(watch.id, session, dry)).toEqual(code(watch.id, "play_no_format"));
      // Only a real play can find its playback not ready; a dry run previews the rest.
      h.played.refuse = "not_ready";
      expect(yield* skipped(watch.id, session, false)).toEqual(code(watch.id, "play_not_ready"));
      // What Tasks decides itself, when the playback finds no task to play.
      h.played.refuse = "not_held";
      for (const dry of [false, true]) {
        // Still being looked up: no offer yet.
        expect(yield* skipped(watch.id, session, dry)).toEqual(code(watch.id, "play_not_ready"));
        // Another session's: not its look-up.
        expect(yield* skipped(watch.id, { ...h.session, id: "s_two" }, dry)).toEqual(
          code(watch.id, "play_not_watched"),
        );
      }
      yield* (yield* h.probeOf(watch.id)).end(itemProbed("b"));
      yield* h.until(watch.id, (x) => x["summary"]?.["title"] === "b");
      yield* sendAdd(h, yield* addActionOf(h, watch.key, "accept"));
      for (const dry of [false, true])
        expect(yield* skipped(watch.id, session, dry)).toEqual(code(watch.id, "play_covered"));

      const failed = yield* watched(h, VA, session);
      yield* (yield* h.probeOf(failed.id)).end(failedTab);
      yield* h.until(failed.id, (x) => x["state"]?.["_tag"] === "failed");
      for (const dry of [false, true])
        expect(yield* skipped(failed.id, session, dry)).toEqual(
          code(failed.id, "play_lookup_failed"),
        );

      const list = yield* watched(h, "http://fixture.test/item/c", session);
      yield* (yield* h.probeOf(list.id)).end(listed("PL", header("PL", { kind: "playlist" })));
      yield* h.until(list.id, (x) => x["state"] !== undefined && x["summary"] !== undefined);
      for (const dry of [false, true])
        expect(yield* skipped(list.id, session, dry)).toEqual(code(list.id, "play_not_a_video"));
    }),
);

// A paste is one look-up add, as the plan's Look up makes it, and
// its Download is that add's `accept`, which answers every question its
// links' tasks hold, or will hold once probed or listed, as each row's own
// Download would.
const pasted = (
  h: Effect.Success<typeof setup>,
  urls: ReadonlyArray<string>,
  choices: Obj = {},
  // A paste is a window's: a caller that shows none gets a look-up of its own.
  session: typeof h.session & { readonly id?: string } = { ...h.session, client: "renderer" },
) =>
  Effect.gen(function* () {
    const r = yield* h.tasks().add(
      {
        inputs: urls.map((url) => ({ _tag: "link", url })),
        choices: { itemOrList: "ask", ...choices, "*": "ask" },
        facts: { lookUp: true },
      } as never,
      session,
    );
    if (r._tag !== "created") throw new Error(JSON.stringify(r));
    // By input: its task, or for a repeat the task its skip names.
    const of = new Map([
      ...r.tasks.map((t) => [t.i, t.id] as const),
      ...r.skipped.flatMap((s) => (s.code === "repeat" ? [[s.i, s.task] as const] : [])),
    ]);
    return { key: r.key, ids: urls.map((_, i) => of.get(i) ?? "") };
  });
// The add's action, as its record composes it, the record checked against
// the contract.
const addActionOf = (h: Effect.Success<typeof setup>, key: string, code: string) =>
  Effect.gen(function* () {
    const r = yield* h.tasks().addRecord(key);
    const d = decodeStrict(AnyRecord, r);
    if (Result.isFailure(d)) throw new Error(JSON.stringify(d.failure));
    expect(strayActions(r)).toEqual([]);
    return (r!.actions as ReadonlyArray<Rec>).find((a) => a["code"] === code);
  });
// The core stops at each change it tells of the task until a reader has read
// its record, so what the core tells of is read before it goes on.
it.effect(
  "once a paste's Download is pressed, no reader is told a question of its links is open, whether the link turns out a video or a list and whether it adds paused",
  () =>
    Effect.gen(function* () {
      for (const want of ["go", "paused"] as const)
        for (const list of [false, true]) {
          const h = yield* setup;
          const { key, ids } = yield* pasted(h, [linkOf(list ? "PL" : "v1")]);
          const id = ids[0]!;
          const title = list ? "PL" : "v1";
          const probe = yield* h.probeOf(id);
          const patch = {
            accept: { sizeOk: true },
            ...(want === "paused" ? { want } : {}),
          } as const;
          yield* h.tasks().writeAdd(key, patch, undefined, h.session, false);
          const told = yield* Queue.unbounded<Deferred.Deferred<void>>();
          // What each read showed: its title, its wait, and its question, if any.
          const seen: Array<readonly [title: unknown, wait: unknown, question: string]> = [];
          yield* Effect.forkChild(
            Effect.forever(
              Effect.gen(function* () {
                const read = yield* Queue.take(told);
                const got = yield* Effect.exit(h.record(id));
                if (Exit.isFailure(got)) seen.push([String(got.cause), "unreadable", "open"]);
                else {
                  const { wait, question } = got.value["state"];
                  const open = question?.["pending"] === true ? "pending" : "open";
                  seen.push([
                    got.value["summary"]?.["title"],
                    wait?.["_tag"],
                    question === undefined ? "none" : open,
                  ]);
                }
                yield* Deferred.succeed(read, undefined);
              }),
            ),
          );
          const { publishAll } = h.hub;
          Object.assign(h.hub, {
            publishAll: (changes: Iterable<Change>) =>
              Effect.gen(function* () {
                const all = [...changes];
                yield* publishAll(all);
                if (!all.some((c) => c.type === "task" && c.key === id)) return;
                const read = yield* Deferred.make<void>();
                yield* Queue.offer(told, read);
                yield* Deferred.await(read);
              }),
          });
          if (list) {
            const head = header("PL", { total: 2, title: "PL" });
            yield* walk(probe, "PL", head, [items(1, 2)]);
            yield* probe.end(listed("PL", head));
          } else yield* probe.end(itemProbed("v1"));
          yield* h.until(
            id,
            (x) => x["summary"]?.["title"] === title && x["state"]["question"] === undefined,
          );
          // It was read looked up and not yet answered: the moment itself.
          expect(seen.filter(([of, , q]) => of === title && q === "pending")).not.toEqual([]);
          expect(seen.filter(([, wait, q]) => wait === "question" || q === "open")).toEqual([]);
        }
    }),
);

// Every row stored of downloads and the library, but how often a person
// wrote to a task.
const storedIn = (h: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    const all: Record<string, unknown> = {};
    for (const { name } of yield* h.sql<{ name: string }>`SELECT name FROM pragma_table_list
      WHERE schema = 'main' AND type = 'table' AND (name GLOB 'tasks_*' OR name GLOB 'library_*')`)
      all[name] = (yield* h.sql.unsafe<Obj>(`SELECT * FROM ${name}`)).map((r) => {
        const { touched: _touched, ...row } = r;
        return row;
      });
    return all;
  });
// A video's question and a list's, open, each with an answer, the list's to
// add without starting, and what is stored of it once it is given.
const answered = {
  video: (h: Effect.Success<typeof setup>) =>
    Effect.gen(function* () {
      const { id, key } = yield* h.add(linkOf("v1"), { choices: { "quality.height": "ask" } });
      yield* (yield* h.probeOf(id)).end(itemProbed("v1"));
      const answer = answering(yield* openQuestion(h, id), {}, { "quality.height": 480 });
      return { id, key, answer, takes: [] };
    }),
  list: (h: Effect.Success<typeof setup>) =>
    Effect.gen(function* () {
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "quality.height": "ask" },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 3 });
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      const pick = { keep: [{ from: 2, to: 2 }] };
      const a = answering(yield* openQuestion(h, id), pick, { "quality.height": 480 });
      const answer = { ...a, patch: { ...a.patch, want: "paused" as const } };
      return { id, key, answer, takes: ["v2"] };
    }),
};
it.effect(
  "an answer whose write fails, at any of its writes, leaves nothing of it and its question open, and given again it is taken whole, the entries it ticked included",
  () =>
    Effect.gen(function* () {
      const disk = yield* theDisk;
      for (const of of [answered.video, answered.list]) {
        const h = yield* setup;
        const { id, key, answer, takes } = yield* of(h);
        const before = yield* storedIn(h);
        // Each try fails one write later, until the answer is stored, whatever
        // then fails in what follows it.
        let n = 1;
        for (; ; n++) {
          disk.fullAt(n);
          yield* Effect.exit(send(h, answer));
          disk.room();
          const open = yield* h.sql`SELECT 1 FROM tasks_questions WHERE closed IS NULL`;
          if (open.length === 0) break;
          expect(yield* storedIn(h)).toEqual(before);
        }
        expect(n).toBeGreaterThan(4);
        const r = (yield* h.record(id))!;
        expect(r["state"]["question"]).toBeUndefined();
        expect(r["resolved"]["quality.height"]).toMatchObject({ value: 480 });
        expect(linksOf(yield* h.entryTasks(key, id))).toEqual(takes);
      }
    }),
);
it.effect(
  "a paste's Download that the disk cuts short once it is taken is never said to have failed: once there is room, by itself, as the core sees the room or as Download is pressed again, the list downloads the entries that were ticked, once, and an unticked link goes",
  () =>
    Effect.gen(function* () {
      const disk = yield* theDisk;
      const h = yield* setup;
      // Each try is cut a write later, once taken every third, until none is;
      // each goes on in another of the three ways than the one before it.
      for (let n = 1, taken = 0; ; n += taken === 0 ? 1 : 3) {
        const list = `PL${n}`;
        const { key, ids } = yield* pasted(h, [linkOf(list), linkOf(`other${n}`)]);
        const [id, other] = ids as [string, string];
        const c = yield* h.probeOf(id);
        yield* walk(c, list, header(list), [titled(1, 3, (i) => `${list}-${i}`)]);
        yield* c.end(listed(list, header(list)));
        const q = yield* openQuestion(h, id);
        const save = acting(q, "save_answer");
        const pick = { keep: [(yield* listedOf(h, q))[1]!["id"]] };
        yield* send(h, { ...save, patch: { savedAnswer: { ...save.patch.savedAnswer, pick } } });
        yield* h.write(other, { ticked: false });
        const press = Effect.map(
          h.tasks().writeAdd(key, { accept: { sizeOk: true } }, undefined, h.session, false),
          (r) => [r.outcome, r.skipped],
        );
        const state = Effect.map(h.record(id), (r) => r!["state"]);
        disk.fullAt(n);
        const out = yield* Effect.exit(press);
        // Refused before it was taken, it changed nothing.
        if (Exit.isFailure(out)) {
          disk.room();
          const still = (yield* state)["question"];
          expect([still?.["pending"], still?.["savedAnswer"]?.["pick"]]).toEqual([undefined, pick]);
          continue;
        }
        expect(out.value).toEqual(["changed", []]);
        const cut = disk.isFull();
        if (cut) {
          taken++;
          yield* TestClock.adjust("1 minute");
          const { _tag, question } = yield* state;
          expect([_tag === "failed", question?.["pending"] ?? true]).toEqual([false, true]);
          // Taken for room too early: it tries once and waits on.
          yield* h.tasks().diskHasRoom;
          disk.room();
          if (taken % 3 === 0) expect(yield* press).toEqual(["changed", []]);
          else if (taken % 3 === 1) yield* TestClock.adjust("30 seconds");
          else yield* h.tasks().diskHasRoom;
        }
        // All the paste's other tasks, once the unticked link went: the entry.
        yield* h.until(id, (x) =>
          Effect.map(h.entryTasks(key, id), (o) => x["state"]["_tag"] === "done" && o.length === 1),
        );
        expect(linksOf(yield* h.entryTasks(key, id))).toEqual([`${list}-2`]);
        expect(
          yield* h.sql`SELECT 1 FROM tasks_questions WHERE task = ${id} AND answered = 1`,
        ).toHaveLength(1);
        if (cut) continue;
        expect(taken).toBeGreaterThan(5);
        break;
      }
    }),
);

// The add's Download judges what it adds by each task it covers: a task
// paused by itself adds paused under an add going, and one given Start now
// after its add's pause adds downloads that start.
it.effect(
  "a paste's Download and its figure say it adds paused when every task it covers is held, by its add's pause or its own, and not when one given Start now after the add's pause starts",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("v1")]);
      const id = ids[0]!;
      yield* (yield* h.probeOf(id)).end(itemProbed("v1"));
      yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      // The Download's size, and the paste's figure that says as it does.
      const paused = (code: string) =>
        Effect.map(addActionOf(h, key, code), (x) => x?.["size"]?.["paused"]);
      const figure = Effect.map(
        h.tasks().addRecord(key),
        (r) => (r!["paste"] as Rec)["downloads"]["paused"],
      );
      expect([yield* paused("accept"), yield* paused("answer_paused"), yield* figure]).toEqual([
        undefined,
        true,
        undefined,
      ]);
      yield* h.write(id, { want: "paused" });
      expect([yield* paused("accept"), yield* figure]).toEqual([true, true]);
      yield* h.write(id, { want: "go" });
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      expect([yield* paused("accept"), yield* figure]).toEqual([true, true]);
      yield* h.write(id, { want: "now" });
      expect([yield* paused("accept"), yield* figure]).toEqual([undefined, undefined]);
    }),
);

// Sends the add's action as composed, with `sizeOk`, the person's yes to
// a size (writes.ts, `SizeOk`), in its slot when given.
const sendAdd = (h: Effect.Success<typeof setup>, a: Rec | undefined, sizeOk?: unknown) =>
  Effect.gen(function* () {
    if (a === undefined) throw new Error("the add offers no such action");
    const item = a["call"]["batch"][0];
    const [slot] = a["slots"] as ReadonlyArray<Rec>;
    expect(slot).toEqual({ at: ["batch", 0, "patch", "accept", "sizeOk"], need: "sizeOk" });
    const patch =
      sizeOk === undefined
        ? item.patch
        : { ...item.patch, accept: { ...item.patch.accept, sizeOk } };
    return yield* h.tasks().writeAdd(item.ref.key, patch, item.revision, h.session, false);
  });
// A list's question with a choice Your defaults set to Ask every time, as
// an item's is in tasks.test: its Download starts nothing of it.
it.effect(
  "a paste's Download leaves a list's question open for the person when Your defaults set a choice it asks to Ask every time, its order, which entries, how many or an item's choice, its prompts as before, no entry added and none counted in the paste's figures; how many the Download sends itself answers how many",
  () =>
    Effect.gen(function* () {
      // A pasted list of three, its question open, under these defaults.
      const listedPaste = (defaults: Obj, choices: Obj = {}) =>
        Effect.gen(function* () {
          const h = yield* setup;
          const set = yield* h.settings.write(
            [{ ref: { _tag: "defaults" }, patch: { choices: defaults } }],
            { dryRun: false, who: h.session, at: 2_000_000 },
          );
          if (set._tag !== "done") throw new Error(JSON.stringify(set));
          const { key, ids } = yield* pasted(h, [linkOf("PL")], choices);
          const pl = ids[0]!;
          const c = yield* h.probeOf(pl);
          yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
          yield* c.end(listed("PL", header("PL")));
          return { h, key, pl, q: yield* openQuestion(h, pl) };
        });
      const asks = (q: Rec) =>
        (q["prompts"] as ReadonlyArray<Rec>).map((p) =>
          p["_tag"] === "entries" ? "entries" : p["choice"],
        );
      // Under Interactive, which entries the paste asks says how many too.
      const rows: ReadonlyArray<readonly [Obj, Obj, string]> = [
        [{ order: "ask" }, {}, "order"],
        [{ entries: "ask" }, {}, "entries"],
        [{ howMany: "ask" }, {}, "entries"],
        [{ "container.audio": "ask" }, { kind: "audio" }, "container.audio"],
      ];
      for (const [defaults, choices, asked] of rows) {
        const { h, key, pl, q } = yield* listedPaste(defaults, choices);
        expect(asks(q)).toContain(asked);
        const paste = (yield* h.tasks().addRecord(key))!["paste"] as Rec;
        expect([paste["downloads"]["count"], paste["lists"][0]["takes"]["count"]]).toEqual([0, 0]);
        expect((yield* sendAdd(h, yield* addActionOf(h, key, "accept"))).outcome).toBe("changed");
        const waiting = yield* h.until(
          pl,
          (x) => x["needsPerson"] === true || x["state"]["question"] === undefined,
        );
        expect([waiting["needsPerson"], waiting["state"]["question"]?.["prompts"]]).toEqual([
          true,
          q["prompts"],
        ]);
        expect(yield* h.entryTasks(key, pl)).toEqual([]);
      }
      // First 2, picked with the Download: it says it starts two, and the
      // list keeps its first two.
      const { h, key, pl } = yield* listedPaste({ howMany: "ask" });
      const sent = yield* h
        .tasks()
        .writeAdd(key, { accept: { howMany: 2 } }, undefined, h.session, false);
      expect(sent.notices?.find((n) => n["code"] === "paste_downloading")?.["params"]).toEqual({
        count: 2,
        known: true,
        leftOut: 0,
      });
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, pl))).toEqual(range(1, 2));
    }),
);

// Item or list set to ask on the add, as a client may send it.
it.effect(
  "a paste's Download of a link naming both, whose add asks item or list itself, leaves that question to the person; their answer of the list is followed by the list's question, which the Download accepts",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, ["http://fixture.test/item/x?list=L"]);
      const id = ids[0]!;
      const q = yield* openQuestion(h, id);
      expect(promptsOf(q)).toEqual(["itemOrList"]);
      expect((yield* sendAdd(h, yield* addActionOf(h, key, "accept"))).outcome).toBe("changed");
      const waiting = yield* h.until(
        id,
        (x) => x["needsPerson"] === true || x["state"]["question"] === undefined,
      );
      expect([waiting["needsPerson"], promptsOf(waiting["state"]["question"])]).toEqual([
        true,
        ["itemOrList"],
      ]);
      const call = structuredClone(waiting["state"]["question"]["answer"]["call"]);
      call.batch[0].patch.choices.itemOrList = "list";
      yield* runBatch(h, { call });
      const c = yield* h.probeOf(id);
      yield* walk(c, "L", header("L"), [titled(1, 2)]);
      yield* c.end(listed("L", header("L")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 2));
    }),
);

const VA = "http://fixture.test/item/a";
const VB = "http://fixture.test/item/b";

it.effect(
  "a paste's Download answers each of its links as that row's Download would: the playlist keeps the load limit's first entries with the notice that more are left, though more are listed, each video starts with no question left, and the add offers Download no more, a how many sent with it again changing nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A load limit of 3, with 5 entries listed: what a limit of 100 does with 150.
      yield* h.loadLimit(3);
      const { key, ids } = yield* pasted(h, [linkOf("PL"), VA, VB]);
      const [pl, va, vb] = ids as [string, string, string];
      const c = yield* h.probeOf(pl);
      const head = header("PL", { total: 6 });
      yield* walk(c, "PL", head, [titled(1, 5)]);
      yield* c.end(listed("PL", head));
      const q = yield* openQuestion(h, pl);
      yield* (yield* h.probeOf(va)).end(itemProbed("a"));
      yield* (yield* h.probeOf(vb)).end(itemProbed("b"));
      yield* openQuestion(h, va);
      yield* openQuestion(h, vb);
      // Its size is the playlist's Accept's and one per video.
      const listSize = (q["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "accept")![
        "size"
      ];
      const accept = yield* addActionOf(h, key, "accept");
      expect(accept?.["size"]).toEqual({ ...listSize, count: listSize["count"] + 2 });
      expect((yield* sendAdd(h, accept)).outcome).toBe("changed");
      expect(accept?.["size"]?.["count"]).toBe(5);
      const list = yield* h.record(pl);
      expect([list["state"]["_tag"], list["state"]["question"]]).toEqual(["done", undefined]);
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual(
        range(1, 3),
      );
      expect(notice(list, "kept_first")?.["params"]).toEqual({
        count: 3,
        of: 6,
        entryWord: "items",
      });
      for (const v of [va, vb]) {
        const r = yield* h.until(v, (x) => x["state"]["_tag"] === "active");
        expect([r["state"]["question"], r["needsPerson"]]).toEqual([undefined, false]);
      }
      expect(yield* addActionOf(h, key, "accept")).toBeUndefined();
      expect(yield* addActionOf(h, key, "answer_paused")).toBeUndefined();
      // A Download sent again, as a second window still showing the paste
      // would, finds nothing to answer: refused, since it started nothing.
      const again = yield* h.tasks().writeAdd(key, { accept: {} }, undefined, h.session, false);
      expect(again.skipped.map((x) => x.code)).toEqual(["no_question"]);
      expect(again.outcome).toBe("refused");
      // With a how many too: it covers nothing, so it writes nothing.
      const firstAgain = yield* h
        .tasks()
        .writeAdd(key, { accept: { howMany: 2 } }, undefined, h.session, false);
      expect([firstAgain.outcome, firstAgain.skipped.map((x) => x.code)]).toEqual([
        "refused",
        ["no_question"],
      ]);
      // Its Add without starting likewise: refused, and the downloads the
      // first Download started go on, unpaused.
      const paused = yield* h
        .tasks()
        .writeAdd(key, { accept: {}, want: "paused" }, undefined, h.session, false);
      expect([paused.outcome, paused.skipped.map((x) => x.code)]).toEqual([
        "refused",
        ["no_question"],
      ]);
      for (const v of [va, vb])
        expect((yield* h.record(v))["state"]["wait"]?.["_tag"]).not.toBe("paused");
    }),
);

it.effect(
  "a paste's Download with a how many keeps that many of each list it takes, as one call: two keeps the first two with the notice, all keeps every entry past the load limit",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      for (const [list, howMany, kept] of [
        ["PL", 2, range(1, 2)],
        ["PM", "all", range(1, 5)],
      ] as const) {
        const { key, ids } = yield* pasted(h, [linkOf(list)]);
        const c = yield* h.probeOf(ids[0]!);
        const head = header(list, { total: 5 });
        yield* walk(c, list, head, [titled(1, 5)]);
        yield* c.end(listed(list, head));
        yield* openQuestion(h, ids[0]!);
        const accept = yield* addActionOf(h, key, "accept");
        const slot = (accept!["slots"] as ReadonlyArray<Rec>).find((x) => x["need"] === "howMany");
        const call = structuredClone(accept!["call"]) as Rec;
        call["batch"][0]["patch"]["accept"][slot!["at"].at(-1)] = howMany;
        const sent = yield* h
          .tasks()
          .writeAdd(key, call["batch"][0]["patch"], undefined, h.session, false);
        expect(sent.outcome).toBe("changed");
        const r = yield* h.until(ids[0]!, (x) => x["state"]["question"] === undefined);
        expect(linksOf(yield* h.entryTasks(key, ids[0]!)).filter((l) => l.startsWith("v"))).toEqual(
          kept,
        );
        if (howMany === 2)
          expect(
            notice(
              yield* h.until(ids[0]!, (x) => notice(x, "kept_first") !== undefined),
              "kept_first",
            )?.["params"],
          ).toMatchObject({ count: 2 });
        else expect(notice(r, "kept_first")).toBeUndefined();
      }
    }),
);

it.effect(
  "a paste's Download with a how many of all counts a list of lists by the entries of the lists it holds, not by how many lists it holds: unknown until they are listed, so it asks the yes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PP")]);
      const c = yield* h.probeOf(ids[0]!);
      const head = header("PP", { total: 3 });
      yield* walk(c, "PP", head, [[listRow("PA", 1), listRow("PB", 2), listRow("PC", 3)]]);
      yield* c.end(listed("PP", head));
      yield* openQuestion(h, ids[0]!);
      const sent = yield* h
        .tasks()
        .writeAdd(key, { accept: { howMany: "all" } }, undefined, h.session, false);
      expect(sent.skipped.map((x) => [x.code, x.params])).toEqual([
        ["size_unconfirmed", { known: false, paused: false }],
      ]);
    }),
);

it.effect(
  "a paste's Download of a list of lists keeps the load limit of each list below it, and counts its size by that, not by each list's whole length, while an answer that names the lists below takes each whole",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      // Each list below lists 5 entries, `<its id in lower case><n>`.
      for (const [top, lists, by, kept] of [
        ["PP", ["PA", "PB"], "download", ["pa1", "pa2", "pb1", "pb2"]],
        [
          "PQ",
          ["PC", "PD"],
          "names",
          ["pc1", "pc2", "pc3", "pc4", "pc5", "pd1", "pd2", "pd3", "pd4", "pd5"],
        ],
      ] as const) {
        // Listed before, so Library holds their totals.
        for (const [list, total] of [
          [lists[0], 600],
          [lists[1], 500],
        ] as const)
          yield* h.library.noteList(
            { site: SITE, id: list },
            { link: linkOf(list), kind: "playlist", newestFirst: false, total },
            1,
          );
        const { key, ids } = yield* pasted(h, [linkOf(top)]);
        const c = yield* h.probeOf(ids[0]!);
        const head = header(top, { total: 2 });
        yield* walk(c, top, head, [[listRow(lists[0], 1), listRow(lists[1], 2)]]);
        yield* c.end(listed(top, head));
        const q = yield* openQuestion(h, ids[0]!);
        const entries = yield* h.library.entriesOf({ site: SITE, id: top });
        if (by === "download") {
          expect((yield* addActionOf(h, key, "accept"))?.["size"]).toMatchObject({ count: 4 });
          const sent = yield* h.tasks().writeAdd(key, { accept: {} }, undefined, h.session, false);
          expect(sent.outcome).toBe("changed");
        } else {
          const named = (yield* listedOf(h, q)).map((e) => e["id"]);
          // Whole, they ask a yes to their size, which the answer gives.
          expect((yield* send(h, answering(q, { keep: named, sizeOk: true }))).skipped).toEqual([]);
        }
        for (const [n, list] of lists.entries()) {
          const t = yield* h.probeOf(ids[0]!, entries[n]!.id);
          const below = header(list, { total: 5 });
          yield* walk(t, list, below, [items(1, 5, (i) => `${list.toLowerCase()}${i}`)]);
          yield* t.end(listed(list, below));
        }
        yield* h.until(ids[0]!, (x) => x["state"]["_tag"] === "done");
        expect([by, linksOf(yield* h.entryTasks(key, ids[0]!)).toSorted()]).toEqual([by, kept]);
      }
    }),
);

// A paste of PP, a list of the lists PA and PB, each listing 5 entries
// `pa<n>` and `pb<n>`, taken by its Download under a load limit of 2.
const downloadedListOfLists = (h: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    yield* h.loadLimit(2);
    const { key, ids } = yield* pasted(h, [linkOf("PP")]);
    const id = ids[0]!;
    const top = header("PP", { total: 2 });
    const listAll = Effect.gen(function* () {
      const c = yield* h.probeOf(id);
      yield* walk(c, "PP", top, [[listRow("PA", 1), listRow("PB", 2)]]);
      yield* c.end(listed("PP", top));
    });
    const listBelow = Effect.gen(function* () {
      const entries = yield* h.library.entriesOf({ site: SITE, id: "PP" });
      for (const [n, list] of ["PA", "PB"].entries()) {
        const t = yield* h.probeOf(id, entries[n]!.id);
        const below = header(list, { total: 5 });
        yield* walk(t, list, below, [items(1, 5, (i) => `${list.toLowerCase()}${i}`)]);
        yield* t.end(listed(list, below));
      }
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    });
    yield* listAll;
    yield* openQuestion(h, id);
    // Library knows no total of the lists below, so its size asks a yes.
    const sent = yield* h
      .tasks()
      .writeAdd(key, { accept: { sizeOk: true } }, undefined, h.session, false);
    expect(sent.outcome).toBe("changed");
    yield* listBelow;
    return { key, id, listAll, listBelow };
  });

it.effect(
  "Download the rest of the list a paste's Download took leaves each list below it at the load limit, as it leaves every other list's count",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const p = yield* downloadedListOfLists(h);
      const kept = ["pa1", "pa2", "pb1", "pb2"];
      expect(linksOf(yield* h.entryTasks(p.key, p.id)).toSorted()).toEqual(kept);
      yield* h.write(p.id, { rest: {}, retry: true });
      yield* p.listAll;
      // Each list below already keeps as many as it may, so none lists
      // again; one that does is listed, to show what it would take.
      const next = yield* Effect.raceFirst(
        Effect.as(
          h.until(p.id, (x) => x["state"]["_tag"] === "done"),
          "done" as const,
        ),
        Effect.as(h.nextStarted, "listed" as const),
      );
      if (next === "listed") yield* p.listBelow;
      expect(linksOf(yield* h.entryTasks(p.key, p.id)).toSorted()).toEqual(kept);
    }),
);

it.effect(
  "after a paste's Download of a channel's one tab, a tab a Retry finds beside it asks, and its answer naming the lists it holds takes each whole, the Download's load limit staying with the tab it took",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { key, ids } = yield* pasted(h, [linkOf("CH")], {
        "filter.tab": ["videos", "playlists"],
      });
      const id = ids[0]!;
      const ch = header("CH", { kind: "channel" });
      const tab = (name: string, i: number) =>
        listRow(`CH-${name}`, i, { listKind: "tab", tab: name, title: name });
      const videos = header("CH-videos", { kind: "tab", total: 5 });
      // The channel lists one tab, which its walk passes straight through to.
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[tab("videos", 1)]]);
      yield* c.end(listed("CH", ch));
      const [v] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const t = yield* h.probeOf(id, v!.id);
      yield* walk(t, "CH-videos", videos, [titled(1, 5)]);
      yield* t.end(listed("CH-videos", videos));
      yield* openQuestion(h, id);
      expect(
        (yield* h.tasks().writeAdd(key, { accept: { sizeOk: true } }, undefined, h.session, false))
          .outcome,
      ).toBe("changed");
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id)).toSorted()).toEqual(["v1", "v2"]);
      // Since, the channel has a tab of two playlists beside it.
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      yield* walk(again, "CH", ch, [[tab("videos", 1), tab("playlists", 2)]]);
      yield* again.end(listed("CH", ch));
      const entries = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const pl = entries.find((e) => e.leadsTo.id === "CH-playlists")!;
      const p = yield* h.probeOf(id, pl.id);
      const playlists = header("CH-playlists", { kind: "tab", total: 2 });
      yield* walk(p, "CH-playlists", playlists, [[listRow("PL1", 1), listRow("PL2", 2)]]);
      yield* p.end(listed("CH-playlists", playlists));
      const q = yield* openQuestion(h, id);
      const named = (yield* listedOf(h, q)).map((e) => e["id"]);
      expect((yield* send(h, answering(q, { keep: named, sizeOk: true }))).skipped).toEqual([]);
      const below = yield* h.library.entriesOf({ site: SITE, id: "CH-playlists" });
      for (const [n, list] of ["PL1", "PL2"].entries()) {
        const l = yield* h.probeOf(id, below[n]!.id);
        const head = header(list, { total: 5 });
        yield* walk(l, list, head, [items(1, 5, (i) => `${list.toLowerCase()}${i}`)]);
        yield* l.end(listed(list, head));
      }
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const whole = (l: string) => [1, 2, 3, 4, 5].map((i) => `${l}${i}`);
      expect(linksOf(yield* h.entryTasks(key, id)).toSorted()).toEqual([
        ...whole("pl1"),
        ...whole("pl2"),
        "v1",
        "v2",
      ]);
    }),
);

it.effect(
  "a paste's Download says Download in the core's English, and its Add without starting says so, never a question's Accept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key } = yield* pasted(h, [VA]);
      expect([
        (yield* addActionOf(h, key, "accept"))?.["message"],
        (yield* addActionOf(h, key, "answer_paused"))?.["message"],
      ]).toEqual(["Download", "Add without starting"]);
    }),
);

it.effect(
  "a pasted link that doesn't say whether it is an item or a list offers one item beside its Download, which takes a list's first entry; a link that says offers none; the paste's figures say how many of each list Download keeps, a search's one included, before it is looked up",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      // A host no rule claims: its link doesn't say.
      const unsaid = yield* pasted(h, [linkOf("PK")]);
      const one = yield* addActionOf(h, unsaid.key, "download_one");
      expect(one?.["call"]["batch"][0]["patch"]).toEqual({ accept: { howMany: 1 } });
      expect(
        (yield* addActionOf(h, unsaid.key, "download_one_paused"))?.["call"]["batch"][0]["patch"],
      ).toEqual({ accept: { howMany: 1 }, want: "paused" });
      expect(((yield* h.tasks().addRecord(unsaid.key)) as Rec)["paste"]["keeps"]).toBe(3);
      // Pressed, a link that turns out to be a list keeps its first entry.
      yield* runBatch(h, one);
      const c = yield* h.probeOf(unsaid.ids[0]!);
      const head = header("PK", { total: 5 });
      yield* walk(c, "PK", head, [titled(1, 5)]);
      yield* c.end(listed("PK", head));
      yield* h.until(unsaid.ids[0]!, (x) => x["state"]["question"] === undefined);
      expect(
        linksOf(yield* h.entryTasks(unsaid.key, unsaid.ids[0]!)).filter((l) => l.startsWith("v")),
      ).toEqual(range(1, 1));
      const said = yield* pasted(h, ["http://fixture.test/list/abc"]);
      expect(yield* addActionOf(h, said.key, "download_one")).toBeUndefined();
      const search = yield* pasted(h, ["https://www.youtube.com/results?search_query=lofi+mix"]);
      expect(((yield* h.tasks().addRecord(search.key)) as Rec)["paste"]["keeps"]).toBe(1);
    }),
);

it.effect(
  "a paste's playlist and video save their answers without answering: nothing is decided or started, each question shows what was saved in its answer and Accept, and the paste's Download counts and sends them, the playlist keeping only its saved entries and the video taking its saved choice",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL"), VB]);
      const [pl, vb] = ids as [string, string];
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, pl);
      const [e1, , e3] = yield* listedOf(h, q);
      const save = acting(q, "save_answer");
      const kept = { keep: [e1!["id"], e3!["id"]] };
      const saved = yield* send(h, {
        ...save,
        patch: { savedAnswer: { ...save.patch.savedAnswer, pick: kept } },
      });
      expect([saved.changed, saved.skipped]).toEqual([[pl], []]);
      yield* (yield* h.probeOf(vb)).end(itemProbed("b"));
      const v = yield* openQuestion(h, vb);
      const prompt = (v["prompts"] as ReadonlyArray<Rec>).find(
        (p) => p["_tag"] === "choice" && (p["options"]?.length ?? 0) > 1,
      )!;
      const value = (prompt["options"] as ReadonlyArray<Rec>).at(-1)!["value"];
      const saveV = acting(v, "save_answer");
      yield* send(h, {
        ...saveV,
        patch: {
          savedAnswer: {
            ...saveV.patch.savedAnswer,
            choices: { ...saveV.patch.savedAnswer!.choices, [prompt["choice"]]: value },
          },
        },
      });
      // Saved, not answered: still a quiet look-up, its revision unchanged,
      // no entry kept, and its question composed from what was saved.
      const after = yield* h.record(pl);
      const shown = after["state"]["question"];
      expect([after["quietLookUp"], after["revision"]]).toEqual([
        true,
        q["answer"]["call"]["batch"][0]["revision"],
      ]);
      expect(shown["savedAnswer"]["pick"]).toEqual(kept);
      expect(shown["answer"]["call"]["batch"][0]["patch"]["pick"]).toEqual(kept);
      expect(acting(shown, "accept").patch.pick).toEqual(kept);
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual([]);
      const vShown = (yield* h.record(vb))["state"]["question"];
      expect(vShown["savedAnswer"]["choices"][prompt["choice"]]).toEqual(value);
      // Two of the playlist's three, and the video.
      const accept = yield* addActionOf(h, key, "accept");
      expect(accept?.["size"]).toEqual({ count: 3, known: true });
      expect((yield* sendAdd(h, accept)).outcome).toBe("changed");
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual([
        "v1",
        "v3",
      ]);
      const video = yield* h.until(vb, (x) => x["state"]["_tag"] === "active");
      expect(video["spec"]["choices"]?.[prompt["choice"]]).toEqual(value);
    }),
);

it.effect(
  "a link's choice changed after an answer was saved on it goes with the paste's Download, changed for the first time or again, beside the one saved",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [VA, VB]);
      const [va, vb] = ids as [string, string];
      yield* (yield* h.probeOf(va)).end(itemProbed("a"));
      yield* (yield* h.probeOf(vb)).end(itemProbed("b"));
      yield* openQuestion(h, va);
      const q = yield* openQuestion(h, vb);
      const several = (q["prompts"] as ReadonlyArray<Rec>).filter(
        (p) => p["_tag"] === "choice" && (p["options"]?.length ?? 0) > 1,
      );
      const [saved, first, again] = several as [Rec, Rec, Rec];
      const valueAt = (p: Rec, at: number) => (p["options"] as ReadonlyArray<Rec>).at(at)!["value"];
      const change = (p: Rec, at: number) =>
        h.write(vb, { choices: { [p["choice"]]: valueAt(p, at) } });
      yield* change(again, 0);
      const save = acting(yield* openQuestion(h, vb), "save_answer");
      yield* send(h, {
        ...save,
        patch: {
          savedAnswer: {
            ...save.patch.savedAnswer,
            choices: { ...save.patch.savedAnswer!.choices, [saved["choice"]]: valueAt(saved, -1) },
          },
        },
      });
      yield* change(first, -1);
      yield* change(again, -1);
      yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
      const video = yield* h.until(vb, (x) => x["state"]["_tag"] === "active");
      expect(video["spec"]["choices"]).toMatchObject({
        [saved["choice"]]: valueAt(saved, -1),
        [first["choice"]]: valueAt(first, -1),
        [again["choice"]]: valueAt(again, -1),
      });
    }),
);

it.effect(
  "a paste's record counts its links, those not added, which it names (never a row removed since), those still looking up (never a failed one) and those ticked, what its Download starts, what each list gives of how many and the biggest of them, and the Download's report says what it started and how many links it left out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const VF = "http://fixture.test/item/f";
      const { key, ids } = yield* pasted(h, [linkOf("PL"), linkOf("PM"), VB, VB, VF]);
      const [pl, pm, vb, , vf] = ids as [string, string, string, string, string];
      const paste = () => Effect.map(h.tasks().addRecord(key), (r) => r!["paste"] as Rec);
      expect(yield* paste()).toMatchObject({ links: 5, notAdded: 1, lookingUp: 4, ticked: 4 });
      for (const [id, list, n] of [
        [pl, "PL", 3],
        [pm, "PM", 2],
      ] as const) {
        const c = yield* h.probeOf(id);
        yield* walk(c, list, header(list, { total: n }), [titled(1, n)]);
        yield* c.end(listed(list, header(list, { total: n })));
        yield* openQuestion(h, id);
      }
      yield* (yield* h.probeOf(vb)).end(itemProbed("b"));
      yield* openQuestion(h, vb);
      yield* (yield* h.probeOf(vf)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "x", output: "boom" } },
      });
      yield* h.until(vf, (x) => x["state"]["_tag"] === "failed");
      const figures = yield* paste();
      expect({ ...figures, lists: undefined }).toEqual({
        links: 5,
        ticked: 4,
        lookingUp: 0,
        signIn: 0,
        notAdded: 1,
        // The second VB, a repeat of the first.
        notAddedInputs: [3],
        downloads: { count: 6, known: true },
        biggest: { task: pl, count: 3 },
        // The fixture's lists are a generic site's, whose entries are items.
        word: "downloads",
        lists: undefined,
        // The load limit, as the Download keeps it of each list.
        keeps: 100,
      });
      expect(figures["lists"]).toEqual(
        expect.arrayContaining([
          { task: pl, takes: { count: 3, known: true }, of: 3, first: true },
          { task: pm, takes: { count: 2, known: true }, of: 2, first: true },
        ]),
      );
      const write = (id: string, patch: TaskPatch) =>
        h.tasks().writeItem({ _tag: "task", id }, patch, undefined, h.session, false);
      yield* write(vb, { ticked: false });
      yield* write(vf, { remove: true });
      expect(yield* paste()).toMatchObject({
        links: 5,
        notAdded: 1,
        notAddedInputs: [3],
        ticked: 2,
        downloads: { count: 5, known: true },
      });
      const report = yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
      expect(report.notices?.find((n) => n["code"] === "paste_downloading")?.["params"]).toEqual({
        count: 5,
        known: true,
        leftOut: 1,
      });
      // A list whose entries hold only files, under the video kind the
      // look-up's question asks and its Download takes: the Download turns
      // them all away, so neither the paste's figures, its Download's size
      // nor its report count them, with how many or without.
      for (const howMany of [undefined, 1]) {
        const files = yield* pasted(
          h,
          [`http://fixture.test/item/c${howMany ?? ""}`, linkOf("PD")],
          {
            kind: "video",
          },
        );
        const [vc, pd] = files.ids as [string, string];
        const c = yield* h.probeOf(pd);
        const rows = titled(1, 2).map((r) => ({
          ...r,
          holds: ["document"],
        })) as ReadonlyArray<WalkRow>;
        yield* walk(c, "PD", header("PD"), [rows]);
        yield* c.end(listed("PD", header("PD")));
        yield* openQuestion(h, pd);
        yield* (yield* h.probeOf(vc)).end(itemProbed(`c${howMany ?? ""}`));
        yield* openQuestion(h, vc);
        const figures = (yield* h.tasks().addRecord(files.key))!["paste"] as Rec;
        expect(figures["downloads"]).toEqual({ count: 1, known: true });
        expect((yield* addActionOf(h, files.key, "accept"))?.["size"]).toEqual({
          count: 1,
          known: true,
        });
        const sent = yield* h
          .tasks()
          .writeAdd(
            files.key,
            { accept: howMany === undefined ? {} : { howMany } },
            undefined,
            h.session,
            false,
          );
        expect(sent.notices?.find((n) => n["code"] === "paste_downloading")?.["params"]).toEqual({
          count: 1,
          known: true,
          leftOut: 0,
        });
        yield* h.until(pd, (x) => x["state"]["_tag"] === "done");
        // The add's tasks but the list's: the video alone, no entry.
        expect((yield* h.entryTasks(files.key, pd)).map((t) => t.id)).toEqual([vc]);
      }
    }),
);

it.effect(
  "an entry of a pasted list that another link of the paste downloads takes no place of the list's how many, so the question also preselects an entry not listed yet, the Download keeps that one, and the entry is turned away as that link's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const { key, ids } = yield* pasted(h, [linkOf("PL"), "http://fixture.test/item/v2"], {
        howMany: 3,
      });
      const [pl, video] = ids as [string, string];
      yield* (yield* h.probeOf(video)).end(itemProbed("v2"));
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 5)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, pl);
      expect(entriesPrompt(q)["preselectsRest"]).toBe(true);
      const shown = yield* listedOf(h, q);
      yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual([
        "v1",
        "v3",
        "v4",
      ]);
      expect((yield* h.tasks().entryOf(key, shown[1]!["id"]))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "pasted_as", params: { input: 1 } },
      });
    }),
);

it.effect(
  "an entry of a pasted list past its page that another link of the paste downloads is turned away as that link's by the walk, while an answer that names such an entry keeps it, and an everything-but answer keeps it wherever the walk lists it unless it names it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const first = yield* pasted(h, [linkOf("PL"), "http://fixture.test/item/v3"], {
        howMany: 3,
      });
      const [pl, video] = first.ids as [string, string];
      yield* (yield* h.probeOf(video)).end(itemProbed("v3"));
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* openQuestion(h, pl);
      yield* sendAdd(h, yield* addActionOf(h, first.key, "accept"));
      const v3 = (yield* h.library.entriesOf({ site: SITE, id: "PL" })).find(
        (e) => e.leadsTo.id === "v3",
      )!;
      expect((yield* h.tasks().entryOf(first.key, v3.id))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "pasted_as", params: { input: 1 } },
      });
      expect(linksOf(yield* h.entryTasks(first.key, pl)).filter((l) => l.startsWith("v"))).toEqual([
        "v1",
        "v2",
      ]);
      // Named by the answer, the entry is kept all the same.
      const second = yield* pasted(h, [linkOf("PM"), "http://fixture.test/item/v2"]);
      const [pm, v2] = second.ids as [string, string];
      yield* (yield* h.probeOf(v2)).end(itemProbed("v2"));
      const m = yield* h.probeOf(pm);
      yield* walk(m, "PM", header("PM"), [titled(1, 2)]);
      yield* m.end(listed("PM", header("PM")));
      const q = yield* openQuestion(h, pm);
      const shown = yield* listedOf(h, q);
      yield* send(h, answering(q, { keep: shown.map((e) => e["id"]) }));
      expect(linksOf(yield* h.entryTasks(second.key, pm)).filter((l) => l.startsWith("v"))).toEqual(
        ["v1", "v2"],
      );
      // Everything-but keeps v3, listed past its page, unless it names it.
      for (const named of [false, true]) {
        const p = yield* pasted(h, [linkOf("PN"), "http://fixture.test/item/v3"]);
        const [pn, v3i] = p.ids as [string, string];
        yield* (yield* h.probeOf(v3i)).end(itemProbed("v3"));
        const n = yield* h.probeOf(pn);
        yield* walk(n, "PN", header("PN"), [titled(1, 3)]);
        yield* n.end(listed("PN", header("PN")));
        const qn = yield* openQuestion(h, pn);
        const v3n = (yield* h.library.entriesOf({ site: SITE, id: "PN" })).find(
          (e) => e.leadsTo.id === "v3",
        )!.id;
        const answered = yield* send(
          h,
          answering(qn, { keep: { allBut: named ? [v3n] : [] }, sizeOk: true }),
        );
        expect(answered.skipped).toEqual([]);
        const more = yield* h.probeOf(pn);
        yield* walk(more, "PN", header("PN"), [titled(4, 4)]);
        yield* more.end(listed("PN", header("PN")));
        yield* h.until(pn, (x) => x["state"]["_tag"] === "done");
        expect(linksOf(yield* h.entryTasks(p.key, pn)).filter((l) => l.startsWith("v"))).toEqual(
          named ? ["v1", "v2", "v4"] : ["v1", "v2", "v3", "v4"],
        );
        expect((yield* h.tasks().entryOf(p.key, v3n))!.decision).toMatchObject(
          named ? { _tag: "turned_away", reason: { code: "not_picked" } } : { _tag: "kept" },
        );
      }
    }),
);

it.effect(
  "a link a paste's Download counted as one video that lists past 1,000 keeps the load limit's first entries and starts, with the notice that more are left; under a how many of all it starts nothing, with no yes or with the yes to the size it showed: its own question asks the person's yes to the new size in Needs you, which the add's Download no longer covers; a yes to any size (`true`, as `--yes` sends) starts it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const entries = (key: string, id: string) =>
        Effect.map(h.entryTasks(key, id), (ts) => linksOf(ts).filter((l) => l.startsWith("v")));
      {
        const { key, ids } = yield* pasted(h, [linkOf("PK"), "http://fixture.test/item/d"]);
        yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
        const c = yield* h.probeOf(ids[0]!);
        const head = header("PK", { total: 2000 });
        yield* walk(c, "PK", head, [titled(1, 3)]);
        yield* c.end(listed("PK", head));
        const r = yield* h.until(ids[0]!, (x) => notice(x, "kept_first") !== undefined);
        expect([r["state"]["question"], r["needsPerson"]]).toEqual([undefined, false]);
        expect(yield* entries(key, ids[0]!)).toEqual(range(1, 2));
      }
      for (const [list, video, yes] of [
        ["PL", VA, undefined],
        ["PM", VB, "seen"],
        ["PN", "http://fixture.test/item/c", true],
      ] as const) {
        const { key, ids } = yield* pasted(h, [linkOf(list), video], { howMany: "all" });
        const [pl] = ids as [string, string];
        // Not probed yet, its link names an item, as a site's page may.
        const accept = yield* addActionOf(h, key, "accept");
        expect(accept?.["size"]).toEqual({ count: 2, known: true });
        yield* sendAdd(h, accept, yes === "seen" ? accept!["size"] : yes);
        const c = yield* h.probeOf(pl);
        const head = header(list, { total: 2000 });
        yield* walk(c, list, head, [titled(1, 3)]);
        yield* c.end(listed(list, head));
        if (yes === true) {
          const r = yield* h.until(pl, (x) => x["state"]["question"] === undefined);
          expect([r["state"]["_tag"], r["needsPerson"]]).toEqual(["active", false]);
          expect(yield* entries(key, pl)).toEqual(range(1, 3));
          continue;
        }
        const q = yield* openQuestion(h, pl);
        expect(sizeOf(q, "accept")).toEqual({ count: 2000, known: false, ask: true });
        const r = yield* h.record(pl);
        expect([r["state"]["wait"]["_tag"], r["needsPerson"]]).toEqual(["question", true]);
        expect(yield* entries(key, pl)).toEqual([]);
        expect(yield* addActionOf(h, key, "accept")).toBeUndefined();
        // Its own Accept, given the yes to that size, keeps every listed entry.
        const own = acting(q, "accept");
        const pick: Obj = { ...own.patch.pick, sizeOk: sizeOf(q, "accept") };
        expect((yield* send(h, { ...own, patch: { ...own.patch, pick } })).changed).toEqual([pl]);
        expect(yield* entries(key, pl)).toEqual(range(1, 3));
      }
    }),
);

it.effect(
  "List all lists to the end, filling in nothing past the last List more, and offers no List more while it lists, a List more sent then not cutting it short; Stop listing keeps every listed entry shown and lists no further until List more, which then asks a page past what is listed, even when a List more stopped short asked for more; with no question open, a look is skipped",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // No titles: an entry the question fills in shows as probing.
      expect(yield* walk(c, "PL", pl, [items(1, 3)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const probingOf = (q: Rec) =>
        Effect.map(listedOf(h, q), (es) => es.map((e) => [e["position"], e["probing"]]));
      expect(yield* probingOf(yield* openQuestion(h, id))).toEqual([
        [1, true],
        [2, true],
      ]);
      const first = yield* openQuestion(h, id);
      yield* send(h, acting(first, "list_all"));
      const all = yield* h.probeOf(id);
      expect(yield* walk(all, "PL", pl, [items(4, 6)])).toEqual(["more"]);
      const listing = yield* openQuestion(h, id);
      expect(yield* probingOf(listing)).toEqual([
        [1, true],
        [2, true],
        [3, false],
        [4, false],
        [5, false],
        [6, false],
      ]);
      expect(codesOf(listing)).toContain("stop_listing");
      expect(codesOf(listing)).not.toContain("list_all");
      expect(codesOf(listing)).not.toContain("list_more");
      // A List more read before List all, as another client may send it.
      yield* send(h, acting(first, "list_more"));
      expect(yield* walk(all, "PL", pl, [items(7, 7)])).toEqual(["more"]);
      yield* send(h, acting(yield* openQuestion(h, id), "stop_listing"));
      // The batch listed as it stops shows too; nothing more is listed.
      expect(yield* walk(all, "PL", pl, [items(8, 8)])).toEqual(["enough"]);
      yield* all.end(listed("PL", pl));
      const stopped = yield* openQuestion(h, id);
      expect((yield* listedOf(h, stopped)).length).toBe(8);
      expect(entriesPrompt(stopped)["listing"]).toBeUndefined();
      expect(codesOf(stopped)).toEqual(expect.arrayContaining(["list_more", "list_all"]));
      expect(codesOf(stopped)).not.toContain("stop_listing");
      // List more lists on to a page past what is listed, filling it in.
      expect(acting(stopped, "list_more").patch).toEqual({ list: { to: 10 } });
      yield* send(h, acting(stopped, "list_more"));
      const more = yield* h.probeOf(id);
      expect(yield* walk(more, "PL", pl, [items(9, 11)])).toEqual(["enough"]);
      expect((yield* probingOf(yield* openQuestion(h, id))).slice(8)).toEqual([
        [9, true],
        [10, true],
      ]);
      yield* more.end(listed("PL", pl));
      // The listing read 11 for a page shown to 10: the next asks a page
      // past what the page shows, not past what was read.
      expect(acting(yield* openQuestion(h, id), "list_more").patch).toEqual({ list: { to: 12 } });
      // A List more stopped short of what it asked for: the next asks a
      // page past what is shown, not past what the stopped one asked.
      yield* send(h, acting(yield* openQuestion(h, id), "list_more"));
      const short = yield* h.probeOf(id);
      expect(yield* walk(short, "PL", pl, [[]])).toEqual(["more"]);
      yield* send(h, acting(yield* openQuestion(h, id), "stop_listing"));
      expect(yield* walk(short, "PL", pl, [[]])).toEqual(["enough"]);
      yield* short.end(listed("PL", pl));
      expect(acting(yield* openQuestion(h, id), "list_more").patch).toEqual({ list: { to: 13 } });
      yield* send(h, answering(yield* openQuestion(h, id), { keep: [{ from: 1, to: 1 }] }));
      const w = yield* send(h, {
        ref: { _tag: "task", id },
        revision: undefined,
        patch: { list: "all" },
      });
      expect(w.skipped.map((x) => x.code)).toEqual(["no_question"]);
    }),
);

it.effect(
  "a page past the question's first that fails stops its listing and keeps what is listed: the question shows why, and List again lists on from where it stopped, and after a List all's page fails, List more lists a page past what is listed, not to the end; a first page that fails, part of it listed, fails the task, and a look waits for it as an answer does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 150)]);
      yield* c.end(listed("PL", pl));
      yield* send(h, {
        ...acting(yield* openQuestion(h, id), "list_more"),
        patch: { list: { to: 200 } },
      });
      const next = yield* h.probeOf(id);
      const failure: Failed = {
        code: "engine_error",
        params: { engine: "fake", output: "the page failed" },
      };
      yield* next.end({ _tag: "failed", failure });
      const q = yield* h.until(
        id,
        (x) => entriesPrompt(x["state"]["question"])["failed"] !== undefined,
      );
      expect(q["state"]["_tag"]).not.toBe("failed");
      const p = entriesPrompt(q["state"]["question"]);
      expect([p["failed"], p["listed"]["count"], p["listing"]]).toEqual([failure, 150, undefined]);
      const again = acting(q["state"]["question"], "list_again");
      expect(again.patch).toEqual({ list: { to: 200 } });
      yield* send(h, again);
      const retried = yield* h.probeOf(id);
      expect(retried.walk?.cursor).toBe("c1");
      yield* walk(retried, "PL", pl, [titled(151, 250)]);
      const after = entriesPrompt(yield* openQuestion(h, id));
      expect([after["failed"], after["listed"]["count"]]).toEqual([undefined, 200]);
      yield* retried.end(listed("PL", pl));
      yield* send(h, acting(yield* openQuestion(h, id), "list_all"));
      const all = yield* h.probeOf(id);
      expect(yield* walk(all, "PL", pl, [titled(251, 260)])).toEqual(["more"]);
      yield* all.end({ _tag: "failed", failure });
      const allFailed = yield* h.until(
        id,
        (x) => entriesPrompt(x["state"]["question"])["failed"] !== undefined,
      );
      const more = acting(allFailed["state"]["question"], "list_more");
      const to = (more.patch as { list: { to: number } }).list.to;
      yield* send(h, more);
      const listsMore = yield* h.probeOf(id);
      expect(yield* walk(listsMore, "PL", pl, [titled(261, to + 1)])).toEqual(["enough"]);

      const other = yield* h.add(linkOf("PM"), { choices: { entries: "ask" } });
      const pm = header("PM");
      const f = yield* h.probeOf(other.id);
      expect(yield* walk(f, "PM", pm, [titled(1, 50)])).toEqual(["more"]);
      const early = yield* send(h, {
        ref: { _tag: "task", id: other.id },
        revision: undefined,
        patch: { list: "all" },
      });
      expect(early.skipped.map((x) => x.code)).toEqual(["question_pending"]);
      yield* f.end({ _tag: "failed", failure });
      const failed = yield* h.until(other.id, (x) => x["state"]["_tag"] === "failed");
      expect(failed["state"]["failure"]).toMatchObject(failure);
    }),
);

it.effect(
  "a new version of a downloader tries again what kept failing on it in a playlist, but not in one cancelled since",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const failure = {
        code: "kept_failing",
        params: { site: SITE, tool: "fake", times: 5, others: true, version: "1" },
      } as const;
      // A playlist whose first video kept failing, its second going on.
      const failedIn = (list: string, from: number) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf(list));
          const c = yield* h.probeOf(id);
          yield* walk(c, list, header(list), [items(from, from + 1)]);
          yield* c.end(listed(list, header(list)));
          const [first, second] = (yield* h.entryTasks(key, id)).filter((t) => t.id !== id);
          yield* (yield* h.probeOf(first!.id)).end({ _tag: "failed", failure });
          yield* h.until(first!.id, (r) => r["state"]["_tag"] === "failed");
          return { video: first!.id, other: second!.id };
        });
      const goes = yield* failedIn("PL", 1);
      const cancelled = yield* failedIn("PM", 11);
      yield* TestClock.adjust("1 second");
      yield* h.write(cancelled.other, { want: "cancelled" });
      yield* h.until(cancelled.other, (r) => r["state"]["_tag"] === "cancelled");
      h.toolVersion.now = "2";
      yield* h.tasks().downloaderMayBeNewer;
      yield* h.until(goes.video, (r) => r["state"]["_tag"] !== "failed");
      expect((yield* h.record(cancelled.video))["state"]["_tag"]).toBe("failed");
    }),
);

it.effect(
  "a which-entries page of a newest-first list stops at a date bound and lists no further, a Retry before the answer listing its page again; once answered the list ends there",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL", { newestFirst: true });
      const c = yield* h.probeOf(id);
      const dated = (from: number, to: number, date: string) =>
        titled(from, to).map((r) => ({ ...r, date }));
      expect(
        yield* walk(c, "PL", pl, [[...dated(1, 3, "2026-07-01"), ...dated(4, 20, "2025-01-01")]]),
      ).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const q0 = yield* openQuestion(h, id);
      // The page shows what the date filter would leave out, up to the bound.
      const page = (rows: ReadonlyArray<Rec>) =>
        rows.map((e: Rec) => [e["position"], e["out"]?.["params"]?.["filter"] ?? null]);
      const bounded = [
        [1, null],
        [2, null],
        [3, null],
        ...[4, 5, 6, 7, 8].map((n) => [n, "filter.date"]),
      ];
      expect(page(yield* listedOf(h, q0))).toEqual(bounded);
      expect(entriesPrompt(q0)["more"]).toBe(false);
      expect(codesOf(q0)).not.toContain("list_more");
      // A new epoch's question shows its page again, bound afresh.
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      yield* walk(again, "PL", pl, [[...dated(1, 3, "2026-07-01"), ...dated(4, 20, "2025-01-01")]]);
      yield* again.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      expect(page(yield* listedOf(h, q))).toEqual(bounded);
      yield* send(h, answering(q, {}));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "kept_first")).toBeUndefined();
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v3"]);
    }),
);

// Each listed entry as the chooser marks it: its item, the filter that
// would leave it out, and whether the preselection ticks it.
const marks = (rows: ReadonlyArray<Rec>) =>
  rows.map((e) => [
    e["leadsTo"]["id"],
    e["out"]?.["params"]?.["filter"] ?? null,
    e["preselected"] === true,
  ]);

it.effect(
  "a channel whose question asks its tab filter asks on its own page, even over one tab: the answer's tabs turn that tab away",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { entries: "ask", "filter.tab": "ask" },
      });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const q = yield* openQuestion(h, id);
      expect(q["step"]).toBe(`${id}.1.screen`);
      expect(marks(yield* listedOf(h, q))).toEqual([["CH-videos", null, true]]);
      yield* send(h, answering(q, { sizeOk: true }, { "filter.tab": ["shorts"] }));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      expect((yield* h.tasks().entryOf(key, videos!.id))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "filter", params: { filter: "filter.tab" } },
      });
      expect(yield* h.entryTasks(key, id)).toEqual([]);
    }),
);

it.effect(
  "an answer that keeps none of a how-many page, as Discard after an answer sends, keeps nothing past it either: the walk ends there",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 5 });
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, id), { keep: "none" }));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual([]);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    }),
);

// Bug: Download the rest of a list whose add was added without starting
// waited behind the add's pause, so nothing listed though the person asked
// for the rest, and the list's task stayed a row of its own beside its add.
it.effect(
  "Download the rest of a list its add's pause holds, its size saying it adds them paused, lists the rest at once, the entries it adds held by that pause, and the list's task ends again; its Retry walks it again through the pause; the list's task shows no pause while either lists; a pause written after either holds the walk",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      // What it lists waits paused, so its size says so (`Size.paused`).
      const take = (
        notice(yield* h.record(id), "kept_first")!["actions"] as ReadonlyArray<Rec>
      )[0]!;
      expect(take["size"]).toMatchObject({ paused: true });
      yield* h.write(id, { rest: { sizeOk: true }, retry: true });
      const rest = yield* h.probeOf(id, undefined, 2);
      expect((yield* h.record(id))!["state"]["wait"]).toBeUndefined();
      yield* walk(rest, "PL", pl, [titled(4, 4)]);
      yield* rest.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const entries = yield* h.entryTasks(key, id);
      expect(linksOf(entries)).toEqual(range(1, 4));
      const v4 = entries.find((t) => t.link === linkOf("v4"))!;
      expect((yield* h.record(v4.id))!["state"]).toMatchObject({
        _tag: "queued",
        wait: { _tag: "paused", by: "add" },
      });
      // A Retry of the ended list, as Look through it again sends, lists through the
      // pause too, the entries it adds still held.
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id, undefined, 3);
      expect((yield* h.record(id))!["state"]["wait"]).toBeUndefined();
      yield* walk(again, "PL", pl, [titled(1, 4)]);
      yield* again.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      // A pause written after Download the rest holds its walk until resumed.
      yield* h.tasks().writeAdd(key, { want: "go" }, undefined, h.session, false);
      yield* h.write(id, { rest: { sizeOk: true }, retry: true });
      yield* h.tasks().writeAdd(key, { want: "paused" }, undefined, h.session, false);
      expect((yield* h.record(id))!["state"]).toMatchObject({
        wait: { _tag: "paused", by: "add" },
      });
      yield* h.tasks().writeAdd(key, { want: "go" }, undefined, h.session, false);
      yield* h.probeOf(id, undefined, 4);
    }),
);

// Bug: a list answered "Add without starting", its task paused by the
// answer, sent Download the rest and listed nothing until Resume.
it.effect(
  "Download the rest of a list its question's Add without starting paused lists the rest through that pause, the entries it adds held by it, until a Pause of a set that names it holds it too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // 120 rows: the listing stops at row 100.
      yield* walk(c, "PL", pl, [titled(1, 120)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      // Two kept, as a person's `answer --keep 1-3 --paused` keeps a few.
      const paused = acting(q, "answer_paused");
      yield* send(h, {
        ...paused,
        patch: { ...paused.patch, pick: { ...paused.patch.pick, keep: [{ from: 1, to: 2 }] } },
      });
      const answered = yield* h.until(id, (x) => notice(x, "kept_first") !== undefined);
      expect(answered["state"]).toMatchObject({ wait: { _tag: "paused", by: "task" } });
      const [rest] = notice(answered, "kept_first")!["actions"] as ReadonlyArray<Rec>;
      // Of no revision: the Pause between its two sends moves the list's.
      const take = { ...itemOf(rest!), revision: undefined };
      const downloadTheRest = send(h, {
        ...take,
        patch: {
          ...take.patch,
          rest: { ...(take.patch["rest"] as Obj), sizeOk: true },
        } as TaskPatch,
      });
      yield* downloadTheRest;
      yield* h.probeOf(id);
      expect((yield* h.record(id))["state"]["wait"]).toBeUndefined();
      yield* h
        .tasks()
        .writeItem(
          { _tag: "task", where: { ids: [id] } },
          { want: "paused" },
          undefined,
          h.session,
          false,
        );
      expect((yield* h.record(id))["state"]).toMatchObject({
        wait: { _tag: "paused", by: "task" },
      });
      yield* downloadTheRest;
      // It lists on from where it stopped, and the entries it adds wait.
      const more = yield* h.probeOf(id);
      expect(more.walk?.cursor).toBe("c1");
      yield* more.end(listed("PL", pl));
      yield* h.until(id, (x) => notice(x, "kept_first") === undefined);
      const last = (yield* h.entryTasks(key, id)).at(-1)!;
      expect(last.link).toBe(linkOf("v120"));
      expect((yield* h.record(last.id))!["state"]).toMatchObject({
        wait: { _tag: "paused", by: "task" },
      });
    }),
);

it.effect(
  "a how-many answer on a list Download the rest lifted keeps that many of it again: the answer's number, not the rest's all",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(id, { rest: { sizeOk: true }, retry: true });
      const rest = yield* h.probeOf(id, undefined, 2);
      yield* walk(rest, "PL", pl, [titled(4, 4)]);
      yield* rest.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 4));
      // Asked how many on a Retry, the person answers 5: one more.
      yield* h.write(id, { choices: { howMany: "ask" }, retry: true });
      const again = yield* h.probeOf(id, undefined, 3);
      yield* walk(again, "PL", pl, [titled(1, 10)]);
      yield* again.end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, id), { howMany: 5 }));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 5));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    }),
);

it.effect(
  "a how-many answer that also clears the list's choices sets its number on the cleared layer: the clear's other choices go, the answer's how many stays",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { howMany: "ask", duplicates: "skip_ever_had" },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 5 });
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      const a = answering(yield* openQuestion(h, id), { howMany: 2 });
      yield* send(h, { ...a, patch: { ...a.patch, choices: null } });
      expect((yield* h.record(id))["spec"]["choices"]).toEqual({ howMany: 2 });
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 2));
    }),
);

it.effect(
  "an answer that clears its layer or unsets a filter with nothing beneath counts, before it is sent, the entries it keeps once sent, and a clear of a layer holding item or list alone answers the walk all the same",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("asks", { entries: "ask" });
      const asked = (choices: Obj) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf("PL"), { profile: "asks", choices });
          const c = yield* h.probeOf(id);
          yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
          yield* c.end(listed("PL", header("PL")));
          return { id, key, q: yield* openQuestion(h, id) };
        });
      const { id, key, q } = yield* asked({ "filter.title": { excludes: ["v2"] } });
      const all = (choices: Obj | null) => {
        const a = answering(q, { keep: { allBut: [] } });
        return { ...a, patch: { ...a.patch, choices } as TaskPatch };
      };
      expect((yield* acceptOf(h, all({})))?.["size"]).toEqual({ count: 2, known: true });
      for (const choices of [null, { "filter.title": null }]) {
        expect((yield* acceptOf(h, all(choices)))?.["size"]).toEqual({ count: 3, known: true });
        expect((yield* screenedOf(h, all(choices)))?.["byProfile"]).toEqual([
          { count: 3, known: true },
        ]);
      }
      expect((yield* send(h, all(null))).skipped).toEqual([]);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 3));
      // The layer held item or list alone: its clear keeps the preselection.
      const lone = yield* asked({ itemOrList: "list" });
      const a = answering(lone.q, {});
      yield* send(h, { ...a, patch: { ...a.patch, pick: {}, choices: null } });
      yield* h.until(lone.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(lone.key, lone.id))).toEqual(range(1, 3));
    }),
);

it.effect(
  "a which-entries answer whose choices unset the entries question it answers, alone or with the rest of its layer, is that question's answer: everything-but takes the list whole, and named entries are all it keeps",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const pl = header("PL");
      for (const row of [
        { choices: { entries: null }, keep: "all", kept: range(1, 6) },
        { choices: null, keep: "all", kept: range(1, 6) },
        { choices: { entries: null }, keep: "named", kept: ["v1", "v3"] },
      ]) {
        const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", pl, [titled(1, 4)]);
        yield* c.end(listed("PL", pl));
        const q = yield* openQuestion(h, id);
        const [e1, , e3] = yield* listedOf(h, q);
        const keep = row.keep === "all" ? { allBut: [] } : [e1!["id"], e3!["id"]];
        const a = answering(q, { keep, sizeOk: true });
        expect(
          (yield* send(h, { ...a, patch: { ...a.patch, choices: row.choices } })).skipped,
        ).toEqual([]);
        if (row.keep === "all") {
          // The whole page at once, past the load limit, then the rest.
          expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(range(1, 4));
          const next = yield* h.probeOf(id);
          yield* walk(next, "PL", pl, [titled(5, 6)]);
          yield* next.end(listed("PL", pl));
        }
        yield* h.until(id, (x) => x["state"]["_tag"] === "done");
        expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(row.kept);
      }
    }),
);

it.effect(
  "a how-many answer on a Retry that sets or unsets a filter its walk read before screens the entries listed after it as the answer leaves it: by the answer's value, by no filter with nothing beneath, by the profile's beneath a clear, on the add's layer or a list task's own",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      yield* h.profile("v5-out", { "filter.title": { excludes: ["v5"] } });
      const v6out = { "filter.title": { excludes: ["v6"] } };
      for (const row of [
        { answer: { "filter.title": null }, kept: range(1, 6) },
        { answer: null, kept: range(1, 6) },
        { profile: "v5-out", answer: null, kept: ["v1", "v2", "v3", "v4", "v6", "v7"] },
        {
          answer: { "filter.title": { excludes: ["v5"] } },
          kept: ["v1", "v2", "v3", "v4", "v6", "v7"],
        },
        // Two inputs: the filter and the clear are on the list task's own layer.
        { inputs: [linkOf("PL"), linkOf("v9")], answer: null, kept: range(1, 6) },
      ]) {
        const r = yield* h.tasks().add(
          {
            inputs: (row.inputs ?? [linkOf("PL")]).map((url) => ({ _tag: "link", url })),
            again: true,
            ...(row.profile === undefined ? {} : { profile: row.profile }),
          } as never,
          h.session,
        );
        if (r._tag !== "created") throw new Error(JSON.stringify(r));
        const { key } = r;
        const id = r.tasks[0]!.id;
        yield* h.write(id, { choices: v6out });
        const pl = header("PL");
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", pl, [titled(1, 3)]);
        yield* c.end(listed("PL", pl));
        yield* h.until(id, (x) => x["state"]["_tag"] === "done");
        yield* h.write(id, { choices: { howMany: "ask" }, retry: true });
        const again = yield* h.probeOf(id, undefined, 2);
        yield* walk(again, "PL", pl, [titled(1, 4)]);
        yield* again.end(listed("PL", pl));
        const a = answering(yield* openQuestion(h, id), { howMany: 6 });
        yield* send(h, { ...a, patch: { ...a.patch, choices: row.answer } });
        // The entries past the page are screened after the answer.
        const rest = yield* h.probeOf(id, undefined, 2);
        yield* walk(rest, "PL", pl, [titled(5, 8)]);
        yield* rest.end(listed("PL", pl));
        yield* h.until(id, (x) => x["state"]["_tag"] === "done");
        const entries = (yield* h.entryTasks(key, id)).filter((t) => t.link !== linkOf("v9"));
        expect(linksOf(entries).sort()).toEqual(row.kept);
      }
    }),
);

it.effect(
  "a pick whose probe still runs is pending until it ends, the filters winning, and survives a Retry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.date": { after: "2026-06-01" } },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      // The listing shows no dates: each shown entry is probed for the filter.
      yield* walk(c, "PL", pl, [titled(1, 2)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const [e1, e2] = yield* listedOf(h, q);
      expect([e1!["probing"], e2!["probing"]]).toEqual([true, true]);
      const p1 = yield* h.probeOf(id, e1!["id"]);
      yield* h.probeOf(id, e2!["id"]);
      yield* send(h, answering(q, { keep: [e1!["id"], e2!["id"]] }));
      // Both picked; neither has a task while its probe runs.
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      expect(yield* h.tasks().entryOf(key, e1!["id"])).toBeUndefined();
      // The filter wins over the pick.
      yield* p1.end(itemProbed("v1", { date: "2026-01-01" }));
      const probing = (x: Rec) =>
        (x["steps"] as ReadonlyArray<Rec>).filter((s) => s["kind"] === "entry_probe").length;
      yield* h.until(id, (x) => probing(x) === 1);
      expect((yield* h.tasks().entryOf(key, e1!["id"]))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { params: { filter: "filter.date" } },
      });
      // Cancelled before v2's probe ends, the Retry probes it again and
      // keeps it as picked, never showing it again.
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      yield* walk(again, "PL", pl, [titled(1, 2)]);
      yield* again.end(listed("PL", pl));
      const p2 = yield* h.probeOf(id, e2!["id"], 2);
      expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
      yield* p2.end(itemProbed("v2", { date: "2026-07-01" }));
      // Its budget closed at what the answer kept, the walk only looks for
      // a row past it.
      const last = yield* h.probeOf(id, undefined, 2);
      yield* walk(last, "PL", pl, [titled(1, 2)]);
      yield* last.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2"]);
    }),
);

// Bug: an entry an answer kept outside the places added one to the list's
// budget, which stayed when its probe turned it away, so one entry more
// than the how many downloaded.
it.effect(
  "an entry an answer keeps outside a list's places that its probe then turns away gives its place back: the walk keeps the how many and no more, whether the page showed it or the walk listed it past the page",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const pl = header("PL");
      // July passes the date filter, January doesn't; a row with no date
      // waits for its entry probe.
      const july = (from: number, to: number) =>
        titled(from, to).map((r) => ({ ...r, date: "2026-07-01" }));
      for (const row of [
        // v3, shown under a how many of 8, is kept outside the 2 places
        // a how many set beside the answer leaves.
        {
          howMany: 8,
          answer: { howMany: 2 },
          rows: [...july(1, 2), ...titled(3, 3), ...july(4, 5)],
          also: "v3",
          kept: range(1, 2),
        },
        // v4, listed past the page, is kept with no place left.
        {
          howMany: 3,
          rows: [...july(1, 3), ...titled(4, 4), ...july(5, 6)],
          also: "v4",
          kept: range(1, 3),
        },
      ]) {
        const { id, key } = yield* h.add(linkOf("PL"), {
          choices: { entries: "ask", howMany: row.howMany, "filter.date": { after: "2026-06-01" } },
        });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", pl, [row.rows]);
        yield* c.end(listed("PL", pl));
        const q = yield* openQuestion(h, id);
        const also = (yield* h.library.entriesOf({ site: SITE, id: "PL" })).find(
          (e) => e.leadsTo.id === row.also,
        )!.id;
        expect(
          (yield* send(h, answering(q, { keep: { preselected: { also: [also] } } }, row.answer)))
            .skipped,
        ).toEqual([]);
        yield* (yield* h.probeOf(id, also)).end(itemProbed(row.also, { date: "2026-01-01" }));
        const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
        expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(row.kept);
        expect((yield* h.tasks().entryOf(key, also))!.decision).toMatchObject({
          _tag: "turned_away",
          reason: { params: { filter: "filter.date" } },
        });
        expect(notice(done, "kept_first")).toBeDefined();
      }
    }),
);

it.effect(
  "an answer that picks entries whose probes still run and changes a site filter keeps each pick under the profile the answer gave it when the list is listed again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: {
          entries: "ask",
          "filter.position": "ask",
          "filter.date": { after: "2026-06-01" },
        },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const [e1, , e3] = yield* listedOf(h, q);
      yield* h.probeOf(id, e1!["id"]);
      yield* h.probeOf(id, e3!["id"]);
      yield* send(
        h,
        answering(
          q,
          { keep: [e1!["id"], e3!["id"]], profiles: [{ entries: [e3!["id"]], profile: "small" }] },
          { "filter.position": { max: 3 } },
        ),
      );
      // The list is listed again under the position the answer set, which
      // takes the picks' rows with it.
      const again = yield* h.probeOf(id);
      yield* walk(again, "PL", pl, [titled(1, 3)]);
      yield* again.end(listed("PL", pl));
      const p1 = yield* h.probeOf(id, e1!["id"]);
      const p3 = yield* h.probeOf(id, e3!["id"]);
      yield* p1.end(itemProbed("v1", { date: "2026-07-01" }));
      yield* p3.end(itemProbed("v3", { date: "2026-07-01" }));
      // Its budget closed at what the answer kept, the walk only looks for
      // a row past it.
      const last = yield* h.probeOf(id);
      yield* walk(last, "PL", pl, [titled(1, 3)]);
      yield* last.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, key)).toEqual({ PL: "add's", v1: "add's", v3: "small" });
    }),
);

it.effect(
  "A choice Update ‹profile› saved from an entry, living on its list's task layer, reads as the profile's, over its add's value too, for an entry retried after the save, while another entry keeps it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("p", { "quality.height": 720 });
      const editP = (item: Obj) =>
        h.settings.write([{ ref: { _tag: "profile", key: "p" }, ...item } as never], {
          dryRun: false,
          who: h.session,
          at: 2,
        });
      // Two inputs, so PL's own edits write its list task's layer.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          profile: "p",
          choices: { "quality.height": 1440 },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl] = r.tasks.map((t) => t.id);
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [items(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.write(pl!, { choices: { "quality.height": 1080 } });
      const [t1, t2] = (yield* h.entryTasks(r.key, pl!)).filter((t) => t.link !== linkOf("PM"));
      // Update ‹p› from the first entry, as the front sends it.
      const copy = yield* h
        .tasks()
        .copyOf({ task: t1!.id }, { to: "profile", key: "p" }, h.session);
      if (copy._tag !== "layer") throw new Error(JSON.stringify(copy));
      yield* editP({ patch: { copyOf: { task: t1!.id } }, copied: copy.layer, saved: copy.saved });
      yield* editP({ patch: { choices: { "quality.height": 480 } } });
      yield* h.write(t1!.id, { want: "cancelled" });
      yield* h.until(t1!.id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(t1!.id, { retry: true });
      expect((yield* h.record(t1!.id))!["resolved"]["quality.height"]).toMatchObject({
        value: 480,
        layer: "profile",
      });
      expect((yield* h.record(t2!.id))!["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "list",
      });
    }),
);

it.effect(
  "the answer decides the page while the list's task is paused, its entries' tasks copying the pause; the list's task waits for its Resume or Start now, which lifts only the pause they copied",
  () =>
    Effect.gen(function* () {
      for (const want of ["go", "now"] as const) {
        const h = yield* setup;
        const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
        yield* c.end(listed("PL", header("PL")));
        yield* openQuestion(h, id);
        yield* h.write(id, { want: "paused" });
        const q = (yield* h.record(id))["state"]["question"];
        yield* send(h, answering(q, {}));
        const tasks = yield* h.entryTasks(key, id);
        expect(linksOf(tasks)).toEqual(["v1", "v2"]);
        expect(tasks.map((t) => t.want)).toEqual(["paused", "paused"]);
        // Its page decided, the list's task waits for Resume, not done.
        expect((yield* h.record(id))["state"]["wait"]).toMatchObject({
          _tag: "paused",
          by: "task",
        });
        // v2 paused on its own since keeps its own pause.
        yield* h.write(tasks[1]!.id, { want: "paused" });
        yield* h.write(id, { want });
        const list = (yield* h.sql<{ want_at: number }>`
          SELECT want_at FROM tasks_tasks WHERE id = ${id}`)[0]!;
        const after = yield* h.entryTasks(key, id);
        expect(after.map((t) => t.want)).toEqual([want, "paused"]);
        // v1 takes the list's want record, stamp included.
        expect(after[0]!.wantAt).toBe(list.want_at);
        yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      }
    }),
);

it.effect(
  "a list whose page passes straight through gets its own parts' task with the answer about the list it passed to, not before, paused under Add without starting",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PO"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const po = header("PO", { kind: "gallery" });
      yield* walk(c, "PO", po, [[listRow("PL", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end({
        _tag: "done",
        value: {
          item: { site: SITE, id: "PO" },
          offer: {
            link: po.link,
            catalog: { title: "A post" },
            parts: [{ id: "image", kind: "image" }],
            formats: [{ id: "i1", carries: ["image"], width: 100 }],
            outputs: ["media"],
            list: po,
          } as Offer,
          fetchData: {
            downloader: "fake",
            version: "1",
            route: "direct",
            identity: "anonymous",
            who: "[]",
            link: po.link,
            data: null,
          },
        },
      });
      const [pl] = yield* h.library.entriesOf({ site: SITE, id: "PO" }, { isList: true });
      const lp = yield* h.probeOf(id, pl!.id);
      yield* walk(lp, "PL", header("PL"), [titled(1, 1)]);
      yield* lp.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      expect(q["step"]).toBe(`${id}.1.screen.${pl!.id}`);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      yield* send(h, acting(q, "answer_paused"));
      const tasks = yield* h.entryTasks(key, id);
      expect(
        linksOf(tasks)
          .map((l, i) => [l, tasks[i]!.want])
          .toSorted(),
      ).toEqual([
        ["PO", "paused"],
        ["v1", "paused"],
      ]);
    }),
);

it.effect(
  "Interactive asks which entries, and a list's own parts get their task with the answer, which asks about its one input",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PO"), { choices: { "*": "ask" } });
      const c = yield* h.probeOf(id);
      const po = header("PO", { kind: "gallery" });
      yield* walk(c, "PO", po, [titled(1, 1)]);
      const own: SiteEnded<Probed> = {
        _tag: "done",
        value: {
          item: { site: SITE, id: "PO" },
          offer: {
            link: po.link,
            catalog: { title: "A post" },
            parts: [{ id: "image", kind: "image" }],
            formats: [
              { id: "i1", carries: ["image"], width: 100 },
              { id: "i2", carries: ["image"], width: 200 },
            ],
            outputs: ["media"],
            list: po,
          } as Offer,
          fetchData: {
            downloader: "fake",
            version: "1",
            route: "direct",
            identity: "anonymous",
            who: "[]",
            link: po.link,
            data: null,
          },
        },
      };
      yield* c.end(own);
      const q = yield* openQuestion(h, id);
      expect(entriesPrompt(q)["howMany"]).toBe(false);
      // Nothing is added before the answer, not even the post's own images.
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      yield* send(h, answering(q, {}));
      const tasks = yield* h.entryTasks(key, id);
      expect(linksOf(tasks).sort()).toEqual(["PO", "v1"]);
      const of = (link: string) => tasks.find((t) => t.link === linkOf(link))!.id;
      // The post's own task asks its exact formats; the entry's asks nothing.
      const self = yield* h.until(of("PO"), (x) => x["state"]["question"] !== undefined);
      expect(
        (self["state"]["question"]["prompts"] as ReadonlyArray<Rec>).map((p) => p["choice"]),
      ).toContain("quality.formats");
      expect((yield* h.record(of("v1")))["state"]["question"]).toBeUndefined();
    }),
);

// ---- Pausing, cancelling and holds across a walk's steps; the budget under
// `reversed`; what Library records from a walk.  Expected values from the
// notes (Tasks, "One pause rule" and "Ending early"; Lists; Waits) and
// Library's numbering comment.

it.effect("Start now on a list's task lets its walk run past a paused queue, its entries too", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.tasks().writeGroupWant({ _tag: "queue" }, "paused", undefined, h.session, false);
    const { id, key } = yield* h.add(linkOf("PL"), {
      taskWant: "now",
      choices: { "filter.date": { after: "2026-06-01" } },
    });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [items(1, 2)]);
    yield* c.end(listed("PL", header("PL")));
    const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    for (const [i, e] of es.entries())
      yield* (yield* h.probeOf(id, e.id)).end(itemProbed(`v${i + 1}`, { date: "2026-07-01" }));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const tasks = yield* h.entryTasks(key, id);
    expect(tasks.map((t) => t.want)).toEqual(["now", "now"]);
    // Neither waits on the paused queue.
    for (const t of tasks)
      expect((yield* h.record(t.id))["state"]["wait"]?.["_tag"]).not.toBe("paused");
  }),
);

// Bug: Start now on a playlist still being looked up said so on its row, and
// left the videos it had added waiting where they were.
it.effect(
  "Start now on a list still being looked up starts the downloads it added already too, and Back in line puts those back, but neither moves one paused or started by itself",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 4)]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, () => Effect.map(h.entryTasks(key, id), (its) => its.length === 4));
      const its = yield* h.entryTasks(key, id);
      const wants = Effect.map(h.entryTasks(key, id), (all) => all.map((t) => t.want));
      yield* h.write(its[1]!.id, { want: "paused" });
      yield* h.write(its[2]!.id, { want: "now" });
      // Twice, as from two clients: Back in line still finds what it started.
      for (let i = 0; i < 2; i++) yield* h.write(id, { want: "now" });
      expect(yield* wants).toEqual(["now", "paused", "now", "now"]);
      yield* h.write(id, { want: "go" });
      expect(yield* wants).toEqual(["go", "paused", "now", "go"]);
    }),
);

// A listed row leading to no page Arroxy downloads, such as a site's own
// "about" page, can't be an entry, so no decision says why it isn't one:
// a notice on the list's task counts them, growing with each batch, one
// per list, a nested list's naming its entry (codes.ts).
it.effect(
  "rows Sites leaves out as leading to no page Arroxy downloads are counted in one notice per list on the list's task, a nested list's naming its entry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* c.walk!.list({ site: SITE, id: "CH" }, ch);
      // None left out yet: no notice.
      yield* c.walk!.entries(
        [listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })],
        "c1",
        [],
        0,
      );
      expect(notice(yield* h.record(id), "entries_unrecognized")).toBeUndefined();
      yield* c.walk!.entries([], "c2", [], 1);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const tab = yield* h.probeOf(id, videos!.id);
      // A nested list of its own word, which its notice names.
      const pl = header("CH-videos", { kind: "album" });
      yield* tab.walk!.list({ site: SITE, id: "CH-videos" }, pl);
      yield* tab.walk!.entries(items(1, 1), "c1", [], 0);
      yield* tab.walk!.entries(items(2, 2), "c2", [], 1);
      yield* tab.walk!.entries(items(3, 4), "c3", [], 2);
      yield* tab.end(listed("CH-videos", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(
        (r["notices"] as ReadonlyArray<Rec>)
          .filter((n) => n["code"] === "entries_unrecognized")
          .map((n) => n["params"]),
      ).toEqual([
        { count: 1, entryWord: "items" },
        { count: 3, entryWord: "tracks", entry: videos!.id },
      ]);
    }),
);

// An entry probe that meets a refused site, as a row whose page embeds a
// video at one: the entry is set aside like a row at a refused site, never
// kept with a task that can only fail.
it.effect(
  "an entry whose entry probe finds a refused site is set aside and counted, not kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 2)]);
      yield* c.end(listed("PL", pl));
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const probes = yield* Effect.forEach(es, (e) => h.probeOf(id, e.id));
      yield* probes[0]!.end({
        _tag: "failed",
        failure: { code: "site_refused", params: { site: "refused.test" } },
      });
      yield* probes[1]!.end(itemProbed("v2", { date: "2026-07-01" }));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2"]);
      expect(notice(r, "sites_refused")?.["params"]).toEqual({ count: 1, entryWord: "items" });
    }),
);

it.effect(
  "a show's task with list files made says its folder changes now while an entry's task would take it, and its edit reports that the files keep theirs, and once none would take it, the files' verdict stands",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "shows");
      const { id, key } = yield* h.add(linkOf("SH"), { choices: { libraryType: "shows", folder } });
      const c = yield* h.probeOf(id);
      const sh = header("SH", { kind: "show", title: "The Show" });
      yield* walk(c, "SH", sh, [items(1, 1)]);
      yield* c.end(listed("SH", sh));
      yield* h.until(id, () => h.fetches.length === 0 && h.made.length > 0);
      const nfo = h.made.find((m) => m.input.output === "list_nfo")!;
      const work = (nfo.input as { work: string }).work;
      fs.writeFileSync(path.join(work, "tvshow.nfo"), "<tvshow/>");
      yield* nfo.end({
        _tag: "done",
        value: { files: [{ path: path.join(work, "tvshow.nfo") }], notices: [] },
      });
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [entry] = yield* h.entryTasks(key, id);
      expect((yield* h.record(entry!.id))["state"]["_tag"]).toBe("queued");
      // Its NFO is delivered: its own files read the folder, but the entry
      // under it, none of whose steps started, takes the change.
      expect(r["outputs"].map((o: Rec) => [o["part"], o["state"]])).toContainEqual([
        "nfo",
        "delivered",
      ]);
      const other = path.join(h.dir, "other");
      expect((yield* h.record(id))["resolved"]["folder"]["editable"]).toMatchObject({
        code: "changes_now",
      });
      const w = yield* h.write(id, { choices: { folder: other } });
      expect(w.skipped).toEqual([]);
      expect((w.notices ?? []).filter((n: Rec) => n["code"] === "change_not_made")).toMatchObject([
        {
          params: {
            choice: "folder",
            output: "list_files",
            count: 1,
            of: { _tag: "task", where: { ids: [id] } },
          },
        },
      ]);
      expect((yield* h.record(entry!.id))["resolved"]["folder"]).toMatchObject({
        value: other,
        editable: { code: "changes_now" },
      });
      // Once its entry's task has ended, nothing under it takes the folder:
      // its own files' verdict stands.
      yield* h.write(entry!.id, { want: "cancelled" });
      yield* h.until(entry!.id, (x) => x["state"]["_tag"] === "cancelled");
      expect((yield* h.record(id))["resolved"]["folder"]["editable"]).toMatchObject({
        code: "fixed",
        params: { why: "delivered" },
      });
    }),
);

// ---- One for all of them: an answer's `pick.profile`.

// Each task of an add, by its link: the profile its record says it reads,
// or "add's" when it has none of its own.
const readsOf = (h: Effect.Success<typeof setup>, key: string) =>
  Effect.gen(function* () {
    const rows = yield* h.sql<{ id: string; input: string }>`
      SELECT id, input FROM tasks_tasks WHERE add_key = ${key} ORDER BY added, rowid`;
    const out: Record<string, string> = {};
    for (const r of rows) {
      const link = (JSON.parse(r.input) as { url: string }).url;
      const own = (yield* h.record(r.id))["spec"]["profile"] as string | undefined;
      out[linksOf([{ link }])[0]!] = own === undefined ? "add's" : own;
    }
    return out;
  });
// A paste of two lists, PL (a1, a2, a3) and PM (b1, b2), each asking which
// entries, its add on `profile`, listed to their ends.
const pasteOfTwo = (h: Effect.Success<typeof setup>, p: Obj = {}) =>
  Effect.gen(function* () {
    const r = yield* h.tasks().add(
      {
        inputs: [
          { _tag: "link", url: linkOf("PL") },
          { _tag: "link", url: linkOf("PM") },
        ],
        choices: { entries: "ask" },
        ...p,
      } as never,
      h.session,
    );
    if (r._tag !== "created") throw new Error(JSON.stringify(r));
    const [pl, pm] = r.tasks.map((t) => t.id) as [string, string];
    const rows = (n: number, id: (i: number) => string) =>
      items(1, n, id).map((x) => ({ ...x, title: x.leadsTo.id, duration: 60_000 }));
    for (const [task, list, es] of [
      [pl, "PL", rows(3, (i) => `a${i}`)],
      [pm, "PM", rows(2, (i) => `b${i}`)],
    ] as const) {
      const c = yield* h.probeOf(task);
      yield* walk(c, list, header(list), [es]);
      yield* c.end(listed(list, header(list)));
    }
    return { key: r.key, pl, pm };
  });

it.effect(
  "an answer's profile for all of them is the profile of the entries listed after it under everything-but, and the add's profile is unchanged",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      yield* h.profile("small", { "quality.height": 360 });
      const { id, key } = yield* h.add(linkOf("PL"), {
        profile: "plain",
        choices: { entries: "ask" },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 5 });
      expect(yield* walk(c, "PL", pl, [titled(1, 4)])).toEqual(["enough"]);
      const q = yield* openQuestion(h, id);
      yield* send(h, answering(q, { keep: { allBut: [] }, profile: "small" }));
      yield* c.end(listed("PL", pl));
      const more = yield* h.probeOf(id);
      yield* walk(more, "PL", pl, [titled(5, 5)]);
      yield* more.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, key)).toEqual({
        PL: "add's",
        v1: "small",
        v2: "small",
        v3: "small",
        v4: "small",
        v5: "small",
      });
      expect((yield* h.tasks().addRecord(key))?.["spec"]["profile"]).toBe("plain");
    }),
);

it.effect(
  "a value the download itself sets holds over a profile its list's question gives the entries, though the answer leaves it as preselected; a value the question preselected from the download's profile follows the given one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360, folder: "/srv/small" });
      yield* h.profile("big", { "quality.height": 1080 });
      const { id, key } = yield* h.add(linkOf("PL"), {
        profile: "big",
        choices: { "*": "ask", entries: "ask", folder: "/srv/mine" },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 1)]);
      yield* c.end(listed("PL", header("PL")));
      yield* send(h, answering(yield* openQuestion(h, id), { profile: "small" }));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, key)).toMatchObject({ v1: "small" });
      const [v1] = yield* h.entryTasks(key, id);
      const resolved = (yield* h.record(v1!.id))["resolved"];
      expect(resolved["folder"]).toMatchObject({ value: "/srv/mine" });
      expect(resolved["quality.height"]).toMatchObject({ value: 360, layer: "profile" });
    }),
);

// The height each of the tasks resolves, which says which profile it reads.
const heightsOf = (h: Effect.Success<typeof setup>, ids: ReadonlyArray<string>) =>
  Effect.forEach(ids, (id) =>
    Effect.map(h.record(id), (r) => r["resolved"]["quality.height"].value as number),
  );

it.effect(
  "Follow on an entry given a profile of its own goes back to its list's profile, and says which; the list's answer's pick is the entry's own and survives the list's change",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("mid", { "quality.height": 480 });
      yield* h.profile("big", { "quality.height": 1080 });
      const { key, pl } = yield* pasteOfTwo(h, { profile: "big" });
      yield* send(h, answering(yield* openQuestion(h, pl), { profile: "mid" }));
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      const ids = (yield* h.entryTasks(key, pl))
        .filter((t) => t.link.includes("/a"))
        .map((t) => t.id);
      const a1 = ids[0]!;
      expect(yield* heightsOf(h, ids)).toEqual([480, 480, 480]);

      // The list task reads small now; the entries' own pick holds.
      yield* h.write(pl, { profile: "small" });
      expect(yield* heightsOf(h, ids)).toEqual([480, 480, 480]);

      // Follow names the list's profile, not the add's, and goes there.
      const follow = (yield* h.record(a1))["actions"].find(
        (a: Rec) => a["code"] === "follow_profile",
      );
      expect(follow).toMatchObject({ params: { profile: "small" } });
      expect((yield* send(h, itemOf(follow))).skipped).toEqual([]);
      expect(yield* heightsOf(h, ids)).toEqual([360, 480, 480]);

      // The list goes back to its add's: the entry that followed it follows on.
      yield* h.write(pl, { inheritProfile: true });
      expect(yield* heightsOf(h, ids)).toEqual([1080, 480, 480]);
    }),
);

it.effect(
  "a channel's record offers Follow channel, once followed Unfollow channel and the time since, and Following lists it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("CH"));
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", header("CH", { kind: "channel" }), [items(1, 2)]);
      const key = { site: SITE, id: "CH" };
      const plain = strict(yield* h.tasks().entries.itemRecord(key));
      expect(plain["actions"].map((a: Rec) => a["code"])).toEqual(["follow_channel"]);
      expect(plain["followingSince"]).toBeUndefined();
      expect(yield* h.library.items.keys({ following: true })).toEqual([]);

      // Following is Library's mark on the record, and moves its revision.
      yield* h.library.follow(key, linkOf("CH"), "A channel", 5 as Micros);
      const followed = strict(yield* h.tasks().entries.itemRecord(key));
      expect(followed["actions"].map((a: Rec) => a["code"])).toEqual(["unfollow_channel"]);
      expect(followed["followingSince"]).toBe(rfc3339(5 as Micros));
      expect(followed["revision"]).not.toBe(plain["revision"]);
      expect(yield* h.library.items.keys({ following: true })).toEqual([key]);
      expect(yield* h.library.items.keys({ following: false })).toEqual([]);
    }),
);

// Bug: a list's downloads waited behind a download whose folder's drive
// was slow to answer: a step's offer ran its gate's look at the drive
// inside the Dispatcher's pass, which offers one step at a time, so every
// other ready step, the entries a walk still under way added included,
// waited for that drive.
it.effect(
  "an entry a list's walk adds while it lists starts its download while another download's drive is slow to answer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      // A download to a drive that is slow to answer, its look held open.
      const nas = path.join(h.dir, "nas");
      h.slow.set(nas, yield* Deferred.make<void>());
      const solo = yield* h.add(linkOf("solo"), { choices: { folder: nas } });
      yield* (yield* h.probeOf(solo.id)).end(itemProbed("solo"));
      yield* h.until(solo.id, (r) => r["state"]["_tag"] === "queued");
      // The walk lists on, its row's offer given whole.
      const pl = header("PL");
      const v = itemProbed("v1");
      if (v._tag !== "done") throw new Error("not an offer");
      yield* c.walk!.list({ site: SITE, id: "PL" }, pl);
      yield* c.walk!.entries(
        items(1, 1).map((r) => ({ ...r, probed: v.value })),
        "c1",
        [],
        0,
        false,
      );
      const [v1] = yield* h.entryTasks(key, id);
      yield* h.until(v1!.id, () => h.fetches.some((f) => f.step.task === v1!.id));
      // Meanwhile the download on the slow drive fetches nothing, so it
      // reads as waiting for its turn, never as downloading.
      const waiting = yield* h.record(solo.id);
      expect(waiting["state"]).toMatchObject({ _tag: "queued", wait: { _tag: "turn" } });
      expect(
        (waiting["steps"] as ReadonlyArray<Rec>).find((x) => x["kind"] === "fetch")?.["state"],
      ).toBe("waiting");
      // The slow drive answers: its download starts too, and the walk ends.
      yield* Deferred.succeed(h.slow.get(nas)!, undefined);
      yield* h.until(solo.id, () => h.fetches.some((f) => f.step.task === solo.id));
      expect((yield* h.record(solo.id))["state"]["_tag"]).toBe("active");
      yield* c.end(listed("PL", pl));
    }),
);

// ---- A list's look-ups and its downloads share its site's requests.
// Expected values from ARCHITECTURE.md, Waits, "A list's entry is looked up
// at its own place", and Library's numbering comment.

// Bug: pasted links took each look-up place as it freed, so while a paste of
// 1,000 was looked up, for some 20 minutes, no download in line started.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { places: 2, late: "waits its turn" },
  { places: 1, late: "waits its turn" },
  { places: 2, late: "is started now" },
  { places: 2, late: "is paused" },
])(
  "a paste is looked up in every place there is, $places and Start now's three, but takes turns at the $places with the downloads in line, one started now first, while one waits: late $late",
  ({ places, late }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.slotted.on = true;
      yield* h.useSettings({ slots: { probe: places } });
      const links = Array.from({ length: 12 }, (_, i) => linkOf(`p${i}`));
      yield* h.add(links[0]!, {
        inputs: links.map((url) => ({ _tag: "link", url })),
        choices: { "*": "ask" },
        facts: { lookUp: true },
      });
      const going: Array<ProbeCall> = [];
      const seen = new Set<string>();
      const goOn = Effect.gen(function* () {
        const c = yield* h.nextStarted;
        going.push(c);
        if (links.includes(c.link)) seen.add(c.link);
        return c.step.task;
      });
      while (going.length < 3 + places) yield* goOn;
      const end = (c: ProbeCall) => c.end(itemProbed(linksOf([c])[0]!));
      const waiting = Effect.fnUntraced(function* (link: string) {
        const { id } = yield* h.add(linkOf(link));
        yield* h.until(id, (r) =>
          (r["steps"] as ReadonlyArray<Rec>).some((x) => x["hold"]?.["code"] === "slot"),
        );
        return id;
      });
      const ahead = late === "is started now" ? yield* waiting("ahead") : undefined;
      const id = yield* waiting("late");
      if (late === "is started now") yield* h.write(id, { want: "now" });
      if (late === "is paused") yield* h.write(id, { want: "paused" });
      // The first three run past the places, so the last is in one.
      yield* end(going.pop()!);
      const next = yield* goOn;
      if (late === "is paused") expect(next).not.toBe(id);
      else expect(next).toBe(id);
      if (ahead !== undefined) {
        yield* end(going.pop()!);
        expect(yield* goOn).not.toBe(ahead);
        yield* end(going.pop()!);
        expect(yield* goOn).toBe(ahead);
      }
      // The paste goes on in every place, to its end.
      while (seen.size < links.length) {
        yield* end(going.shift()!);
        yield* goOn;
      }
    }),
);

// Bug: with Download pressed before a long paste was looked up, no other
// add's link was looked up at that site until all of the paste was, and its
// look-ups went on while downloads were paused.
// The second: a default that asks at each playlist asks nothing of a video.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["", {}, "http://fixture.test/list/L"],
  [", of videos where Your defaults ask which entries", { entries: "ask" }, VA],
] as const)(
  "once a paste's Download is pressed, its links still to be looked up take turns with other adds at their site, and wait while downloads are paused%s",
  ([, choices, last]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const set = yield* h.settings.write([{ ref: { _tag: "defaults" }, patch: { choices } }], {
        dryRun: false,
        who: h.session,
        at: 2_000_000,
      });
      expect(set._tag).toBe("done");
      h.spaced.on = true;
      const paste = yield* pasted(h, [
        ...range(1, 4).map((n) => `http://fixture.test/item/p${n}`),
        last,
      ]);
      const first = yield* Queue.take(h.requests);
      const late = yield* h.add(linkOf("late"));
      yield* sendAdd(h, yield* addActionOf(h, paste.key, "accept"));
      const waits = [...paste.ids.filter((id) => id !== first.step.task), late.id];
      const went: Array<string> = [];
      for (let i = 0; i < 2; i++) {
        const at = yield* Clock.currentTimeMillis;
        for (const id of waits.filter((x) => !went.includes(x)))
          yield* h.until(id, (r) =>
            (r["steps"] as ReadonlyArray<Rec>).some(
              (x) => x["hold"]?.["code"] === "pacing" && Date.parse(x["hold"]["until"]) > at,
            ),
          );
        yield* TestClock.adjust("6 seconds");
        yield* h.wake("spacing");
        went.push((yield* Queue.take(h.requests)).step.task);
      }
      expect(went).toContain(late.id);
      yield* h.tasks().writeGroupWant({ _tag: "queue" }, "paused", undefined, h.session, false);
      for (const id of waits.filter((x) => !went.includes(x)))
        yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "paused");
    }),
);

// The task an entry's link got, once its list's walk added it.
const taskOf = (h: Effect.Success<typeof setup>, link: string) =>
  Effect.map(
    h.sql<{ id: string }>`SELECT id FROM tasks_tasks WHERE json_extract(input, '$.url') = ${link}`,
    (r) => r[0]?.id,
  );
// Whether a step of `kind` waits for the site's spacing.
const spacedOut = (r: Rec, kind: string) =>
  (r["steps"] as ReadonlyArray<Rec>).some(
    (x) => x["kind"] === kind && x["hold"]?.["code"] === "pacing",
  );
// The site's next request, once its spacing lets one go.  The clock moves
// only when every look-up of the lists' files runs or waits for the spacing,
// the first that waits for one still to end: one not offered yet would find
// it over, and go before the earlier ones.
const nextRequest = (h: Effect.Success<typeof setup>, lists: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const at = yield* Clock.currentTimeMillis;
    for (const id of lists)
      yield* h.until(id, () =>
        Effect.gen(function* () {
          const looks: Array<Rec> = [];
          for (const t of yield* h.toJudge(id)) {
            const look = ((yield* h.record(t))?.["steps"] as ReadonlyArray<Rec> | undefined)?.find(
              (x) => x["kind"] === "probe",
            );
            if (look !== undefined) looks.push(look);
          }
          const waits = looks.filter((x) => x["state"] !== "running");
          return (
            waits.every((x) => x["hold"]?.["code"] === "pacing") &&
            (waits.length === 0 || Date.parse(waits[0]!["hold"]["until"]) > at)
          );
        }),
      );
    yield* TestClock.adjust("6 seconds");
    yield* h.wake("spacing");
    return yield* Queue.take(h.requests);
  });
// Ends an entry's look-up with an image, and answers its task once its
// download waits for the site's spacing.
const lookedUp = (h: Effect.Success<typeof setup>, c: ProbeCall, date?: string) =>
  Effect.gen(function* () {
    const v = linksOf([c])[0]!;
    yield* c.end(imageProbed(v, v, date));
    yield* h.until(c.step.task, () => Effect.map(taskOf(h, c.link), (t) => t !== undefined));
    const task = (yield* taskOf(h, c.link))!;
    yield* h.until(task, (x) => spacedOut(x, "fetch"));
    return task;
  });
const downloaded = (c: FetchCall) =>
  Effect.suspend(() => {
    const file = path.join(c.work, "i1.jpg");
    fs.writeFileSync(file, "image");
    return c.end({ _tag: "done", value: [{ format: "i1", parts: ["image:1"], path: file }] });
  });
// Adds `lists`, each of `count` entries its listing can't judge, whose
// first look-ups then wait for their site's spacing.
const spacedLists = (
  h: Effect.Success<typeof setup>,
  lists: ReadonlyArray<string>,
  count: number,
  choices: Obj = {},
  head: Partial<ListHeader> = {},
) =>
  Effect.gen(function* () {
    const listing: Array<{ l: string; id: string; c: ProbeCall }> = [];
    for (const l of lists) {
      const { id } = yield* h.add(linkOf(l), { choices: { kind: "images", ...choices } });
      listing.push({ l, id, c: yield* h.probeOf(id) });
    }
    h.spaced.on = true;
    h.spaced.last = yield* now;
    for (const { l, id, c } of listing) {
      // Listed to its end, unless its how many is met first.
      const rows = items(1, count, (n) => `${l.toLowerCase()}${n}`);
      yield* walk(c, l, header(l, head), [rows], choices["howMany"] === undefined);
      yield* c.end(listed(l, header(l, head)));
      yield* h.until(id, () =>
        Effect.gen(function* () {
          const [first] = yield* h.toJudge(id);
          return first !== undefined && spacedOut(yield* h.record(first), "probe");
        }),
      );
    }
    return listing.map((x) => x.id);
  });

// Bug: a list's look-ups took every turn of its site's spacing before any of
// its downloads, so 60 YouTube videos had one file after five minutes and
// four after ten, while the rest were still looked up.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  {
    name: "in list order",
    choices: {},
    lists: ["A"],
    goes: ["look a1", "file a1", "look a2", "file a2", "look a3", "file a3"],
  },
  {
    name: "Reversed, from the list's end",
    choices: { order: "reversed" },
    lists: ["A"],
    goes: ["look a12", "file a12", "look a11", "file a11", "look a10", "file a10"],
  },
  {
    name: "two lists taking turns",
    choices: {},
    lists: ["A", "B"],
    goes: ["look a1", "look b1", "file a1", "file b1", "look a2", "look b2", "file a2", "file b2"],
  },
])(
  "a list's early entries download while its later ones are still looked up, on a site that spaces its requests: $name",
  ({ choices, lists, goes }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids = yield* spacedLists(h, lists, 12, choices);
      // Each request ends before the site takes the next one.
      const went: Array<string> = [];
      while (went.length < goes.length) {
        const r = yield* nextRequest(h, ids);
        if ("link" in r) {
          went.push(`look ${linksOf([r])[0]}`);
          yield* lookedUp(h, r);
        } else {
          went.push(`file ${(yield* h.record(r.step.task))["item"]["id"]}`);
          yield* downloaded(r);
          yield* h.until(r.step.task, (x) => x["state"]["_tag"] === "done");
        }
      }
      expect(went).toEqual(goes);
    }),
);

// A look-up its site cut off is readied on its own, not by its walk.
it.effect(
  "a list's look-up that its site held after it started goes on at its entry's place, behind an earlier entry's download",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ids = yield* spacedLists(h, ["A"], 12);
      const [one, two] = [yield* nextRequest(h, ids), yield* nextRequest(h, ids)];
      if (!("link" in one && "link" in two)) throw new Error("expected two look-ups");
      const first = yield* lookedUp(h, one);
      const at = yield* now;
      yield* two.end({
        _tag: "hold",
        hold: {
          code: "pacing",
          params: { site: "fixture", cap: false },
          since: at,
          keys: ["spacing"],
          until: (at + 6_000_000) as Micros,
          startNow: false,
          tryNow: false,
        },
      });
      expect((yield* nextRequest(h, ids)).step.task).toBe(first);
      expect((yield* nextRequest(h, ids)).step).toEqual(two.step);
    }),
);

// Bug: a post's files took their places by where they are in the post alone, so
// those of an Instagram profile's fortieth post went with its first three.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [{}, 3, ["v1", "v2", "p1", "p2", "p3", "v4"]],
  [{ order: "reversed" }, -3, ["v4", "p1", "p2", "p3", "v2", "v1"]],
] as const)(
  "the files of a post that holds several go at their post's place in the list, in the post's own order (%o)",
  ([choices, at, goes]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const gallery = header("G", { kind: "gallery" });
      const { id, key } = yield* h.add(linkOf("G"), { choices });
      const c = yield* h.probeOf(id);
      const rows = [...items(1, 2), listRow("po", 3, { listKind: "post" }), ...items(4, 4)];
      yield* walk(c, "G", gallery, [rows], true);
      yield* c.end(listed("G", gallery));
      const entries = yield* h.library.entriesOf({ site: SITE, id: "G" });
      const po = entries.find((e) => e.leadsTo.id === "po")!.id;
      const post = header("po", { kind: "post" });
      const inPost = yield* h.probeOf(id, po);
      yield* walk(inPost, "po", post, [items(1, 3, (n) => `p${n}`)], true);
      yield* inPost.end(listed("po", post));
      yield* h.until(id, () => Effect.map(h.entryTasks(key, id), (all) => all.length === 6));
      const page = yield* h.tasks().select({ under: [id] });
      const turns = page.rows.filter((r) => r.t.id !== id).map((r) => r.t);
      expect(
        linksOf(
          turns
            .toSorted((x, y) => x.turn_order - y.turn_order)
            .map((t) => ({ link: (JSON.parse(t.input) as { url: string }).url })),
        ),
      ).toEqual(goes);
      // As the upgrade of a saved list places it (migrations/post-turns.ts).
      const p2 = turns.find((t) => t.input.includes("/p2"))!;
      expect(p2.turn_order - 2 ** 31).toBe(at * 2048 + 1024 + 2);
    }),
);

it.effect(
  "a Reversed list's files are in line, its last first, once it is listed to its how many, and one that doesn't fit leaves the line, the next entry joining it in its place",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { kind: "images", order: "reversed", howMany: 3 },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 5)], true);
      yield* c.end(listed("PL", header("PL")));
      const entries = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const added = Effect.map(h.entryTasks(key, id), linksOf);
      expect(yield* added).toEqual(["v3", "v2", "v1"]);
      const look = (v: string, end: SiteEnded<Probed>) =>
        Effect.gen(function* () {
          const entry = entries.find((e) => e.leadsTo.id === v)!.id;
          yield* (yield* h.probeOf(id, entry)).end(end);
        });
      // No image: the fourth takes its place, and the fifth is left.
      yield* look("v1", itemProbed("v1"));
      yield* h.until(id, () => Effect.map(added, (all) => !all.includes("v1")));
      expect((yield* added).toSorted()).toEqual(["v2", "v3", "v4"]);
      for (const v of ["v2", "v3", "v4"]) yield* look(v, imageProbed(v, v));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* added).toSorted()).toEqual(["v2", "v3", "v4"]);
      expect(notice(r, "kept_first")?.["params"]).toMatchObject({ count: 3 });
    }),
);

// Where its listing dates no row, as YouTube's tabs don't, only the look-ups
// tell that a day is past.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  { name: "in list order", choices: {}, first: "a1", file: "20260104.2 a1.jpg" },
  { name: "Reversed", choices: { order: "reversed" }, first: "a8", file: "20260101 a8.jpg" },
  {
    name: "Reversed, stopped at its how many",
    choices: { order: "reversed", howMany: 6 },
    first: "a6",
    file: "20260102 a6.jpg",
  },
])(
  "an entry named by its day's number on a newest-first list is delivered once the look-ups passed its day, the rest of the list still to look up: $name",
  ({ choices, first, file }) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "courses");
      const ids = yield* spacedLists(
        h,
        ["A"],
        8,
        { libraryType: "courses", folder, "names.item": "{place} {title}", ...choices },
        { newestFirst: true, title: "Course" },
      );
      // Two a day: a1 and a2 of the 4th, a7 and a8 of the 1st.
      const dayOf = (v: string) => `2026-01-0${4 - Math.floor((Number(v.slice(1)) - 1) / 2)}`;
      let task: string | undefined;
      let looked = 0;
      const files = () =>
        fs.readdirSync(folder, { recursive: true }).map((f) => path.basename(`${f}`));
      while (looked < 3) {
        const r = yield* nextRequest(h, ids);
        if ("link" in r) {
          const t = yield* lookedUp(h, r, dayOf(linksOf([r])[0]!));
          if (linksOf([r])[0] === first) task = t;
          looked++;
        } else {
          yield* downloaded(r);
          yield* h.until(r.step.task, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "day_open");
          expect(files()).not.toContain(file);
        }
      }
      yield* h.until(task!, (x) => x["state"]["_tag"] === "done");
      expect(files()).toContain(file);
    }),
);

// A number stays for good, so a day counted while the page still looks up
// one of its entries would keep them in the wrong order.
it.effect(
  "a day's entries on a question's page are numbered oldest first, though the older one's look-up ends last",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("CL"), { choices: { kind: "images", entries: "ask" } });
      const c = yield* h.probeOf(id);
      const cl = header("CL", { newestFirst: true });
      yield* walk(c, "CL", cl, [items(1, 3)], true);
      yield* c.end(listed("CL", cl));
      const list = { site: SITE, id: "CL" };
      const entryOf = (v: string) =>
        Effect.map(h.library.entriesOf(list), (es) => es.find((e) => e.leadsTo.id === v)!);
      for (const [v, date] of [
        ["v1", "2026-01-03"],
        ["v3", "2026-01-01"],
        ["v2", "2026-01-03"],
      ] as const) {
        const { id: entry } = yield* entryOf(v);
        yield* (yield* h.probeOf(id, entry)).end(imageProbed(v, v, date));
        yield* h.until(id, (x) =>
          (x["steps"] as ReadonlyArray<Rec>).every((st) => !`${st["id"]}`.endsWith(entry)),
        );
      }
      yield* send(h, answering(yield* openQuestion(h, id), {}));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect([(yield* entryOf("v1")).numbers.date, (yield* entryOf("v2")).numbers.date]).toEqual([
        { day: "2026-01-03", count: 2 },
        { day: "2026-01-03", count: 1 },
      ]);
    }),
);

// Bug: a list's downloads stood in up to three sections of Downloads, one
// row in each, and none said how far the list was.
it.effect(
  "a list says how many downloads it has done of those it keeps: one that ended having its video already is done, a failed one is still counted in, and one cancelled, removed before it made anything or left out by a filter is in neither",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, tasks } = yield* playlistOf(
        h,
        [
          ["v1", "had"],
          ["v2", "fetching"],
          ["v3", "gone"],
          ["v4", "removed"],
          ["trailer", "away"],
          ["v6", "fetching"],
        ],
        { "filter.title": { excludes: ["trailer"] } },
      );
      yield* h.write(tasks.find((t) => t.link === linkOf("v6"))!.id, { want: "cancelled" });
      const r = yield* h.until(id, (x) => x["downloads"]?.["total"] === 3);
      expect(r["downloads"]).toEqual({ done: 1, total: 3, section: "downloading" });
    }),
);

it.effect(
  "a list still looked up counts in what it is still to add, as far as its site says how many it has and up to its how many, and says no total while its site doesn't, until it is listed to its end",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const started = (l: string, total: number | undefined, choices: Obj = {}) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf(l), { choices });
          const c = yield* h.probeOf(id);
          const head = header(l, total === undefined ? {} : { total });
          const rows = items(1, 3, (n) => `${l.toLowerCase()}${n}`);
          yield* walk(c, l, head, [rows.map((r) => ({ ...r, title: `T${r.position}` }))]);
          return { id, end: c.end(listed(l, head)) };
        });
      const downloads = (id: string) => Effect.map(h.record(id), (r) => r!["downloads"]);
      const ten = yield* started("TEN", 10);
      expect(yield* downloads(ten.id)).toMatchObject({ done: 0, total: 10 });
      const five = yield* started("FIVE", 10, { howMany: 5 });
      expect(yield* downloads(five.id)).toMatchObject({ done: 0, total: 5 });
      const some = yield* started("SOME", undefined);
      expect(yield* downloads(some.id)).toMatchObject({ done: 0 });
      expect(yield* downloads(some.id)).not.toHaveProperty("total");
      yield* some.end;
      const ended = yield* h.until(some.id, (r) => r["state"]["_tag"] === "done");
      expect(ended["downloads"]).toMatchObject({ done: 0, total: 3 });
    }),
);

it.effect(
  "a list stands in one section, and its watchers hear it move: In line until any of it starts, Downloading from then on, though between two downloads none runs, and Paused once all that is to come is; downloads that need the user alone leave it in none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const standing = (id: string) => (section: string | undefined) =>
        h.until(id, (r) => r["downloads"]?.["section"] === section);
      {
        // The first ends as had once looked up, so one request finishes it.
        yield* deliveredBefore(h, "s1");
        const { id, key } = yield* h.add(linkOf("SP"));
        const c = yield* h.probeOf(id);
        h.spaced.on = true;
        h.spaced.last = yield* now;
        yield* walk(c, "SP", header("SP"), [
          items(1, 2, (n) => `s${n}`).map((r) => ({ ...r, title: `T${r.position}` })),
        ]);
        yield* c.end(listed("SP", header("SP")));
        yield* standing(id)("inLine");
        const [s1, s2] = yield* h.entryTasks(key, id);
        for (const s of [s1!, s2!]) yield* h.until(s.id, (r) => spacedOut(r, "probe"));
        yield* TestClock.adjust("6 seconds");
        yield* h.wake("spacing");
        yield* (yield* h.probeOf(s1!.id)).end(avProbed("s1"));
        yield* h.until(s1!.id, (r) => r["state"]["_tag"] === "done");
        expect((yield* h.record(s2!.id))!["section"]).toBe("inLine");
        yield* standing(id)("downloading");
        h.spaced.on = false;
      }
      const { id, tasks } = yield* playlistOf(h, [
        ["v1", "fetching"],
        ["v2", "fetching"],
        ["v3", "gone"],
      ]);
      const standsIn = standing(id);
      const [v1, v2] = tasks.map((t) => t.id);
      yield* standsIn("downloading");
      yield* h.write(v1!, { want: "paused" });
      expect((yield* h.record(id))!["downloads"]["section"]).toBe("downloading");
      yield* h.write(v2!, { want: "paused" });
      yield* standsIn("paused");
      yield* h.write(v1!, { want: "go" });
      yield* standsIn("downloading");
      // Both cancelled, only the failed one is left, which stands for itself.
      for (const t of [v1!, v2!]) yield* h.write(t, { want: "cancelled" });
      yield* standsIn(undefined);
    }),
);

it.effect(
  "a list paused while it is still looked up pauses the downloads it added, but one paused before keeps its own pause past the list's Resume; cancelled, it cancels them all, and removed, it leaves them going",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const started = (l: string) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf(l));
          const c = yield* h.probeOf(id);
          const rows = items(1, 3, (n) => `${l.toLowerCase()}${n}`);
          yield* walk(c, l, header(l), [rows.map((r) => ({ ...r, title: `T${r.position}` }))]);
          const wants = Effect.map(h.entryTasks(key, id), (ts) => ts.map((t) => t.want));
          return { id, wants, tasks: yield* h.entryTasks(key, id) };
        });
      const one = yield* started("ONE");
      yield* h.write(one.tasks[0]!.id, { want: "paused" });
      yield* h.write(one.id, { want: "paused" });
      expect(yield* one.wants).toEqual(["paused", "paused", "paused"]);
      // Paused again with one of them let go since, it holds that one too.
      yield* h.write(one.tasks[1]!.id, { want: "go" });
      yield* h.write(one.id, { want: "paused" });
      expect(yield* one.wants).toEqual(["paused", "paused", "paused"]);
      yield* h.write(one.id, { want: "go" });
      expect(yield* one.wants).toEqual(["paused", "go", "go"]);
      yield* h.write(one.id, { want: "cancelled" });
      expect(yield* one.wants).toEqual(["cancelled", "cancelled", "cancelled"]);
      const two = yield* started("TWO");
      const before = yield* two.wants;
      yield* h.write(two.id, { remove: true });
      expect(yield* two.wants).toEqual(before);
    }),
);

// Bug: a list's look-ups below its own page kept going out on the route the
// user had just left, as past a proxy just turned on.
it.effect(
  "a changed route stops every look-up running on the old one, a tab's listing and an entry's look-up under a list as well as a link's own, and each starts again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("CH"), {
        choices: { "filter.date": { after: "2020-01-01" } },
      });
      const c = yield* h.probeOf(id);
      const ch = header("CH", { kind: "channel" });
      yield* walk(
        c,
        "CH",
        ch,
        [[listRow("T", 1, { listKind: "tab", tab: "videos" }), ...items(2, 2)]],
        true,
      );
      yield* c.end(listed("CH", ch));
      const under = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      expect(under).toHaveLength(2);
      const link = yield* h.add(linkOf("v9"));
      const lookUps = [[link.id, undefined], ...under.map((e) => [id, e.id] as const)] as const;
      const running = [];
      for (const [task, on] of lookUps) running.push(stepId((yield* h.probeOf(task, on)).step));
      yield* h.tasks().routeChanged;
      expect([...h.stopped].sort()).toEqual([...running].sort());
      for (const [task, on] of lookUps) yield* h.probeOf(task, on);
    }),
);

it.effect(
  "a list whose look-up fails, or is tried again, still says how many of its downloads are done and where its row stands, with no total while which it keeps is open",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      const l = header("PL", { total: 10 });
      yield* walk(c, "PL", l, [items(1, 3).map((r) => ({ ...r, title: `T${r.position}` }))]);
      expect((yield* h.record(id))!["downloads"]).toMatchObject({ done: 0, total: 10 });
      yield* c.end({ _tag: "gone" });
      const failed = yield* h.until(id, (r) => r["state"]["_tag"] === "failed");
      expect(failed["downloads"]).toEqual({ done: 0, section: "inLine" });
      yield* h.write(id, { retry: true });
      const again = yield* h.until(id, (r) => r["state"]["_tag"] !== "failed");
      expect(again["downloads"]).toMatchObject({ done: 0, section: expect.any(String) });
    }),
);

// Bug: the answer took the list on past a page all looked up, and nothing
// counted the page's days until the next look-up ended, after the page's own
// downloads.
it.effect(
  "a finished file of an answered page is delivered under its day's number while the list goes on past the page, no look-up having ended since the answer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const folder = path.join(h.dir, "courses");
      const { id, key } = yield* h.add(linkOf("CL"), {
        choices: {
          kind: "images",
          entries: "ask",
          libraryType: "courses",
          folder,
          "names.item": "{place} {title}",
        },
      });
      const cl = header("CL", { newestFirst: true, title: "Course" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CL", cl, [items(1, 4)]);
      yield* c.end(listed("CL", cl));
      const entryOf = (v: string) =>
        Effect.map(
          h.library.entriesOf({ site: SITE, id: "CL" }),
          (es) => es.find((e) => e.leadsTo.id === v)!.id,
        );
      for (const [v, date] of [
        ["v1", "2026-01-04"],
        ["v2", "2026-01-04"],
        ["v3", "2026-01-03"],
      ] as const)
        yield* (yield* h.probeOf(id, yield* entryOf(v))).end(imageProbed(v, v, date));
      yield* h.until(id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).every((st) => st["kind"] !== "entry_probe"),
      );
      const answer = answering(yield* openQuestion(h, id), {
        keep: { allBut: [] },
        sizeOk: true,
      });
      expect((yield* send(h, answer)).skipped).toEqual([]);
      const task = (yield* h.entryTasks(key, id)).find((t) => t.link === linkOf("v1"))!.id;
      yield* h.until(task, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).some(
          (st) => st["kind"] === "fetch" && st["state"] === "running",
        ),
      );
      yield* downloaded(h.fetches.find((f) => f.step.task === task)!);
      const r = yield* h.until(
        task,
        (x) =>
          x["state"]["_tag"] === "done" || x["state"]["wait"]?.["hold"]?.["code"] === "day_open",
      );
      expect(r["state"]["_tag"]).toBe("done");
      expect(
        fs.readdirSync(folder, { recursive: true }).map((f) => path.basename(`${f}`)),
      ).toContain("20260104.2 v1.jpg");
    }),
);

// A number stays for good, and older posts an earlier add listed prove
// nothing of a day this listing is still partway through.
it.effect(
  "a day a newest-first list is still listing is numbered oldest first, though an earlier add listed the days before it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const cl = header("CL", { newestFirst: true });
      const old = (from: number) => [
        dated("o1", from, "2026-01-02"),
        dated("o2", from + 1, "2026-01-01"),
      ];
      const first = yield* h.add(linkOf("CL"));
      const c1 = yield* h.probeOf(first.id);
      yield* walk(c1, "CL", cl, [old(1)], true);
      yield* c1.end(listed("CL", cl));
      const countOf = (v: string) =>
        Effect.map(
          h.library.entriesOf({ site: SITE, id: "CL" }),
          (entries) => entries.find((e) => e.leadsTo.id === v)!.numbers.date?.count,
        );
      // Its end counts every day known, so the second add comes after it.
      yield* h.until(first.id, () => Effect.map(countOf("o2"), (n) => n !== undefined));
      const { id } = yield* h.add(linkOf("CL"), { again: true });
      const c2 = yield* h.probeOf(id);
      const day = "2026-02-01";
      yield* walk(c2, "CL", cl, [[dated("n1", 1, day)], [dated("n2", 2, day), ...old(3)]], true);
      yield* c2.end(listed("CL", cl));
      expect([yield* countOf("n1"), yield* countOf("n2")]).toEqual([2, 1]);
    }),
);

// ---- Downloads' finished part (ARCHITECTURE.md, Waits, "Each finished or
// cancelled task has one row"): the rows `finishedRow` names, and what their
// Remove reaches.

type Setup = Effect.Success<typeof setup>;
const nameOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);
// The finished part's rows under `w`, each named by its link's last part, read
// two to a page to the end.
const rowsOf = (
  h: Setup,
  w: Omit<TaskWhere, "finishedRow"> = {},
  sort: TaskSort = "ended",
  reverse = false,
) =>
  Effect.gen(function* () {
    const names: Array<string> = [];
    let after: string | undefined;
    do {
      const p = yield* h.tasks().page({ ...w, finishedRow: true }, sort, after, 2, reverse);
      if (p === undefined) throw new Error(`not a page: ${after}`);
      names.push(...p.rows.map(({ t }) => nameOf((JSON.parse(t.input) as { url: string }).url)));
      after = p.next;
    } while (after !== undefined);
    return names;
  });
// Ends the task of `v` done, a minute after what ended before it, with a
// file of `size` bytes.
const finished = (h: Setup, task: string, v: string, size = 5) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    yield* (yield* h.probeOf(task)).end(imageProbed(v, v));
    yield* h.until(task, () => h.fetches.some((f) => f.step.task === task));
    const c = h.fetches.find((f) => f.step.task === task)!;
    const file = path.join(c.work, "i1.jpg");
    fs.writeFileSync(file, "x".repeat(size));
    yield* c.end({ _tag: "done", value: [{ format: "i1", parts: ["image:1"], path: file }] });
    yield* h.until(task, (r) => r["state"]["_tag"] === "done");
  });
// Cancels a task a minute after what ended before it.
const cancelled = (h: Setup, task: string) =>
  Effect.gen(function* () {
    yield* TestClock.adjust("1 minute");
    yield* h.write(task, { want: "cancelled" });
    yield* h.until(task, (r) => r["state"]["_tag"] === "cancelled");
  });
// A download of `v` by itself, done.
const alone = (h: Setup, v: string, size?: number) =>
  Effect.gen(function* () {
    const { id } = yield* h.add(linkOf(v));
    yield* finished(h, id, v, size);
    return id;
  });
// List `l`, titled apart from its link, walked to its end by the task
// `id`, with the tasks of its entries by name.
const walkedBy = (h: Setup, id: string, l: string, vs: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const c = yield* h.probeOf(id);
    const head = header(l, { title: `The ${l} show` });
    yield* walk(c, l, head, [items(1, vs.length, (n) => vs[n - 1]!)], true);
    yield* c.end(listed(l, head));
    yield* h.until(id, (r) => r["state"]["_tag"] === "done");
    const own = yield* h.sql<{ id: string; input: string }>`
      SELECT t.id, t.input FROM tasks_tasks t JOIN tasks_decisions d ON d.task = t.id
      WHERE d.walk_task = ${id}`;
    return Object.fromEntries(
      own.map((t) => [nameOf((JSON.parse(t.input) as { url: string }).url), t.id]),
    ) as Readonly<Record<string, string>>;
  });
const listOf = (h: Setup, l: string, vs: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { id } = yield* h.add(linkOf(l));
    return { id, of: yield* walkedBy(h, id, l, vs) };
  });

it.effect(
  "a list is one row of the finished part, where its last download ended, only once nothing of it is to come: its finished downloads have no row, a failed one keeps none back, and a retry takes the row away until it ends again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, of } = yield* listOf(h, "PL", ["v1", "v2", "v3"]);
      yield* finished(h, of["v1"]!, "v1");
      yield* (yield* h.probeOf(of["v3"]!)).end({ _tag: "gone" });
      yield* h.until(of["v3"]!, (r) => r["state"]["_tag"] === "failed");
      yield* alone(h, "one");
      expect(yield* rowsOf(h)).toEqual(["one"]);
      yield* cancelled(h, of["v2"]!);
      yield* alone(h, "two");
      expect(yield* rowsOf(h)).toEqual(["two", "PL", "one"]);
      expect(yield* rowsOf(h, {}, "ended_oldest")).toEqual(["one", "PL", "two"]);
      // The page's order is the end its record says.
      expect((yield* h.record(id))["state"]["ended"]).toBe(
        (yield* h.record(of["v2"]!))["state"]["ended"],
      );
      yield* h.write(of["v2"]!, { retry: true });
      yield* h.until(of["v2"]!, (r) => r["state"]["_tag"] !== "cancelled");
      expect(yield* rowsOf(h)).toEqual(["two", "one"]);
      yield* cancelled(h, of["v2"]!);
      expect(yield* rowsOf(h)).toEqual(["PL", "two", "one"]);
      // Paused is still to come.
      yield* h.write(of["v2"]!, { retry: true });
      yield* h.write(of["v2"]!, { want: "paused" });
      yield* h.until(of["v2"]!, (r) => r["section"] === "paused");
      expect(yield* rowsOf(h)).toEqual(["two", "one"]);
    }),
);

it.effect(
  "a list's video never looked up is found and sorted by the title its listing gave, as its row shows it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      const head = header("PL");
      const titles = ["Windmill", "Harbour"];
      yield* walk(c, "PL", head, [items(1, 2).map((r, i) => ({ ...r, title: titles[i]! }))], true);
      yield* c.end(listed("PL", head));
      yield* h.until(id, (r) => r["state"]["_tag"] === "done");
      const of = yield* h.sql<{ id: string }>`SELECT task AS id FROM tasks_decisions
        WHERE walk_task = ${id} ORDER BY position`;
      for (const t of of) yield* cancelled(h, t.id);
      const shown = (w: TaskWhere, sort: TaskSort) =>
        Effect.gen(function* () {
          const p = yield* h.tasks().page({ origin: [id], ...w }, sort, undefined, 10);
          return yield* Effect.forEach(p!.rows, ({ t }) =>
            Effect.map(h.record(t.id), (r) => r["summary"]?.["title"]),
          );
        });
      expect(yield* shown({ text: "harb" }, "added")).toEqual(["Harbour"]);
      expect(yield* shown({}, "name")).toEqual(["Harbour", "Windmill"]);
    }),
);

it.effect(
  "the finished part counted by a filter's values says how many rows each leaves, a list as one however many of its downloads have the value",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, of } = yield* listOf(h, "PL", ["v1", "v2", "v3"]);
      yield* finished(h, of["v1"]!, "v1");
      yield* finished(h, of["v2"]!, "v2");
      const counted = (where: TaskWhere, ...groupBy: ReadonlyArray<TaskGroupKey>) =>
        Effect.map(h.tasks().groups(where, groupBy), (all) => all.map((g) => [g.key, g.count]));
      // While the list goes on it has no row, and what finished of it is counted by the list.
      expect(yield* counted({ finishedRow: true }, "state")).toEqual([]);
      expect(yield* counted({ origin: [id], state: ["done"] }, "origin", "state")).toEqual([
        [{ origin: id, state: "done" }, 2],
      ]);
      yield* cancelled(h, of["v3"]!);
      yield* alone(h, "one");
      const states = yield* counted({ finishedRow: true }, "state");
      expect(states).toHaveLength(2);
      expect(states).toEqual(
        expect.arrayContaining([
          [{ state: "done" }, 2],
          [{ state: "cancelled" }, 1],
        ]),
      );
      expect(yield* rowsOf(h, { state: ["done"] })).toEqual(["one", "PL"]);
      expect(yield* rowsOf(h, { state: ["cancelled"] })).toEqual(["PL"]);
    }),
);

// Bug: a wait counted a done list's own task beside its downloads, so a list
// of 2 said 3 done.
it.effect(
  "a wait counts a done list's downloads and never its own task, at any depth, so none once they are removed; a list that failed after it started some counts beside them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const waited = (id: string) =>
        Effect.gen(function* () {
          const ids = yield* h.tasks().taskIdsOf({ _tag: "task", id });
          const { settled, groups } = yield* h.tasks().waitAnswer(ids, 20);
          return { settled, groups: groups.map((g) => [g.key, [...g.of.where.ids].sort()]) };
        });
      const outer = yield* listOf(h, "OUT", ["v1", "IN"]);
      const inner = yield* walkedBy(h, outer.of["IN"]!, "IN", ["n1", "n2"]);
      const made = { v1: outer.of["v1"]!, n1: inner["n1"]!, n2: inner["n2"]! };
      for (const [v, id] of Object.entries(made)) yield* finished(h, id, v);
      expect(yield* waited(outer.id)).toEqual({
        settled: true,
        groups: [[{ state: "done" }, Object.values(made).sort()]],
      });
      for (const id of Object.values(made)) yield* h.write(id, { remove: true });
      expect(yield* waited(outer.id)).toEqual({ settled: true, groups: [] });

      // Listed on past its first page, which failed.
      yield* h.loadLimit(1);
      const late = yield* h.add(linkOf("PG"));
      const pg = header("PG");
      const first = yield* h.probeOf(late.id);
      yield* walk(first, "PG", pg, [items(1, 2, (n) => `g${n}`)]);
      yield* h.until(late.id, (r) => notice(r, "kept_first") !== undefined);
      yield* h.write(late.id, { rest: { sizeOk: true } });
      yield* first.end(listed("PG", pg));
      yield* (yield* h.probeOf(late.id)).end(failedTab);
      yield* h.until(late.id, (r) => r["state"]["_tag"] === "failed");
      const { groups } = yield* waited(late.id);
      expect(groups).toContainEqual([{ state: "failed", failure: "engine_error" }, [late.id]]);
      const others = groups.flatMap(([key, ids]) =>
        (key as Obj)["state"] === "failed" ? [] : (ids as ReadonlyArray<string>),
      );
      const started = (yield* h.entryTasks(late.key, late.id)).map((t) => t.id);
      expect(started.length).toBeGreaterThan(0);
      expect([...others].sort()).toEqual(started.sort());
    }),
);

it.effect(
  "a list inside a list is under the outer one's row, and once a list's task is removed what it stood for has rows of its own, which a watch of the rows hears",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const outer = yield* listOf(h, "OUT", ["v1", "IN"]);
      const inner = yield* walkedBy(h, outer.of["IN"]!, "IN", ["n1", "n2"]);
      yield* finished(h, inner["n1"]!, "n1");
      yield* finished(h, outer.of["v1"]!, "v1");
      expect(yield* rowsOf(h)).toEqual([]);
      yield* finished(h, inner["n2"]!, "n2");
      expect(yield* rowsOf(h)).toEqual(["OUT"]);
      const removed = (id: string) =>
        Effect.gen(function* () {
          const at = h.hub.current();
          yield* h.write(id, { remove: true });
          return yield* changesSince(h, at);
        });
      const first = yield* removed(outer.id);
      expect(yield* rowsOf(h)).toEqual(["IN", "v1"]);
      for (const id of [outer.of["IN"]!, outer.of["v1"]!]) expect(first).toContain(`task:${id}`);
      const second = yield* removed(outer.of["IN"]!);
      expect(yield* rowsOf(h)).toEqual(["n2", "v1", "n1"]);
      for (const id of [inner["n1"]!, inner["n2"]!]) expect(second).toContain(`task:${id}`);
    }),
);

// Bug: the pause wrote each download again after its own list had paused it, so
// it read as one paused by itself.
it.effect(
  "Pause on a set that reaches a list and its downloads, then Resume on the list, lets its downloads go, but for one paused by itself before; one resumed in a paused list is paused again by a Pause that names the list, the download or the outer list, and goes with the list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const outer = yield* listOf(h, "OUT", ["v1", "IN"]);
      const inner = outer.of["IN"]!;
      const c = yield* h.probeOf(inner);
      yield* walk(c, "IN", header("IN"), [items(1, 3, (n) => `n${n}`)]);
      const tasks = yield* h.sql<{ id: string; input: string }>`
        SELECT t.id, t.input FROM tasks_tasks t JOIN tasks_decisions d ON d.task = t.id
        WHERE d.walk_task = ${inner}`;
      const [n1, n2] = ["n1", "n2"].map(
        (n) => tasks.find((t) => nameOf((JSON.parse(t.input) as { url: string }).url) === n)!.id,
      ) as [string, string];
      const paused = Effect.forEach([outer.of["v1"]!, inner, n1, n2], (id) =>
        Effect.map(h.record(id), (r) => r["state"]["wait"]?.["_tag"] === "paused"),
      );
      const pauseSet = (where: { origin: Array<string> } | { ids: Array<string> }) =>
        h
          .tasks()
          .writeItem({ _tag: "task", where }, { want: "paused" }, undefined, h.session, false);
      yield* h.write(n2, { want: "paused" });
      yield* pauseSet({ origin: [outer.id] });
      expect(yield* paused).toEqual([true, true, true, true]);
      yield* h.write(inner, { want: "go" });
      expect(yield* paused).toEqual([true, false, false, true]);
      for (const where of [
        { ids: [inner, outer.of["v1"]!] },
        { ids: [n1, inner] },
        { origin: [outer.id] },
      ]) {
        yield* h.write(inner, { want: "paused" });
        yield* h.write(n1, { want: "go" });
        expect(yield* paused).toEqual([true, true, false, true]);
        yield* pauseSet(where);
        expect(yield* paused).toEqual([true, true, true, true]);
        yield* h.write(inner, { want: "go" });
        expect(yield* paused).toEqual([true, false, false, true]);
      }
    }),
);

it.effect(
  "a cancelled list has the row of a done one, moving to its last download's end; a failed list has none and the downloads that ended under it have rows of their own until it or one under it is tried again; a list that kept nothing stands for itself, and one with no download left has none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const going = (l: string) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf(l));
          const c = yield* h.probeOf(id);
          const own = (n: number) => `${l.toLowerCase()}${n}`;
          yield* walk(c, l, header(l), [items(1, 2, own)]);
          const [a, b] = yield* h.entryTasks(key, id);
          yield* finished(h, a!.id, own(1));
          return { id, key, c, b: b!.id };
        });
      const stopped = yield* going("CUT");
      yield* cancelled(h, stopped.id);
      yield* h.until(stopped.b, (r) => r["state"]["_tag"] === "cancelled");
      // Picked, its Remove takes its downloads, and its Retry looks the list up again.
      const picked = (yield* h.tasks().setActions({ ids: [stopped.id] }))
        .actions as ReadonlyArray<Rec>;
      const reached = (code: string) => picked.find((a) => a["code"] === code)?.["reach"]["count"];
      expect([reached("remove"), reached("retry")]).toEqual([2, 1]);
      const failed = yield* going("BAD");
      const under = (yield* h.entryTasks(failed.key, failed.id)).map((t) => `task:${t.id}`);
      const fails = (c: (typeof failed)["c"]) =>
        Effect.andThen(
          c.end({ _tag: "gone" }),
          h.until(failed.id, (r) => r["state"]["_tag"] === "failed"),
        );
      yield* cancelled(h, failed.b);
      expect(yield* rowsOf(h)).toEqual(["CUT"]);
      yield* fails(failed.c);
      expect(yield* rowsOf(h)).toEqual(["bad2", "bad1", "CUT"]);
      expect(yield* rowsOf(h, { ids: [failed.b] })).toEqual(["bad2"]);
      yield* h.write(failed.b, { retry: true });
      yield* h.until(failed.b, (r) => r["state"]["_tag"] !== "cancelled");
      expect(yield* rowsOf(h)).toEqual(["CUT"]);
      expect(yield* rowsOf(h, { ids: [under[0]!.slice("task:".length)] })).toEqual([]);
      yield* cancelled(h, failed.b);
      expect(yield* rowsOf(h)).toEqual(["bad2", "bad1", "CUT"]);
      yield* TestClock.adjust("1 minute");
      yield* listOf(h, "NONE", []);
      const emptied = yield* listOf(h, "LEFT", ["x1"]);
      yield* finished(h, emptied.of["x1"]!, "x1");
      const bad = ["bad2", "bad1"];
      expect(yield* rowsOf(h)).toEqual(["LEFT", "NONE", ...bad, "CUT"]);
      yield* h.sql`DELETE FROM tasks_tasks WHERE id = ${emptied.of["x1"]!}`;
      expect(yield* rowsOf(h)).toEqual(["NONE", ...bad, "CUT"]);
      yield* h.write(stopped.b, { retry: true });
      yield* h.until(stopped.b, (r) => r["state"]["_tag"] !== "cancelled");
      expect(yield* rowsOf(h)).toEqual(["NONE", ...bad]);
      yield* cancelled(h, stopped.b);
      expect(yield* rowsOf(h)).toEqual(["CUT", "NONE", ...bad]);
      // Tried again, it fails at its first look-up.
      yield* h.write(failed.id, { retry: true });
      expect(yield* rowsOf(h)).toEqual(["CUT", "NONE"]);
      yield* fails(yield* h.probeOf(failed.id));
      expect(yield* rowsOf(h)).toEqual(["CUT", "NONE", ...bad]);
      // Once the failed list is removed, they keep their rows.
      const at = h.hub.current();
      yield* h.write(failed.id, { remove: true });
      expect(yield* changesSince(h, at)).toEqual(expect.arrayContaining(under));
      expect(yield* rowsOf(h)).toEqual(["CUT", "NONE", ...bad]);
    }),
);

// Bug: a playlist picked while it went lost its own row to Remove, and nobody
// was told that its downloads went on without it.
it.effect(
  "Remove over picked rows leaves out a list with a download still to come and takes what finished of it, as many as it says; one that names the list alone takes it and says how many go on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, of } = yield* listOf(h, "PL", ["v1", "v2", "v3"]);
      yield* finished(h, of["v1"]!, "v1");
      const there = Effect.map(h.tasks().select({ ids: [id, ...Object.values(of)] }), ({ rows }) =>
        rows.map(({ t }) => t.id).toSorted(),
      );
      const removeOf = (ids: ReadonlyArray<string>) =>
        Effect.map(h.tasks().setActions({ ids }), ({ actions }) =>
          (actions as ReadonlyArray<Rec>).find((a) => a["code"] === "remove"),
        );
      const remove = (ref: TaskRef) =>
        Effect.map(h.tasks().writeItem(ref, { remove: true }, undefined, h.session, false), (out) =>
          h.tasks().summarize(out, 1),
        );
      expect(yield* removeOf([id])).toBeUndefined();
      expect(yield* remove({ _tag: "task", where: { ids: [id] } })).toMatchObject({
        changed: [],
        skipped: [{ code: "no_longer_applies", ids: [id] }],
      });
      // Nor does it refuse a call that is made whole or not at all.
      yield* h.tasks().atomically(
        [{ _tag: "task", where: { state: ["done"] } }],
        ([ref]) =>
          Effect.gen(function* () {
            const out = yield* h
              .tasks()
              .writeItem(ref!, { remove: true }, undefined, h.session, true);
            expect([...out.outcomes]).toEqual([[of["v1"], { _tag: "changed" }]]);
          }),
        true,
      );
      const picked = (yield* removeOf([id, of["v1"]!, of["v2"]!]))!;
      expect(picked["reach"]["count"]).toBe(1);
      expect((yield* remove(picked["call"]["batch"][0]["ref"])).changed).toEqual([of["v1"]]);
      const left = [id, of["v2"]!, of["v3"]!].toSorted();
      expect(yield* there).toEqual(left);
      expect(yield* remove({ _tag: "task", id })).toMatchObject({
        changed: [id],
        notices: [{ code: "list_removed_alone", params: { count: 2 } }],
      });
      expect(yield* there).toEqual(left.filter((x) => x !== id));
      // Named with all that is still to come of it, a list goes with that.
      const whole = yield* listOf(h, "ALL", ["w1"]);
      const all = [whole.id, whole.of["w1"]!];
      expect((yield* remove({ _tag: "task", where: { ids: all } })).changed.toSorted()).toEqual(
        all.toSorted(),
      );
    }),
);

it.effect(
  "a filter of the finished part's rows finds a list by any finished or cancelled download under it, one that matches all of it, by the title of any list above that download too; `ids` name the rows",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Text is looked for in a task's own id too, which never holds an i, l, o or u.
      const outer = yield* listOf(h, "OUT", ["v1", "v2", "lost", "IN"]);
      const inner = yield* walkedBy(h, outer.of["IN"]!, "IN", ["inner"]);
      yield* finished(h, outer.of["v1"]!, "v1");
      yield* finished(h, inner["inner"]!, "inner");
      const one = yield* alone(h, "one");
      yield* (yield* h.probeOf(outer.of["lost"]!)).end({ _tag: "gone" });
      yield* h.until(outer.of["lost"]!, (r) => r["state"]["_tag"] === "failed");
      const middle = (yield* h.record(one))["state"]["ended"] as string;
      yield* cancelled(h, outer.of["v2"]!);
      const both = ["OUT", "one"];
      expect(yield* rowsOf(h, { site: [SITE] })).toEqual(both);
      expect(yield* rowsOf(h, { site: ["youtube"] })).toEqual([]);
      expect(yield* rowsOf(h, { state: ["done"] })).toEqual(both);
      expect(yield* rowsOf(h, { state: ["cancelled"] })).toEqual(["OUT"]);
      expect(yield* rowsOf(h, { state: ["failed"] })).toEqual([]);
      expect(yield* rowsOf(h, { ended: { before: middle } })).toEqual(["OUT"]);
      expect(yield* rowsOf(h, { ended: { after: middle } })).toEqual(both);
      // Its cancelled one ended since and its done ones before: no one download is both.
      expect(yield* rowsOf(h, { state: ["done"], ended: { after: middle } })).toEqual(["one"]);
      expect(yield* rowsOf(h, { text: "inner" })).toEqual(["OUT"]);
      expect(yield* rowsOf(h, { text: "the in show" })).toEqual(["OUT"]);
      // The failed one is no part of it, though its name is found elsewhere.
      expect(yield* rowsOf(h, { text: "lost" })).toEqual([]);
      const found = yield* h.tasks().select({ section: ["done"], text: "the out show" });
      expect(found.rows.map(({ t }) => t.id).toSorted()).toEqual(
        [outer.of["v1"]!, outer.of["v2"]!, inner["inner"]!].toSorted(),
      );
      expect(yield* rowsOf(h, { ids: [outer.id] })).toEqual(["OUT"]);
      expect(yield* rowsOf(h, { ids: [outer.id], state: ["cancelled"] })).toEqual(["OUT"]);
      expect(yield* rowsOf(h, { ids: [outer.of["v1"]!, one] })).toEqual(["one"]);
    }),
);

// Bug: with thousands in Downloads each look at all of them read past every
// offer, tens of KB each, and each change read the task of every pasted link,
// so on Windows a Resume of many stood still; then still the task of every
// pasted link that waits, so with thousands of them it did on any system.
it.effect(
  "a look at every download, or an order over the finished ones, reads no offer, and a download's change reads neither a list's entries nobody has looked up nor any pasted link that waits but those a look-up still shows",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { of } = yield* listOf(h, "PL", ["v1", "v2"]);
      yield* finished(h, of["v1"]!, "v1");
      const one = yield* alone(h, "one");
      const looks = yield* plansMade;
      expect((yield* h.tasks().select({ state: ["done", "queued"] })).rows.length).toBeGreaterThan(
        2,
      );
      yield* h.tasks().setActions({ finishedRow: true });
      const look = yield* looks(h);
      expect(look.some((p) => p.steps.some((d) => /^SCAN t\b/.test(d)))).toBe(true);
      expect(look.filter((p) => /\bf\.(offer|fetch_data)\b/.test(p.asks))).toEqual([]);
      const offers = look.flatMap((p) => p.steps).filter((d) => /^(SCAN|SEARCH) f\b/.test(d));
      expect(offers.filter((d) => !d.includes("tasks_offers_light"))).toEqual([]);
      // Nor an order over all that is finished: the index holds what it goes by.
      const orders = yield* plansMade;
      for (const sort of ["name", "site", "channel", "quality"] as const)
        yield* rowsOf(h, {}, sort);
      const reads = (yield* orders(h)).flatMap((p) => p.steps.filter((d) => /offers/.test(d)));
      expect(reads).toContain(
        "SEARCH tasks_offers USING COVERING INDEX tasks_offers_words (task=?)",
      );
      expect(reads.filter((d) => !/tasks_offers_(light|words)/.test(d))).toEqual([]);
      const change = yield* plansMade;
      yield* h.write(one, { retry: true });
      const asked = (yield* change(h)).filter((p) => p.asks.includes("tasks_adds_look_ups"));
      // Only links an older core noted nothing of are read one by one, by a
      // change and by each link added (`unendedOf`).
      expect(yield* h.sql`SELECT id FROM tasks_tasks WHERE link_item IS NULL`).toEqual([]);
      // A paste stays a look-up once downloaded, its links then covered.
      expect(asked.filter((p) => !p.asks.includes("i.covered IS NULL"))).toEqual([]);
      const steps = asked.flatMap((p) => p.steps);
      expect(
        [
          ...new Set(steps.filter((d) => /^(SCAN|SEARCH) (i|t|tasks_tasks)\b|look_ups/.test(d))),
        ].toSorted(),
      ).toEqual([
        "SCAN a USING INDEX tasks_adds_look_ups",
        "SEARCH i USING COVERING INDEX tasks_tasks_by_item (item_site=? AND item_id=?)",
        "SEARCH i USING INDEX tasks_tasks_by_link_item (link_item=?)",
        "SEARCH i USING INDEX tasks_tasks_unread_by_add (add_key=?)",
        "SEARCH t USING INTEGER PRIMARY KEY (rowid=?)",
      ]);
    }),
);

it.effect(
  "5,000 finished downloads, a list of 300 among them, page to the end with each row once, though one on a page read goes and another ends meanwhile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, of } = yield* listOf(h, "PL", ["v1"]);
      yield* finished(h, of["v1"]!, "v1");
      // Copies of the finished download: the list's own, ended before it, and the rest alone.
      yield* h.sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4999)
        INSERT INTO tasks_tasks (id, add_key, input, pin, item_site, item_id, added, ended,
          end_state)
        SELECT 'copy' || i, add_key, input, pin, item_site, item_id, added + i, ended - i,
          CASE WHEN i % 10 = 0 THEN 'cancelled' ELSE 'done' END
        FROM n JOIN tasks_tasks ON id = ${of["v1"]!}`;
      yield* h.sql`INSERT INTO tasks_offers (task, epoch, offer)
        SELECT t.id, t.epoch, f.offer FROM tasks_tasks t JOIN tasks_offers f ON f.task = ${of["v1"]!} WHERE t.id LIKE 'copy%'`;
      yield* h.sql`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 299)
        INSERT INTO tasks_decisions (add_key, entry, list_site, list_id, leads_site, leads_id,
          is_list, link, walk_task, walk_epoch, at, decision, task, position, kind)
        SELECT add_key, 'copy' || i, list_site, list_id, leads_site, leads_id, is_list, link,
          walk_task, walk_epoch, at, decision, 'copy' || i, position + i, kind
        FROM n JOIN tasks_decisions ON task = ${of["v1"]!}`;
      const page = (after: string | undefined) =>
        Effect.map(h.tasks().page({ finishedRow: true }, "ended", after, 1000), (p) => ({
          ids: p!.rows.map(({ t }) => t.id),
          next: p!.next,
        }));
      const got = yield* page(undefined);
      expect(got.ids.slice(0, 2)).toEqual([id, "copy300"]);
      yield* h.write("copy300", { remove: true });
      yield* alone(h, "later");
      const all = [...got.ids];
      for (let next = got.next; next !== undefined;) {
        const p = yield* page(next);
        all.push(...p.ids);
        next = p.next;
      }
      expect(all).toEqual([id, ...Array.from({ length: 4700 }, (_, i) => `copy${300 + i}`)]);
    }),
);

it.effect(
  "the finished part's Remove, and that of a list's own record there, take the finished and cancelled downloads that match, a list that kept nothing among them, and count those; a failed one and what a list still going holds stay, and a list with none left has no row",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const there = (ids: ReadonlyArray<string>) =>
        Effect.map(h.tasks().select({ ids }), ({ rows }) => rows.map(({ t }) => t.id).toSorted());
      const removeOf = (actions: ReadonlyArray<unknown>) =>
        (actions as ReadonlyArray<Rec>).find((a) => a["code"] === "remove")!;
      const send = (a: Rec) =>
        Effect.gen(function* () {
          const ref = a["call"]["batch"][0]["ref"] as TaskRef;
          yield* h.tasks().writeItem(ref, { remove: true }, undefined, h.session, false);
        });
      const removeAll = (w: Omit<TaskWhere, "finishedRow">, count: number) =>
        Effect.gen(function* () {
          const a = removeOf((yield* h.tasks().setActions({ ...w, finishedRow: true })).actions);
          expect(a["reach"]["count"]).toBe(count);
          yield* send(a);
        });
      const outer = yield* listOf(h, "OUT", ["v1", "v2", "v3", "IN", "NONE"]);
      const inner = yield* walkedBy(h, outer.of["IN"]!, "IN", ["n1"]);
      yield* walkedBy(h, outer.of["NONE"]!, "NONE", []);
      const { v1, v2, v3, NONE } = outer.of as Record<"v1" | "v2" | "v3" | "NONE", string>;
      yield* finished(h, v1, "v1");
      yield* finished(h, inner["n1"]!, "n1");
      yield* cancelled(h, v2);
      yield* (yield* h.probeOf(v3)).end({ _tag: "gone" });
      yield* h.until(v3, (r) => r["state"]["_tag"] === "failed");
      const one = yield* alone(h, "one");
      const going = yield* listOf(h, "GO", ["g1", "g2"]);
      yield* finished(h, going.of["g1"]!, "g1");
      expect((yield* h.tasks().setActions({ finishedRow: true })).total).toBe(2);
      yield* removeAll({ ids: [outer.id], state: ["cancelled"] }, 1);
      const mine = [v1, v2, v3, NONE, inner["n1"]!];
      expect(yield* there(mine)).toEqual([v1, v3, NONE, inner["n1"]!].toSorted());
      const own = removeOf((yield* h.record(outer.id))["actions"]);
      expect(own["reach"]["count"]).toBe(3);
      // A list inside it says the same of its own, by its record and picked by its id.
      const inside = outer.of["IN"]!;
      const reachOf = (actions: ReadonlyArray<unknown>) => removeOf(actions)["reach"]["count"];
      expect(reachOf((yield* h.record(inside))["actions"])).toBe(1);
      const alike = yield* h.tasks().setActions({ ids: [inside, one] });
      expect(reachOf(alike.actions)).toBe(2);
      // Picked beside another row, by their ids.
      const picked = yield* h.tasks().setActions({ ids: [outer.id, one] });
      expect(removeOf(picked.actions)["reach"]["count"]).toBe(4);
      yield* send(own);
      expect(yield* there(mine)).toEqual([v3]);
      expect(yield* rowsOf(h)).toEqual(["one"]);
      yield* removeAll({}, 1);
      expect(yield* there([one, going.of["g1"]!])).toEqual([going.of["g1"]!]);
      yield* h.write(v3, { remove: true });
      expect(yield* rowsOf(h)).toEqual([]);
    }),
);

it.effect(
  "a Remove of a list's finished downloads leaves one that was tried again while the others went",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, of } = yield* listOf(h, "PL", ["v1", "v2"]);
      yield* cancelled(h, of["v1"]!);
      yield* cancelled(h, of["v2"]!);
      // Whichever goes first, the other runs again by then, as a retry of it from elsewhere makes it.
      yield* h.sql`CREATE TRIGGER retried AFTER DELETE ON tasks_tasks BEGIN
        UPDATE tasks_tasks SET ended = NULL, end_state = NULL
        WHERE id IN (${h.sql.literal(`'${of["v1"]!}', '${of["v2"]!}'`)}) AND id <> OLD.id; END`;
      const under = { _tag: "task", where: { under: [id], section: ["done"] } } as TaskRef;
      const { outcomes } = yield* h
        .tasks()
        .writeItem(under, { remove: true }, undefined, h.session, false);
      expect([...outcomes.values()].map((o) => o._tag).toSorted()).toEqual(["changed", "skipped"]);
      const left = yield* h.tasks().select({ ids: [of["v1"]!, of["v2"]!] });
      expect(left.rows).toHaveLength(1);
    }),
);

it.effect(
  "by size, a list stands where the files its downloads made together place it, which its record says; reversed, every order runs the other way, a row that made nothing last still",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* alone(h, "big", 9);
      const { id, of } = yield* listOf(h, "PL", ["v1", "v2"]);
      yield* finished(h, of["v1"]!, "v1", 4);
      yield* finished(h, of["v2"]!, "v2", 3);
      yield* alone(h, "small", 5);
      yield* cancelled(h, (yield* h.add(linkOf("none"))).id);
      expect((yield* h.record(id))["downloads"]["size"]).toBe(7);
      const both = (sort: TaskSort) => Effect.all([rowsOf(h, {}, sort), rowsOf(h, {}, sort, true)]);
      expect(yield* both("largest")).toEqual([
        ["big", "PL", "small", "none"],
        ["small", "PL", "big", "none"],
      ]);
      expect(yield* both("added")).toEqual([
        ["big", "PL", "small", "none"],
        ["none", "small", "PL", "big"],
      ]);
      for (const sort of ["name", "ended", "ended_oldest"] as const) {
        const [there, back] = yield* both(sort);
        expect(back, sort).toEqual(there!.toReversed());
      }
      // Downloads added at once too.
      const at = (reverse: boolean) =>
        Effect.map(
          h.tasks().page({ ids: Object.values(of) }, "added", undefined, 9, reverse),
          (p) => p!.rows.map(({ t }) => t.id),
        );
      expect(yield* at(false)).toEqual([of["v1"], of["v2"]]);
      expect(yield* at(true)).toEqual([of["v2"], of["v1"]]);
    }),
);

it.effect(
  "by site, by channel and by quality, videos by picture size before sounds by bitrate, a row without the value comes last both ways, and alike rows the newest first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Each with what its site said of it and what its file was as it arrived.
      const one = (v: string, site: string, catalog: Rec, arrived: Rec | null, file = false) =>
        Effect.gen(function* () {
          const id = yield* alone(h, v);
          yield* h.sql`UPDATE tasks_tasks SET item_site = ${site} WHERE id = ${id}`;
          yield* h.sql`UPDATE tasks_offers SET offer = json_patch(offer, ${JSON.stringify({
            catalog,
            ...(file ? { file: { sort: "other" } } : {}),
          })}) WHERE task = ${id}`;
          yield* h.sql`UPDATE library_files
            SET arrived = ${arrived === null ? null : JSON.stringify(arrived)}
            WHERE result IN (SELECT result FROM tasks_outputs WHERE task = ${id})`;
        });
      const full = { width: 1920, height: 1080, audioBitrate: 320_000 };
      yield* one("full", "youtube", { uploader: "Channel 10" }, full);
      yield* one("low", "vimeo", { artist: "channel 2" }, { audioBitrate: 128_000 });
      yield* one("song", "vimeo", { uploader: "Zoe" }, { audioCodec: "mp3", bitrate: 256_000 });
      yield* one("again", "youtube", { uploader: "Channel 10" }, full);
      yield* one("small", "archive.org.", { uploader: "Beta" }, { width: 1280, height: 720 });
      yield* one("file", "youtube", {}, null, true);
      yield* cancelled(h, (yield* h.add(linkOf("none"))).id);
      const both = (sort: TaskSort) => Effect.all([rowsOf(h, {}, sort), rowsOf(h, {}, sort, true)]);
      expect(yield* both("quality")).toEqual([
        ["again", "full", "small", "song", "low", "none", "file"],
        ["low", "song", "small", "again", "full", "none", "file"],
      ]);
      // As their names say it, not their keys: Vimeo and YouTube after archive.org.
      expect(yield* both("site")).toEqual([
        ["small", "none", "song", "low", "file", "again", "full"],
        ["file", "again", "full", "song", "low", "none", "small"],
      ]);
      // A link's own file by its host; numbers in a name by their value.
      expect(yield* both("channel")).toEqual([
        ["small", "low", "again", "full", "file", "song", "none"],
        ["song", "file", "again", "full", "low", "small", "none"],
      ]);
    }),
);

it.effect(
  "by status, finished downloads that lack something or whose file is gone come first, then those on a drive away, the whole ones, those whose files were removed and the cancelled, alike ones the newest first; by folder they go by where their files are, a list by the folder that holds all of its downloads', as its record says",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Each with its file in a folder of its own.
      const one = (v: string, folder: string) => Effect.tap(alone(h, v), (id) => put(id, folder));
      const put = (id: string, folder: string) =>
        h.sql`UPDATE library_files SET path = ${`${folder}/${id}.jpg`}
          WHERE result IN (SELECT result FROM tasks_outputs WHERE task = ${id})`;
      const file = (id: string, set: "not_found" | "deleted" | "volume") => {
        const of = h.sql`(SELECT result FROM tasks_outputs WHERE task = ${id})`;
        return set === "deleted"
          ? h.sql`UPDATE library_results SET deleted = made WHERE id IN ${of}`
          : set === "not_found"
            ? h.sql`UPDATE library_files SET not_found = 1 WHERE result IN ${of}`
            : h.sql`UPDATE library_files SET volume = 'unplugged' WHERE result IN ${of}`;
      };
      yield* file(yield* one("gone", "b"), "not_found");
      yield* file(yield* one("away", "zz"), "volume");
      const lacks = yield* one("lacks", "a");
      yield* h.sql`INSERT INTO tasks_notices (id, task, epoch, code, params, at)
        SELECT 'n_lacks', id, epoch, 'better_signed_in', '{}', 1 FROM tasks_tasks WHERE id = ${lacks}`;
      yield* one("whole", "C 10");
      yield* file(yield* one("removed", "d"), "deleted");
      yield* cancelled(h, (yield* h.add(linkOf("stopped"))).id);
      const { id, of } = yield* listOf(h, "PL", ["v1", "v2"]);
      yield* finished(h, of["v1"]!, "v1");
      yield* finished(h, of["v2"]!, "v2");
      yield* put(of["v1"]!, "C 9/PL/one");
      yield* put(of["v2"]!, "C 9/PL/two");
      const both = (sort: TaskSort) => Effect.all([rowsOf(h, {}, sort), rowsOf(h, {}, sort, true)]);
      expect(yield* both("status")).toEqual([
        ["lacks", "gone", "away", "PL", "whole", "removed", "stopped"],
        ["stopped", "removed", "PL", "whole", "away", "lacks", "gone"],
      ]);
      const [there, back] = yield* both("folder");
      const mounted = (rows: ReadonlyArray<string>) => rows.filter((v) => v !== "away");
      expect(mounted(there)).toEqual(["lacks", "gone", "PL", "whole", "removed", "stopped"]);
      expect(mounted(back)).toEqual(["removed", "whole", "PL", "gone", "lacks", "stopped"]);
      expect((yield* h.record(id))["downloads"].folder).toMatch(/C 9.PL$/);
    }),
);

it.effect(
  "by status, every task goes by Downloads' sections: what asks a person, what runs, what is in line, what is paused, then what is over",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* alone(h, "over");
      const paused = yield* h.add(linkOf("paused"));
      yield* h.write(paused.id, { want: "paused" });
      const asks = yield* h.add(linkOf("asks"), { choices: { folder: "ask" } });
      yield* (yield* h.probeOf(asks.id)).end(imageProbed("asks", "asks"));
      yield* h.until(asks.id, (r) => r["state"]["wait"]?.["_tag"] === "question");
      const runs = yield* h.add(linkOf("runs"));
      yield* (yield* h.probeOf(runs.id)).end(imageProbed("runs", "runs"));
      yield* h.until(runs.id, () => h.fetches.some((f) => f.step.task === runs.id));
      const page = yield* h.tasks().page({}, "status", undefined, 10);
      expect(
        page!.rows.map(({ t }) => nameOf((JSON.parse(t.input) as { url: string }).url)),
      ).toEqual(["asks", "runs", "paused", "over"]);
    }),
);

it.effect(
  "a fresh watch of the finished part sends none of what had ended before it, though those rows are its members, so a client that holds only what a watch sends misses them; a page has them all",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, of } = yield* listOf(h, "PL", ["v1"]);
      yield* finished(h, of["v1"]!, "v1");
      const one = yield* alone(h, "one");
      const fresh = yield* h.tasks().watchStart({ finishedRow: true }, undefined);
      expect(fresh.members.toSorted()).toEqual([id, one].toSorted());
      expect(fresh.send).toEqual([]);
      expect(yield* rowsOf(h)).toEqual(["one", "PL"]);
      // Nor does the watch of every download, which the window holds.
      expect((yield* h.tasks().watchStart({}, undefined)).send).toEqual([]);
    }),
);

it.effect("a list's own files wait for its add's start time, though its walk runs at once", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "shows");
    const { id } = yield* h.add(linkOf("SH"), {
      choices: { libraryType: "shows", folder },
      schedule: { _tag: "once", at: "1970-01-01T01:00:00.000000Z" },
    });
    const c = yield* h.probeOf(id);
    const sh = header("SH", { kind: "show", title: "The Show" });
    yield* walk(c, "SH", sh, [items(1, 1)]);
    const offer = listed("SH", sh);
    if (offer._tag !== "done") throw new Error("listed");
    yield* c.end({
      ...offer,
      value: {
        ...offer.value,
        offer: { ...offer.value.offer, thumbnails: [{ id: "best" }] },
      },
    });
    yield* h.until(id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "starts_at");
    expect(h.fetches).toEqual([]);
    expect(h.made).toEqual([]);
    yield* TestClock.adjust("1 hour");
    const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const steps = done["steps"] as ReadonlyArray<Rec>;
    expect(steps.find((x) => x["part"] === "nfo")!["state"]).toBe("done");
  }),
);

it.effect(
  "Change folder… moves only downloads that haven't begun and says how many: from a list's record those the list holds, but one given its own; from several picked, those that still haven't begun as it is sent, a list still looked up and what it adds after included, and those that waited to be asked for their folder go on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id: pl, of } = yield* listOf(h, "PL", ["v1", "v2", "v3", "v4"]);
      const alone = (yield* h.add(linkOf("one"))).id;
      const began = (v: string) =>
        Effect.gen(function* () {
          yield* (yield* h.probeOf(of[v]!)).end(imageProbed(v, v));
          yield* h.until(of[v]!, () => h.fetches.some((f) => f.step.task === of[v]!));
        });
      const folderOf = (id: string) =>
        Effect.map(h.record(id), (r) => r["resolved"]["folder"].value);
      // An action sent as a client sends it, the folder at its slot.
      const move = (actions: ReadonlyArray<Rec>, folder: string) => {
        const a = actions.find((x) => x["code"] === "change_folder")!;
        const { ref, revision } = itemOf(a);
        const patch = { choices: { folder } } as TaskPatch;
        return Effect.map(h.tasks().writeItem(ref, patch, revision, h.session, false), (out) => [
          a["reach"]?.count,
          h.tasks().summarize(out, 1).changed.length,
        ]);
      };
      const [own, lists, picked] = ["own", "lists", "picked"].map((d) => path.join(h.dir, d));

      yield* began("v1");
      const first = yield* folderOf(of["v1"]!);
      expect((yield* h.record(of["v1"]!))["actions"].map((a: Rec) => a["code"])).not.toContain(
        "change_folder",
      );
      yield* move((yield* h.record(of["v2"]!))["actions"], own!);
      yield* move((yield* h.record(pl))["actions"], lists!);
      const all = ["v1", "v2", "v3", "v4"].map((v) => of[v]!);
      expect(yield* Effect.forEach(all, folderOf)).toEqual([first, own, lists, lists]);

      // One picked begins before the folder is chosen: it keeps its own, and isn't counted.
      const set = yield* h.tasks().setActions({ ids: [...all, alone] });
      yield* began("v3");
      expect(yield* move(set.actions, picked!)).toEqual([4, 3]);
      expect(yield* Effect.forEach([...all, alone], folderOf)).toEqual([
        first,
        picked,
        lists,
        picked,
        picked,
      ]);

      // A list still looked up, picked with its downloads: each goes there,
      // one with a folder of its own too, and so does what it adds after.
      const long = yield* h.add(linkOf("LONG"));
      const { walk: rows } = yield* h.probeOf(long.id);
      yield* rows!.list({ site: SITE, id: "LONG" }, header("LONG"));
      const adds = (n: number) =>
        rows!.entries(
          items(n, n, (i) => `w${i}`),
          `c${n}`,
          [],
          0,
          false,
        );
      yield* adds(1);
      yield* adds(2);
      const under = Effect.map(h.entryTasks(long.key, long.id), (ts) => ts.map((t) => t.id));
      const [w1, w2] = yield* under;
      yield* move((yield* h.record(w1!))["actions"], own!);
      const going = yield* h.tasks().setActions({ ids: [long.id, w1!, w2!] });
      expect(yield* move(going.actions, picked!)).toEqual([3, 3]);
      yield* adds(3);
      expect(yield* Effect.forEach(yield* under, folderOf)).toEqual([picked, picked, picked]);

      // Those that wait to be asked for their folder have it, so they go on.
      const asks = yield* Effect.forEach(["q1", "q2"], (v) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf(v), { choices: { folder: "ask" } });
          yield* (yield* h.probeOf(id)).end(imageProbed(v, v));
          yield* h.until(id, (r) => r["state"]["wait"]?.["_tag"] === "question");
          return id;
        }),
      );
      expect(yield* move((yield* h.tasks().setActions({ ids: asks })).actions, own!)).toEqual([
        2, 2,
      ]);
      for (const id of asks) yield* h.until(id, () => h.fetches.some((f) => f.step.task === id));
    }),
);

it.effect(
  "a list's speed limit holds for its downloads but one with its own, those already made and those left when its row is removed included, and whoever watches one that follows it hears of a change",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, pl } = yield* pasteOfTwo(h, { speedLimit: 300_000 });
      yield* h.write(pl, { speedLimit: 100_000 });
      yield* send(h, answering(yield* openQuestion(h, pl), {}));
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      const [a, b] = (yield* h.entryTasks(key, pl))
        .filter((t) => t.link.includes("/a"))
        .map((t) => t.id);
      const follows = (id: string) => Effect.map(h.record(id), (r) => r["followsSpeedLimit"]);
      expect(yield* follows(a!)).toEqual({ limit: 100_000, from: "list", task: pl });
      yield* h.write(b!, { speedLimit: 20_000 });
      const before = h.hub.current();
      yield* h.write(pl, { speedLimit: 150_000 });
      expect(yield* heardSince(h, before)).toContain(`task:${a}`);
      expect(yield* follows(a!)).toEqual({ limit: 150_000, from: "list", task: pl });
      expect(yield* follows(b!)).toEqual({ limit: 20_000, from: "own" });
      yield* h.write(pl, { speedLimit: null });
      expect(yield* follows(a!)).toEqual({ limit: 300_000, from: "add" });
      // The list, whose own look-up is done, follows its add's too.
      const at = h.hub.current();
      yield* h.tasks().writeAdd(key, { speedLimit: 250_000 }, undefined, h.session, false);
      expect(yield* heardSince(h, at)).toContain(`task:${pl}`);
      yield* h.write(pl, { speedLimit: 100_000 });
      yield* h.write(pl, { remove: true });
      expect(yield* follows(a!)).toEqual({ limit: 100_000, from: "own" });
      expect(yield* follows(b!)).toEqual({ limit: 20_000, from: "own" });
    }),
);

// ---- What a list keeps, in the Library (standing.ts, shown.ts).

// Looks `task` up as an image and downloads it.
const gotImage = (h: Effect.Success<typeof setup>, task: string) =>
  Effect.gen(function* () {
    const c = yield* h.probeOf(task);
    const v = linksOf([c])[0]!;
    yield* c.end(imageProbed(v, v));
    yield* h.until(task, () => h.fetches.some((f) => f.step.task === task));
    yield* downloaded(h.fetches.find((f) => f.step.task === task)!);
    yield* h.until(task, (x) => x["state"]["_tag"] === "done");
  });
// Adds a playlist of these items and lists it whole, its entries' tasks by
// their items.
const playlistAdded = (h: Effect.Success<typeof setup>, list: string, vs: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { id, key } = yield* h.add(linkOf(list));
    const c = yield* h.probeOf(id);
    yield* walk(c, list, header(list), [vs.map((v, n) => items(n + 1, n + 1, () => v)[0]!)]);
    yield* c.end(listed(list, header(list)));
    const ts = yield* h.entryTasks(key, id);
    return (v: string) => ts.find((t) => t.link === linkOf(v))!.id;
  });
// Where the Library shows each item, and whose it is.
const inLibrary = (h: Effect.Success<typeof setup>) =>
  Effect.map(
    h.sql<{ id: string; came: string | null; shown: string | null }>`
      SELECT id, came, shown FROM library_items ORDER BY id`,
    (rows) =>
      Object.fromEntries(rows.map((r) => [r.id, `${r.came ?? "a list's"}, ${r.shown ?? "none"}`])),
  );
// Each act a second after the last, so none asks at the moment of another.
const later = TestClock.adjust("1 second");

it.effect(
  "what a playlist downloads is the playlist's, and what a person took out comes back with their own add of it, never with a playlist's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const of = yield* playlistAdded(h, "PL", ["v1", "v2", "v3"]);
      yield* gotImage(h, of("v1"));
      yield* gotImage(h, of("v2"));
      expect(yield* inLibrary(h)).toEqual({
        PL: "added, entry",
        v1: "a list's, inside",
        v2: "a list's, inside",
      });

      yield* later;
      for (const id of ["v1", "v2"]) yield* h.library.takeOut({ site: SITE, id }, yield* now);
      yield* later;
      const ofMore = yield* playlistAdded(h, "PM", ["v1"]);
      yield* (yield* h.probeOf(ofMore("v1"))).end(imageProbed("v1", "v1"));
      yield* h.until(ofMore("v1"), (x) => x["state"]["_tag"] === "done");
      expect(yield* inLibrary(h)).toEqual({
        PL: "added, none",
        PM: "added, none",
        v1: "a list's, taken_out",
        v2: "a list's, taken_out",
      });

      // They have it already, so their add downloads nothing.
      yield* later;
      const { id } = yield* h.add(linkOf("v1"), { again: undefined });
      yield* (yield* h.probeOf(id)).end(imageProbed("v1", "v1"));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* inLibrary(h)).toEqual({
        PL: "added, entry",
        PM: "added, entry",
        v1: "added, inside",
        v2: "a list's, taken_out",
      });

      // Adding a playlist again brings the playlist back, not what they
      // took out of it.
      yield* later;
      yield* h.library.takeOut({ site: SITE, id: "PL" }, yield* now);
      expect((yield* inLibrary(h))["PL"]).toBe("added, taken_out");
      yield* later;
      yield* playlistAdded(h, "PL", ["v1", "v2"]);
      expect(yield* inLibrary(h)).toEqual({
        PL: "added, entry",
        PM: "added, entry",
        v1: "added, inside",
        v2: "a list's, taken_out",
      });
    }),
);

it.effect(
  "what a search found, a playlist too, is the person's own, in the Library by itself, and is also theirs when a playlist brought it first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const found = (list: string, v: string) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf(list));
          const c = yield* h.probeOf(id);
          const sr = header(list, { kind: "search" });
          yield* walk(c, list, sr, [items(1, 1, () => v)]);
          yield* c.end(listed(list, sr));
          return (yield* h.entryTasks(key, id))[0]!.id;
        });
      yield* gotImage(h, yield* found("SR", "v1"));
      expect(yield* inLibrary(h)).toEqual({ SR: "added, none", v1: "added, entry" });

      // Found again after they took it out, it is back, with nothing to download.
      yield* later;
      yield* h.library.takeOut({ site: SITE, id: "v1" }, yield* now);
      yield* later;
      const again = yield* found("SS", "v1");
      yield* (yield* h.probeOf(again)).end(imageProbed("v1", "v1"));
      yield* h.until(again, (x) => x["state"]["_tag"] === "done");
      expect((yield* inLibrary(h))["v1"]).toBe("added, entry");

      // One that came with a playlist is theirs too once a search finds it.
      yield* later;
      const of = yield* playlistAdded(h, "PL", ["v2"]);
      yield* gotImage(h, of("v2"));
      expect((yield* inLibrary(h))["v2"]).toBe("a list's, inside");
      yield* later;
      const also = yield* found("ST", "v2");
      yield* (yield* h.probeOf(also)).end(imageProbed("v2", "v2"));
      yield* h.until(also, (x) => x["state"]["_tag"] === "done");
      expect((yield* inLibrary(h))["v2"]).toBe("added, inside");

      yield* later;
      const add = yield* h.add(linkOf("SU"), { choices: { "filter.tab": ["playlists"] } });
      const c = yield* h.probeOf(add.id);
      const su = header("SU", { kind: "search" });
      yield* walk(c, "SU", su, [[listRow("PF", 1, { listKind: "playlist" })]]);
      yield* c.end(listed("SU", su));
      const [entry] = yield* h.library.entriesOf({ site: SITE, id: "SU" });
      const pf = yield* h.probeOf(add.id, entry!.id);
      yield* walk(pf, "PF", header("PF"), [items(1, 1, () => "v3")]);
      yield* pf.end(listed("PF", header("PF")));
      yield* gotImage(h, (yield* h.entryTasks(add.key, add.id))[0]!.id);
      expect(yield* inLibrary(h)).toMatchObject({
        SU: "added, none",
        PF: "added, entry",
        v3: "a list's, inside",
      });
    }),
);

it.effect(
  "an entry added again is its playlist's, and a file nobody recorded an add of is unknown",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = yield* playlistOf(h, [
        ["v1", "removed"],
        ["v2", "had"],
      ]);
      const { id } = yield* h.add(linkOf("v1"), { facts: { entry: pl.entryOf("v1") } });
      yield* gotImage(h, id);
      expect(yield* inLibrary(h)).toEqual({
        PL: "added, entry",
        v1: "a list's, inside",
        v2: "unknown, inside",
      });
    }),
);
