import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { Fetched, ListHeader, Offer } from "@arroxy/engine/values";
import { decodeStrict } from "@arroxy/contract/decode";
import { AnyRecord, strayActions } from "@arroxy/contract/records";
import { EntryWhere, ItemWhere } from "@arroxy/contract/refs";
import { expect, it } from "@effect/vitest";
import {
  Context,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Option,
  Queue,
  References,
  Result,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { openDatabase } from "../src/db.ts";
import { fileOps } from "../src/files.ts";
import { type Dispatcher, makeDispatcher } from "../src/dispatcher.ts";
import { type FolderState, folderOffline, homesOf, makeHost } from "../src/host.ts";
import { type Change, makeHub } from "../src/hub.ts";
import { type ItemKey, makeLibrary } from "../src/library.ts";
import type { FilesInput, Media } from "../src/media.ts";
import { type Ended, type Failed, type Hold, type StepRef, stepId } from "../src/model.ts";
import { titleOnly } from "../src/names.ts";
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
import { editabilityOf, makeTasks, type TaskPatch, type Tasks } from "../src/tasks.ts";
import { now } from "../src/time.ts";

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
  readonly input: FilesInput;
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
  readonly fromList?: boolean;
  readonly end: (e: SiteEnded<Probed>) => Effect.Effect<void>;
}

// Set on the fiber whose reads of the layers `layerReads` counts, so the
// planning other fibers do meanwhile never adds to them.
const CountsHere = Context.Reference<boolean>("lists.test/CountsHere", {
  defaultValue: () => false,
});

const setup = Effect.gen(function* () {
  const dir = yield* Effect.acquireRelease(
    Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-lists-"))),
    (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
  );
  const db = yield* openDatabase(dir, 1, () => Effect.void);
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
  const host = makeHost(wake, undefined, { home: path.join(dir, "home"), mounts: fixedMounts });
  // Folders a test takes offline: Library's look before it writes there
  // holds, as Host's does for a drive that isn't mounted.
  const offline = new Set<string>();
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
        offline.has(folder)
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
  );
  // Each delivery Library lands goes on `landed` too, by its task.
  const landed = yield* Queue.unbounded<string>();
  // How many item tasks ended done, as Host counts them for feedback asks.
  const finishedCount = { n: 0 };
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
  // `slotted.on`: each probe takes one of Host's probe slots, as Sites'
  // does, held while every slot (and the `extra` its lane may run past
  // them) is taken; off, every probe starts.
  const slotted = { on: false };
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
      }: { link: string; walk?: SitesWalk; item?: ItemKey; fromList?: boolean },
      end: (e: SiteEnded<Probed>) => Effect.Effect<void>,
      extra = 0,
    ) =>
      Effect.gen(function* () {
        const lease = slotted.on ? yield* host.lease("probe", yield* now, extra) : undefined;
        if (lease !== undefined && !("release" in lease))
          return { _tag: "hold", hold: lease } as const;
        if (lease !== undefined) leases.set(stepId(step), lease.release);
        running.add(stepId(step));
        yield* Queue.offer(calls, {
          step,
          seq: hub.current(),
          link,
          ...(walk === undefined ? {} : { walk: guarded(step, walk) }),
          ...(item === undefined ? {} : { item }),
          ...(fromList === undefined ? {} : { fromList }),
          end: (e) =>
            Effect.suspend(() => {
              running.delete(stepId(step));
              return Effect.andThen(release(stepId(step)), end(e));
            }),
        });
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
      Effect.sync(() => {
        running.add(stepId(step));
        fetches.push({
          step,
          picks,
          work,
          end: (e) =>
            Effect.suspend(() => {
              running.delete(stepId(step));
              return end(e);
            }),
        });
        return { _tag: "started" } as const;
      }),
    segments: () => Effect.succeed({ _tag: "started" } as const),
    running: (step: StepRef) => running.has(stepId(step)),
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
    sizeOf: () => undefined,
    forgetSize: () => undefined,
    attemptOf: () => undefined,
    triedOf: () => [],
    taskEnded: () => Effect.void,
    madeBy: (d: FetchData) => ({ engine: d.downloader, identity: d.identity }),
    // The manifest's refusal, by host: a test refuses a site by adding it.
    refuses: (link: string) => refusing.has(new URL(link).host),
    rules,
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
    files: (
      step: StepRef,
      input: FilesInput,
      end: (
        e: Ended<{ files: ReadonlyArray<{ path: string }>; notices: [] }>,
      ) => Effect.Effect<void>,
    ) =>
      Effect.sync(() => {
        const key = `${stepId(step)}/${input.output}`;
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
    running: (step: StepRef, output?: string) =>
      output === undefined
        ? [...making].some((k) => k.startsWith(`${stepId(step)}/`))
        : making.has(`${stepId(step)}/${output}`),
    stop: () => Effect.void,
    progressOf: () => undefined,
    opOf: () => undefined,
    encoderOf: () => undefined,
    containerOf: () => undefined,
  };
  const homes = homesOf("linux", path.join(dir, "home"));
  let tasks: Tasks;
  // Each start's Dispatcher lives in its own scope, which a restart closes,
  // as a crash ends the process: no Dispatcher of an earlier start acts.
  let life: Scope.Closeable | undefined;
  yield* Effect.addFinalizer(() =>
    life === undefined ? Effect.void : Scope.close(life, Exit.void),
  );
  const start = Effect.gen(function* () {
    if (life !== undefined) yield* Scope.close(life, Exit.void);
    life = yield* Scope.make();
    let own: Dispatcher | undefined;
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
        locale: "en-US",
        folderState: host.folderState,
        follow: host.follow,
        volumeOf: host.volumeOf,
        takeBack: host.takeBack,
        at: host.at,
        files: host.files,
        itemDone: () => Effect.sync(() => void finishedCount.n++),
        snapshot: db.snapshot,
      },
      {
        signedIn: () => Effect.succeed(false),
        isOff: () => Effect.succeed(false),
        fixSourceOf: () => Effect.succeed({ _tag: "explore" as const }),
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
    yield* tasks.resumeAll;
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
  // `epoch` when given; one of another epoch stays for later takes.
  const probeOf = (task: string, on?: string, epoch?: number) =>
    Effect.gen(function* () {
      const match = (c: ProbeCall) =>
        c.step.task === task && c.step.on === on && (epoch === undefined || c.step.epoch === epoch);
      const i = stash.findIndex(match);
      if (i >= 0) return stash.splice(i, 1)[0]!;
      for (;;) {
        const c = yield* Queue.take(calls);
        if (match(c)) return c;
        stash.push(c);
      }
    });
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

  const add = (url: string, p: Obj = {}) =>
    Effect.gen(function* () {
      const r = yield* tasks.add({ inputs: [{ _tag: "link", url }], ...p } as never, session);
      if (r._tag !== "created") throw new Error(`not created: ${JSON.stringify(r)}`);
      return { id: r.tasks[0]!.id, key: r.key };
    });
  const write = (id: string, patch: TaskPatch) =>
    Effect.gen(function* () {
      const out = yield* tasks.writeItem({ _tag: "task", id }, patch, undefined, session, false);
      return tasks.summarize(out.outcomes, 1);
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
    nextStarted,
    started,
    entryTasks,
    restart,
    stopped,
    session,
    refusing,
    slotted,
    offline,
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
// (`c<i>`), answering what the walk answered each.
const walk = (
  c: ProbeCall,
  id: string,
  h: ListHeader,
  batches: ReadonlyArray<ReadonlyArray<WalkRow>>,
) =>
  Effect.gen(function* () {
    if (c.walk === undefined) throw new Error(`probe of ${c.link} had no walk`);
    yield* c.walk.list({ site: SITE, id }, h);
    const answers: Array<string> = [];
    for (const [i, rows] of batches.entries()) {
      const a = yield* c.walk.entries(rows, `c${i + 1}`, [], 0);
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

it.effect(
  "a playlist keeps the load limit's first entries, stopping past them; it records every row and offers no Download again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 130 });
      // The load limit ships at 100: the walk asks on past row 100 to learn
      // whether more is left, and stops once row 101 shows it is.
      const answers = yield* walk(c, "PL", pl, [items(1, 50), items(51, 100), items(101, 130)]);
      expect(answers).toEqual(["more", "more", "enough"]);
      yield* c.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "kept_first")?.["params"]).toEqual({
        count: 100,
        of: 130,
        entryWord: "items",
      });
      // Its Download the rest, once the task has ended, is `rest` with `retry`.
      expect(notice(r, "kept_first")?.["actions"][0]["call"]["batch"][0]["patch"]).toEqual({
        rest: {},
        retry: true,
      });
      // A list's task makes no output of its own: nothing to download again.
      expect((r["actions"] as ReadonlyArray<Rec>).map((a) => a["code"])).not.toContain(
        "download_again",
      );
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 100));
      // Every row the listing returned is recorded, kept or not.
      expect(
        (yield* h.library.entriesOf({ site: SITE, id: "PL" })).map((e) => e.leadsTo.id),
      ).toEqual(range(1, 130));
    }),
);

it.effect(
  "a list's task row says it is a list, with its kind as its listing gave it and how many entries its site says it has when it says, on a watch's read",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const listOf = (id: string, total?: number, kind?: "channel") =>
        Effect.gen(function* () {
          const { id: task } = yield* h.add(linkOf(id));
          const c = yield* h.probeOf(task);
          const l = header(id, {
            ...(total === undefined ? {} : { total }),
            ...(kind === undefined ? {} : { kind }),
          });
          yield* walk(c, id, l, [items(1, 10)]);
          yield* c.end(listed(id, l));
          // The record a watch or a page reads, without the offer.
          const r = yield* h.until(task, (x) => x["state"]["_tag"] === "done");
          return r["summary"]["list"];
        });
      // Its kind is the one its listing recorded.
      expect(yield* listOf("PL", 130)).toEqual({
        total: 130,
        kind: "playlist",
        entryWord: "items",
      });
      expect(yield* listOf("PM")).toEqual({ kind: "playlist", entryWord: "items" });
      expect(yield* listOf("CH", undefined, "channel")).toEqual({
        kind: "channel",
        entryWord: "items",
      });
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
      const heardSince = (at: number) =>
        Effect.gen(function* () {
          const es = yield* Stream.runCollect(
            Stream.take((yield* h.hub.since(at))!, h.hub.current() - at),
          ).pipe(Effect.scoped);
          return [...es].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : ""));
        });
      const ofList = { list: [{ site: SITE, id: "PL" }] };
      const c = yield* h.probeOf(id);
      const l = header("PL");
      const from = h.hub.current();
      yield* walk(c, "PL", l, [items(1, 10)]);
      // From its first listing on, before its probe ends.
      expect(yield* heardSince(from)).toContain(`add:${key}`);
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
      expect(yield* heardSince(retried)).toContain(`add:${key}`);
      expect(yield* h.tasks().addInSet(key, ofList)).toBe(false);
      // A list whose listing gave no header is one from its probe's end.
      const pm = yield* h.add(linkOf("PM"));
      const m = yield* h.probeOf(pm.id);
      const ended = h.hub.current();
      yield* m.end(listed("PM", header("PM")));
      yield* h.until(pm.id, () =>
        Effect.scoped(Effect.map(heardSince(ended), (es) => es.includes(`add:${pm.key}`))),
      );
      expect(yield* h.tasks().addInSet(pm.key, { list: [{ site: SITE, id: "PM" }] })).toBe(true);
    }),
);

// The window's search of its rows finds a list's downloads by the
// title of the row they sit under, the list task whose walk added them:
// for a video of a channel's tab, the channel's.
// A list's task that ends done is no finished download; its entries'
// tasks, which haven't ended, are the ones that will be.
it.effect("a list's task that ends done counts no finished download", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    const pl = header("PL", { total: 2 });
    yield* walk(c, "PL", pl, [items(1, 2)]);
    yield* c.end(listed("PL", pl));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(yield* h.entryTasks(key, id)).toHaveLength(2);
    expect(h.finishedCount.n).toBe(0);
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

it.effect(
  "a list's task row keeps its title, by-line and count while Download the rest probes its list again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"));
      const pl = header("PL", {
        total: 130,
        // Its title apart from its catalog fields, as gallery-dl's header gives it.
        title: "Road trip",
        catalog: { uploader: "Ana" },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 50), items(51, 100), items(101, 130)]);
      yield* c.end(listed("PL", pl));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const shown = {
        link: linkOf("PL"),
        title: "Road trip",
        by: "Ana",
        list: { total: 130, kind: "playlist", entryWord: "items" },
      };
      expect(done["summary"]).toEqual(shown);
      yield* h.write(id, { rest: {}, retry: true });
      const again = yield* h.probeOf(id);
      expect((yield* h.record(id))["summary"]).toEqual(shown);
      yield* walk(again, "PL", pl, [items(101, 130)]);
      yield* again.end(listed("PL", pl));
      expect((yield* h.until(id, (x) => x["state"]["_tag"] === "done"))["summary"]).toEqual(shown);
    }),
);

it.effect(
  "a Retry after a cancel goes on within the budget; one after a done walk keeps nothing new",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 60)]);
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      // The batch the walk took when cancelled is dropped.
      expect(yield* c.walk!.entries(items(61, 70), "late", [], 0)).toBe("enough");
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      expect(again.walk?.cursor).toBe("c1");
      expect(yield* walk(again, "PL", pl, [items(61, 100), items(101, 150)])).toEqual([
        "more",
        "enough",
      ]);
      yield* again.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 100));
      yield* h.write(id, { retry: true });
      const third = yield* h.probeOf(id);
      expect(yield* walk(third, "PL", pl, [items(1, 150)])).toEqual(["enough"]);
      yield* third.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(key, id)).length).toBe(100);
    }),
);

// A walk holds its list's task while it readies the tasks it added, so a
// call that holds several tasks takes a list's task before its entries':
// in the other order, each would wait on the other for good.
it.effect("an atomic call over an entry's task and its list's waits for a walk adding it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    yield* c.walk!.list({ site: SITE, id: "PL" }, header("PL"));
    // The walk has added the entry's task and holds the list's.
    const g = yield* h.holdLog((x) => x.type === "task" && x.key !== id);
    const walking = yield* Effect.forkChild(c.walk!.entries(items(1, 1), "c1", [], 0));
    yield* Deferred.await(g.entered);
    expect(h.hub.changingNow().keys).toContain(`task:${id}`);
    const [entry] = yield* h.entryTasks(key, id);
    // The call runs until it waits for a lock: it holds none meanwhile.
    const call = yield* Effect.forkChild(
      h
        .tasks()
        .atomically(
          [
            { _tag: "task", id: entry!.id },
            { _tag: "task", id },
          ],
          () => Effect.void,
        )
        .pipe(Effect.provideService(References.PreventSchedulerYield, true)),
      { startImmediately: true },
    );
    expect(h.hub.changingNow().keys).not.toContain(`task:${entry!.id}`);
    yield* Deferred.succeed(g.go, undefined);
    yield* Fiber.join(walking);
    yield* Fiber.join(call);
  }),
);

// A client reads each event's record as it comes, in the order logged:
// tasks logged one at a time, while the rest are readied, or starting
// before the rest are logged, each cost it a read inside the call.  The
// core readies 64 at a time, letting other work run between: past that,
// the first may start before the batch, which still brings them first.
it.effect(
  "a watcher reads the tasks one call adds in one batch, after their add's change: a paste of several links', none started before it, and the 100 entries' a list's answer keeps",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // The changes a watcher reading all along reads while `call` runs,
      // batch by batch.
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
          const a = yield* call;
          yield* h.hub.publish({ type: "queue", key: done });
          yield* Fiber.join(reading);
          return { a, batches };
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
    }),
);

// The core readies a big paste's tasks a chunk at a time, letting other
// work run between, when the client may disconnect.
it.effect("a paste's tasks are each readied though its caller goes away while they are", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const links = range(1, 200).map((v) => ({ _tag: "link", url: linkOf(v) }));
    const adding = yield* Effect.forkChild(h.tasks().add({ inputs: links } as never, h.session), {
      startImmediately: true,
    });
    // The first probe starts between chunks, while the rest wait their turn.
    yield* h.nextStarted;
    yield* Fiber.interrupt(adding);
    const tasks = yield* h.sql<{ id: string }>`SELECT id FROM tasks_tasks`;
    expect(tasks.length).toBe(200);
    for (const t of tasks) yield* h.probeOf(t.id);
  }),
);

// The shipped tab filter judges a channel's tabs and a search's results
// alone; every other list keeps the lists it holds, as an artist's channel
// under Music keeps its albums.  Each row is judged by the list it sits in.
it.effect(
  "Automatic, a playlist keeps the channels it holds, and a channel among them walks its Videos tab alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // Waits for each entry's decision, and answers them.
      const decided = (es: ReadonlyArray<{ readonly id: string }>) =>
        Effect.gen(function* () {
          const ds = () =>
            Effect.forEach(es, (e) => Effect.map(h.tasks().entryOf(key, e.id), (x) => x?.decision));
          yield* h.until(id, () => Effect.map(ds(), (d) => d.every((x) => x !== undefined)));
          return yield* ds();
        });
      yield* walk(c, "PL", pl, [[listRow("CH", 1, { listKind: "channel" })]]);
      yield* c.end(listed("PL", pl));
      const [ch] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      expect(yield* decided([ch!])).toMatchObject([{ _tag: "kept" }]);
      const channel = yield* h.probeOf(id, ch!.id);
      const chh = header("CH", { kind: "channel" });
      yield* walk(channel, "CH", chh, [
        [
          listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }),
          listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" }),
        ],
      ]);
      yield* channel.end(listed("CH", chh));
      const [videos, shorts] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      expect(yield* decided([videos!, shorts!])).toMatchObject([
        { _tag: "kept" },
        { _tag: "turned_away", reason: { code: "filter", params: { filter: "filter.tab" } } },
      ]);
      const tab = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos", newestFirst: true });
      yield* walk(tab, "CH-videos", vh, [items(1, 2)]);
      yield* tab.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 2));
    }),
);

it.effect("a channel walks its Videos tab and turns its other tabs away", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"));
    const ch = header("CH", { kind: "channel" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "CH", ch, [
      [
        listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }),
        listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" }),
        listRow("CH-playlists", 3, { listKind: "tab", tab: "playlists" }),
      ],
    ]);
    yield* c.end(listed("CH", ch));
    const tabs = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    const videos = tabs.find((e) => e.leadsTo.id === "CH-videos")!;
    // The Videos tab's walk is a probe step of the channel's task, on its entry.
    const tab = yield* h.probeOf(id, videos.id);
    expect(tab.link).toBe(linkOf("CH-videos"));
    const vh = header("CH-videos", { kind: "tab", tab: "videos", newestFirst: true });
    yield* walk(tab, "CH-videos", vh, [items(1, 3)]);
    yield* tab.end(listed("CH-videos", vh));
    const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 3));
    // It kept something, so it says nothing of what the filter turned away.
    expect(notice(done, "nothing_kept")).toBeUndefined();
    // No other tab was walked; each turned away offers Add it again.
    expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
    const shorts = tabs.find((e) => e.leadsTo.id === "CH-shorts")!;
    const away = (yield* h.tasks().entryOf(key, shorts.id))!;
    expect(away.decision).toMatchObject({ _tag: "turned_away", reason: { code: "filter" } });
    expect(away.actions.map((a) => [a.code, (a.call as Obj)["inputs"]])).toEqual([
      ["add_item_again", [{ _tag: "link", url: linkOf("CH-shorts") }]],
    ]);
    // Each entry's task takes its list task's library type pick: a channel's
    // entries are Channels.
    const types = yield* h.sql<{ library_type: string | null }>`
      SELECT library_type FROM tasks_tasks WHERE add_key = ${key}`;
    expect(types.map((t) => t.library_type)).toEqual([
      "channels",
      "channels",
      "channels",
      "channels",
    ]);
    // A Retry walks again the tab the add kept, its entries passed.
    yield* h.write(id, { retry: true });
    const again = yield* h.probeOf(id);
    yield* walk(again, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
    yield* again.end(listed("CH", ch));
    const tabAgain = yield* h.probeOf(id, videos.id);
    // A new video on top; the three it kept come again.
    yield* walk(tabAgain, "CH-videos", vh, [
      [...items(1, 1, () => "v0"), ...items(2, 4, (n) => `v${n - 1}`)],
    ]);
    yield* tabAgain.end(listed("CH-videos", vh));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual([...range(1, 3), "v0"]);
  }),
);

// Under Music a DJ's channel has no Releases tab, and the download
// ended Done with nothing downloaded and no word why.
it.effect(
  "a channel whose tab filter turns every tab away ends with one notice: nothing kept, which filters turned how many entries away",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-shorts", 1, { listKind: "tab", tab: "shorts" }),
          listRow("CH-playlists", 2, { listKind: "tab", tab: "playlists" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      const ns = (r["notices"] as ReadonlyArray<Rec>).filter((n) => n["code"] === "nothing_kept");
      expect(ns.map((n) => n["params"])).toEqual([
        { count: 2, filters: ["filter.tab"], entryWord: "items" },
      ]);
    }),
);

// Bug: the notice took the own list's word, so lists turned away from a
// list whose site calls its entries tracks read as tracks.
it.effect(
  "nothing kept names lists turned away as items, whatever the word of the list they sit in",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("AL"), { choices: { "filter.tab": ["videos"] } });
      const al = header("AL", { kind: "album" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "AL", al, [
        [
          listRow("AL-shorts", 1, { listKind: "tab", tab: "shorts" }),
          listRow("AL-playlists", 2, { listKind: "tab", tab: "playlists" }),
        ],
      ]);
      yield* c.end(listed("AL", al));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "nothing_kept")?.["params"]).toMatchObject({ entryWord: "items" });
    }),
);

// Under Music, a DJ's channel has no Releases tab; it never falls back
// to its Videos tab by itself, and its notice offers them, added once.
it.effect(
  "under Music, a channel whose Automatic tab filter turns every tab away offers Add the channel's videos: a one-off add of the channel under its add's and its own choices, still under Music, with the tab filter on Videos",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Two inputs, so an edit of the channel's task lands on its own layer.
      const added = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("CH") },
            { _tag: "link", url: linkOf("v9") },
          ],
          choices: { libraryType: "music" },
        } as never,
        h.session,
      );
      if (added._tag !== "created") throw new Error("not created");
      const id = added.tasks[0]!.id;
      yield* h.write(id, { choices: { "quality.height": 720 } });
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
              profile: "plain",
              choices: {
                libraryType: "music",
                "quality.height": 720,
                "filter.tab": ["videos"],
                duplicates: "skip_present",
              },
            },
          ],
        ],
      );
      // Music the site rules picked for a YouTube Music link, set in no
      // layer; the channel's own link, which the call adds, picks General.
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
          profile: "plain",
          choices: { libraryType: "music", "filter.tab": ["videos"], duplicates: "skip_present" },
        },
      ]);
    }),
);

it.effect(
  "a list that keeps nothing offers no Add the channel's videos when it isn't a channel, when a filter beside the tab filter turned entries away, when the user set its tab filter, or when its tab filter takes Videos",
  () =>
    Effect.gen(function* () {
      const music = { libraryType: "music" };
      const offered = (r: Rec) => notice(r, "nothing_kept")!["actions"].map((a: Rec) => a["code"]);
      const ch = header("CH", { kind: "channel" });
      const videosTab = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      // A search under Music: Music's tab filter turned its channel and playlist away.
      const h1 = yield* setup;
      const s = yield* h1.add(linkOf("S"), { choices: music });
      const sh = header("S", { kind: "search" });
      const p = yield* h1.probeOf(s.id);
      yield* walk(p, "S", sh, [
        [listRow("S-ch", 1, { listKind: "channel" }), listRow("S-pl", 2, { listKind: "playlist" })],
      ]);
      yield* p.end(listed("S", sh));
      const r1 = yield* h1.until(s.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r1, "nothing_kept")!["params"]).toEqual({
        count: 2,
        filters: ["filter.tab"],
        entryWord: "items",
      });
      expect(offered(r1)).toEqual([]);
      // A channel under Music whose Videos tab Music's tab filter turned
      // away, and whose releases a title filter did.
      const h2 = yield* setup;
      const ch2 = yield* h2.add(linkOf("CH"), {
        choices: { ...music, "filter.title": { excludes: ["v"] } },
      });
      const c = yield* h2.probeOf(ch2.id);
      yield* walk(c, "CH", ch, [
        [videosTab, listRow("CH-releases", 2, { listKind: "tab", tab: "releases" })],
      ]);
      yield* c.end(listed("CH", ch));
      const releases = (yield* h2.library.entriesOf({ site: SITE, id: "CH" })).find(
        (e) => e.leadsTo.id === "CH-releases",
      )!;
      const rh = header("CH-releases", { kind: "tab", tab: "releases" });
      const t = yield* h2.probeOf(ch2.id, releases.id);
      yield* walk(t, "CH-releases", rh, [
        items(1, 2).map((x) => ({ ...x, title: x.leadsTo.id, duration: 60_000 })),
      ]);
      yield* t.end(listed("CH-releases", rh));
      const r2 = yield* h2.until(ch2.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r2, "nothing_kept")!["params"]).toEqual({
        count: 3,
        filters: ["filter.tab", "filter.title"],
        entryWord: "items",
      });
      expect(offered(r2)).toEqual([]);
      // A channel under Music whose tab filter the user set to Releases.
      const h3 = yield* setup;
      const ch3 = yield* h3.add(linkOf("CH"), {
        choices: { ...music, "filter.tab": ["releases"] },
      });
      const c3 = yield* h3.probeOf(ch3.id);
      yield* walk(c3, "CH", ch, [[videosTab]]);
      yield* c3.end(listed("CH", ch));
      const r3 = yield* h3.until(ch3.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r3, "nothing_kept")!["params"]).toEqual({
        count: 1,
        filters: ["filter.tab"],
        entryWord: "items",
      });
      expect(offered(r3)).toEqual([]);
      // A channel with no Videos tab whose tab filter takes Videos, Automatic.
      const h4 = yield* setup;
      const ch4 = yield* h4.add(linkOf("CH"));
      const c4 = yield* h4.probeOf(ch4.id);
      yield* walk(c4, "CH", ch, [[listRow("CH-shorts", 1, { listKind: "tab", tab: "shorts" })]]);
      yield* c4.end(listed("CH", ch));
      const r4 = yield* h4.until(ch4.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r4, "nothing_kept")!["params"]).toEqual({
        count: 1,
        filters: ["filter.tab"],
        entryWord: "items",
      });
      expect(offered(r4)).toEqual([]);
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

// Under the default profile's video kind, an album of songs was turned away
// entry by entry, `wrong_kind`, and ended Done with nothing and no word why.
it.effect(
  "a list whose entries have none of the kind its profile binds says how many it turned away, and offers them as the kind they have, kept entries or none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const song = SONG;
      const clip = CLIP;
      const walked = (list: string, rows: ReadonlyArray<WalkRow>, id: string) =>
        walkedList(h, list, rows, id);
      // Only songs: nothing is downloaded, and the list's task says why.
      const album = yield* h.add(linkOf("AL"), { profile: "builtin.1080p" });
      const r = yield* walked("AL", holding([song, song, song]), album.id);
      expect(yield* h.entryTasks(album.key, album.id)).toEqual([]);
      const n = notice(r, "entries_wrong_kind")!;
      expect(n["params"]).toEqual({
        count: 3,
        kind: "video",
        has: ["audio"],
        keptNone: true,
        entryWord: "items",
      });
      expect(n["actions"].map((a: Rec) => [a["code"], a["params"], takeCall(a, album.id)])).toEqual(
        [["take_kind", { kind: "audio" }, { again: { kind: "audio" } }]],
      );

      // Songs among clips: the clips are kept and the notice counts the
      // songs only; it offers them the same edit, which takes the songs alone.
      const mixed = yield* h.add(linkOf("ML"), { profile: "builtin.1080p" });
      const m = yield* walked("ML", holding([clip, song, clip, song]), mixed.id);
      expect(linksOf(yield* h.entryTasks(mixed.key, mixed.id))).toEqual(["v1", "v3"]);
      const fix = notice(m, "entries_wrong_kind")!;
      expect(fix["params"]).toEqual({
        count: 2,
        kind: "video",
        has: ["audio"],
        keptNone: false,
        entryWord: "items",
      });
      expect(fix["actions"].map((a: Rec) => [a["code"], takeCall(a, mixed.id)])).toEqual([
        ["take_kind", { again: { kind: "audio" } }],
      ]);

      // Songs and silent clips have two kinds between them: the fix takes
      // the list as served.
      const two = yield* h.add(linkOf("TW"), { profile: "builtin.1080p" });
      const t = yield* walked("TW", holding([song, ["picture"]]), two.id);
      expect(notice(t, "entries_wrong_kind")!["params"]).toMatchObject({
        count: 2,
        has: ["audio", "picture"],
      });
      expect(
        notice(t, "entries_wrong_kind")!["actions"].map((a: Rec) => [a["code"], a["params"]]),
      ).toEqual([["take_kind", { kind: "as_served" }]]);

      // Entries with no part at all would fail again as served: no fix.
      const bare = yield* h.add(linkOf("NP"), { profile: "builtin.1080p" });
      const np = yield* walked("NP", holding([[], []]), bare.id);
      expect(notice(np, "entries_wrong_kind")).toMatchObject({
        params: { count: 2, has: [], keptNone: true },
        actions: [],
      });

      // A walk that broke after turning songs away, and completes on Retry
      // with more of them, counts both walks' entries: the first one never
      // reached its notice.
      const broke = yield* h.add(linkOf("BR"), { profile: "builtin.1080p" });
      const first = yield* h.probeOf(broke.id);
      yield* walk(first, "BR", header("BR"), [holding([song, song])]);
      yield* first.end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "the page failed" } },
      });
      yield* h.until(broke.id, (x) => x["state"]["_tag"] === "failed");
      yield* h.write(broke.id, { retry: true });
      const second = yield* h.probeOf(broke.id);
      yield* walk(second, "BR", header("BR"), [holding([song], 3)]);
      yield* second.end(listed("BR", header("BR")));
      const br = yield* h.until(broke.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(br, "entries_wrong_kind")!["params"]).toMatchObject({
        count: 3,
        keptNone: true,
      });

      // A Retry of a list that ended Done decides none of its entries
      // again, and still says why: the album kept nothing, with the fix,
      // and the mixed list skipped its songs.
      yield* h.write(album.id, { retry: true });
      const again = yield* h.probeOf(album.id);
      yield* walk(again, "AL", header("AL"), [holding([song, song, song])]);
      yield* again.end(listed("AL", header("AL")));
      const ra = yield* h.until(
        album.id,
        (x) => x["state"]["_tag"] === "done" && x["epoch"] !== r["epoch"],
      );
      expect(notice(ra, "entries_wrong_kind")).toMatchObject({
        params: { count: 3, keptNone: true },
        actions: [{ code: "take_kind", params: { kind: "audio" } }],
      });
      yield* h.write(mixed.id, { retry: true });
      const mixedAgain = yield* h.probeOf(mixed.id);
      yield* walk(mixedAgain, "ML", header("ML"), [holding([clip, song, clip, song])]);
      yield* mixedAgain.end(listed("ML", header("ML")));
      const rm = yield* h.until(
        mixed.id,
        (x) => x["state"]["_tag"] === "done" && x["epoch"] !== m["epoch"],
      );
      expect(notice(rm, "entries_wrong_kind")!["params"]).toMatchObject({
        count: 2,
        keptNone: false,
      });
    }),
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

// The ids of what a walk turned away never reach a client: the records
// stay small however many entries a list turned away, since agents fail on
// records past about 20 KB.
it.effect(
  "a list of 1000 entries with 900 turned away for their kind keeps its records small, before and after they are taken again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const rows = holding([...Array(900).fill(SONG), ...Array(100).fill(CLIP)]);
      const big = yield* h.add(linkOf("BG"), { profile: "builtin.1080p" });
      const c = yield* h.probeOf(big.id);
      yield* walk(c, "BG", header("BG"), [rows.slice(0, 500), rows.slice(500)]);
      yield* c.end(listed("BG", header("BG")));
      const r = yield* h.until(big.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "entries_wrong_kind")!["params"]["count"]).toBe(900);
      yield* press(h, notice(r, "entries_wrong_kind")!, big.id);
      const again = yield* againOf(h, big.key);
      const sizes = {
        task: JSON.stringify(yield* h.record(big.id)).length,
        add: JSON.stringify(yield* h.tasks().addRecord(big.key, true)).length,
        newAdd: JSON.stringify(yield* h.tasks().addRecord(again.key, true)).length,
      };
      for (const n of Object.values(sizes)) expect(n).toBeLessThan(20_000);
      for (const k of [big.key, again.key]) {
        const facts = (yield* h.tasks().addRecord(k, true))?.["facts"] ?? {};
        expect(Object.keys(facts)).not.toContain("keepOnly");
        expect(Object.keys(facts)).not.toContain("again");
      }
    }),
);

it.effect("a nested list that fails gives the list's task a notice, not a failure", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"));
    const ch = header("CH", { kind: "channel" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
    yield* c.end(listed("CH", ch));
    const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    const tab = yield* h.probeOf(id, videos!.id);
    yield* tab.end({ _tag: "gone" });
    const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const n = notice(r, "list_not_walked")!;
    expect(n["params"]).toEqual({
      entry: videos!.id,
      reason: { code: "gone", params: { site: SITE } },
    });
    // Walk it again: Retry on the ended list task.
    expect(
      (n["actions"] as ReadonlyArray<Rec>).map((a) => [a["code"], a["call"]["batch"][0]["patch"]]),
    ).toEqual([["walk_again", { retry: true }]]);
    // Walking it again walks the tab, and the notice goes.
    yield* h.write(id, n["actions"][0]["call"]["batch"][0]["patch"] as TaskPatch);
    const again = yield* h.probeOf(id);
    yield* walk(again, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
    yield* again.end(listed("CH", ch));
    const tab2 = yield* h.probeOf(id, videos!.id);
    yield* walk(tab2, "CH-videos", header("CH-videos"), [items(1, 1)]);
    yield* tab2.end(listed("CH-videos", header("CH-videos")));
    const walked = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(notice(walked, "list_not_walked")).toBeUndefined();
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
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
const completenessOf = (h: Effect.Success<typeof setup>, key: string) =>
  Effect.map(h.tasks().addRecord(key, true), (a) => a?.["completeness"] as Rec);

it.effect(
  "a nested list gone at one walk and failed at the walk again after a Retry counts as not walked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const tabRow = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[tabRow]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      yield* (yield* h.probeOf(id, videos!.id)).end({ _tag: "gone" });
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* completenessOf(h, key))["notWalked"]["count"]).toBe(0);
      yield* h.write(
        id,
        notice(r, "list_not_walked")!["actions"][0]["call"]["batch"][0]["patch"] as TaskPatch,
      );
      const again = yield* h.probeOf(id);
      yield* walk(again, "CH", ch, [[tabRow]]);
      yield* again.end(listed("CH", ch));
      yield* (yield* h.probeOf(id, videos!.id)).end(failedTab);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* completenessOf(h, key))["notWalked"]["count"]).toBe(1);
    }),
);

it.effect(
  "a nested list one add failed to walk and another add walked is not owed by the list, while the add that failed still owes it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ch = header("CH", { kind: "channel" });
      const tabRow = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      const first = yield* h.add(linkOf("CH"));
      const c = yield* h.probeOf(first.id);
      yield* walk(c, "CH", ch, [[tabRow]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      yield* (yield* h.probeOf(first.id, videos!.id)).end(failedTab);
      yield* h.until(first.id, (x) => x["state"]["_tag"] === "done");
      const list = () =>
        Effect.map(h.tasks().entries.itemRecord({ site: SITE, id: "CH" }), (r) =>
          (strict(r)["list"]["completeness"] as ReadonlyArray<Rec>).map(
            (k) => k["completeness"]["notWalked"]["count"],
          ),
        );
      expect(yield* list()).toEqual([1]);
      const second = yield* h.add(linkOf("CH"), { choices: { "filter.tab": ["videos"] } });
      const c2 = yield* h.probeOf(second.id);
      yield* walk(c2, "CH", ch, [[tabRow]]);
      yield* c2.end(listed("CH", ch));
      const tab = yield* h.probeOf(second.id, videos!.id);
      yield* walk(tab, "CH-videos", header("CH-videos"), [items(1, 1)]);
      yield* tab.end(listed("CH-videos", header("CH-videos")));
      yield* h.until(second.id, (x) => x["state"]["_tag"] === "done");
      expect(yield* list()).toEqual([0]);
      expect((yield* completenessOf(h, first.key))["notWalked"]["count"]).toBe(1);
    }),
);

it.effect("a cancelled walk owes no nested list that failed before it was cancelled", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"), {
      choices: { "filter.tab": ["videos", "shorts"] },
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
    const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    yield* (yield* h.probeOf(id, videos!.id)).end(failedTab);
    yield* h.until(id, () =>
      Effect.map(completenessOf(h, key), (k) => k["notWalked"]["count"] === 1),
    );
    yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
    expect((yield* completenessOf(h, key))["notWalked"]["count"]).toBe(0);
  }),
);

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
        expect.objectContaining({ code: "size_unconfirmed", params: { known: false } }),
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

it.effect("the same item in two lists of one add is two entries, each with its own task", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"));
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
    for (const [e, list] of [
      [a!, "A"],
      [b!, "B"],
    ] as const) {
      const p = yield* h.probeOf(id, e.id);
      yield* walk(p, list, header(list), [
        items(1, 2, (n) => (n === 1 ? "shared" : `${list}${n}`)),
      ]);
      yield* p.end(listed(list, header(list)));
    }
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(["A2", "B2", "shared", "shared"]);
  }),
);

it.effect("an item a list holds twice, or a row a changed list shows again, is decided once", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    // v4 comes again in the second page, the list having shifted by one,
    // and v2 is listed twice in the first.
    yield* walk(c, "PL", pl, [
      [...items(1, 4), { ...items(2, 2)[0]!, position: 5 }],
      [...items(4, 4).map((r) => ({ ...r, position: 6 })), ...items(7, 8)],
    ]);
    yield* c.end(listed("PL", pl));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v3", "v4", "v7", "v8"]);
  }),
);

it.effect(
  "rows past a stop survive a crash; Download the rest keeps them first, then lists on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(yield* walk(c, "PL", pl, [items(1, 120)])).toEqual(["enough"]);
      // The daemon dies before the probe ends.
      yield* h.restart;
      const again = yield* h.probeOf(id);
      expect(again.walk?.cursor).toBe("c1");
      yield* again.walk!.list({ site: SITE, id: "PL" }, pl);
      yield* again.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(key, id)).length).toBe(100);
      yield* h.write(id, { rest: {}, retry: true });
      const third = yield* h.probeOf(id);
      // Rows 101 to 120 were listed: the walk keeps them without listing them
      // again, ahead of what it lists on after them.
      expect(third.walk?.cursor).toBe("c1");
      yield* walk(third, "PL", pl, [items(121, 140)]);
      yield* third.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 140));
    }),
);

it.effect("an entry's task takes a copy of its list task's want, stamp included", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"), { taskWant: "now" });
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", pl, [items(1, 2)]);
    const list = (yield* h.sql<{ want: string; want_at: number }>`
      SELECT want, want_at FROM tasks_tasks WHERE id = ${id}`)[0]!;
    const entries = yield* h.entryTasks(key, id);
    expect(entries.map((e) => [e.want, e.wantAt])).toEqual([
      [list.want, list.want_at],
      [list.want, list.want_at],
    ]);
    expect(list.want).toBe("now");
  }),
);

// A row that leads to an item inside its link, as a post's video does.
it.effect("an entry's probe asks for the item its row leads to, not its link's", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), {
      choices: { "filter.date": { after: "2026-06-01" } },
    });
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    const inside = { site: SITE, id: "PL#u" };
    yield* walk(c, "PL", pl, [[{ ...undated("u", 1), leadsTo: inside }]]);
    yield* c.end(listed("PL", pl));
    const [e] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const p = yield* h.probeOf(id, e!.id);
    expect([p.link, p.item]).toEqual([linkOf("u"), inside]);
  }),
);

it.effect(
  "an item entry's task probes the item its entry leads to, not its link's; a list entry's walks its list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      const inside = { site: SITE, id: "PL#u" };
      yield* walk(c, "PL", pl, [[{ ...undated("u", 1), leadsTo: inside }]]);
      yield* c.end(listed("PL", pl));
      const [task] = yield* h.entryTasks(key, id);
      const p = yield* h.probeOf(task!.id);
      expect([p.link, p.item]).toEqual([linkOf("u"), inside]);
      // Sites is told the task was added by a list, never of a direct add.
      expect([c.fromList, p.fromList]).toEqual([undefined, true]);
      // A list entry, kept and walked, asks for no item inside its link.
      const ch = yield* h.add(linkOf("CH"));
      const chc = yield* h.probeOf(ch.id);
      const chh = header("CH", { kind: "channel" });
      yield* walk(chc, "CH", chh, [[listRow("T", 1, { listKind: "tab", tab: "videos" })]]);
      yield* chc.end(listed("CH", chh));
      const [t] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const nested = yield* h.probeOf(ch.id, t!.id);
      expect([nested.walk === undefined, nested.item]).toEqual([false, undefined]);
    }),
);

it.effect("pausing a list's task stops its walk; Resume lists on from the cursor", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    yield* c.walk!.list({ site: SITE, id: "PL" }, pl);
    yield* c.walk!.entries(items(1, 5), "c1", [], 0);
    yield* h.write(id, { want: "paused" });
    expect(h.stopped).toContain(stepId(c.step));
    // Its entries' tasks have their own wants.
    const entries = yield* h.entryTasks(key, id);
    expect(entries.map((e) => e.want)).toEqual([null, null, null, null, null]);
    yield* h.write(id, { want: "go" });
    const resumed = yield* h.probeOf(id);
    expect(resumed.walk?.cursor).toBe("c1");
    yield* walk(resumed, "PL", pl, [items(6, 7)]);
    yield* resumed.end(listed("PL", pl));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 7));
  }),
);

// A client finds a pasted link's task by its input, never by its
// link's text, which the core may have cleaned.
it.effect(
  "a task's record names its input's place in its add, as the add reports it, the first input's included and a skipped one counted; a task its list added names none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          inputs: [linkOf("PL"), linkOf("PL"), "http://fixture.test/item/x"].map((url) => ({
            _tag: "link",
            url,
          })),
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      expect(r.tasks.map((t) => t.i)).toEqual([0, 2]);
      for (const t of r.tasks) expect((yield* h.record(t.id))["inputIndex"]).toBe(t.i);
      const list = r.tasks[0]!.id;
      const c = yield* h.probeOf(list);
      yield* walk(c, "PL", header("PL"), [items(1, 1)]);
      yield* c.end(listed("PL", header("PL")));
      const [entry] = (yield* h.entryTasks(r.key, list)).filter(
        (t) => !r.tasks.some((x) => x.id === t.id),
      );
      expect(yield* h.record(entry!.id)).not.toHaveProperty("inputIndex");
    }),
);

it.effect(
  "an entry's task names its origin, outermost list first, and its decision; its list task shows its walk",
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
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(p, "CH-videos", vh, [items(1, 1)]);
      const [entry] = yield* h.entryTasks(key, id);
      const [video] = yield* h.library.entriesOf({ site: SITE, id: "CH-videos" });
      const r = yield* h.record(entry!.id);
      expect(r["origin"]).toEqual([
        { list: { site: SITE, id: "CH" }, task: id, entry: tab!.id, numbers: {} },
        {
          list: { site: SITE, id: "CH-videos" },
          task: id,
          entry: video!.id,
          numbers: { place: 1 },
        },
      ]);
      expect(r["decision"]).toMatchObject({
        _tag: "kept",
        walk: { task: id, epoch: 1 },
        task: { _tag: "task", id: entry!.id },
        result: "none",
        counts: false,
      });
      // The list task's own record shows its walk's steps.
      const l = yield* h.record(id);
      expect(l["outputs"]).toEqual([]);
      expect((l["steps"] as ReadonlyArray<Rec>).map((x) => [x["kind"], x["state"]])).toEqual([
        ["probe", "done"],
        ["probe", "running"],
      ]);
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
      // An entry probe probes the item alone.
      expect(probes.map((p) => [p.link, p.walk])).toEqual(
        range(1, 5).map((v) => [linkOf(v), undefined]),
      );
      expect(yield* h.entryTasks(key, id)).toEqual([]);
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
      // A slot, pacing or a tool being set up is the entry probe's own to
      // wait out.
      yield* probes[4]!.end({ _tag: "hold", hold: { ...signIn, code: "pacing", until: 1_000 } });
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

// An entry's task its entry probe answered, ended before its
// download, showed its bare link while Retry probed it again.
it.effect(
  "an entry's task its entry probe answered, cancelled while its folder is offline and Retried, keeps its item's title while it probes again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "away");
      h.offline.add(folder);
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.date": { after: "2026-06-01" }, folder },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 1)]);
      yield* c.end(listed("PL", pl));
      const [e] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      yield* (yield* h.probeOf(id, e!.id)).end(
        itemProbed("v1", { date: "2026-07-01", title: "First video" }),
      );
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [t] = yield* h.entryTasks(key, id);
      yield* h.until(t!.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "folder_offline");
      yield* h.write(t!.id, { want: "cancelled" });
      yield* h.until(t!.id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(t!.id, { retry: true });
      const again = yield* h.probeOf(t!.id);
      expect((yield* h.record(t!.id))["summary"]).toEqual({
        link: linkOf("v1"),
        title: "First video",
      });
      yield* again.end(itemProbed("v1", { title: "First video (remastered)" }));
      yield* h.until(t!.id, (x) => x["summary"]["title"] === "First video (remastered)");
    }),
);

it.effect(
  "another entry of the item shares a turn-away about the item, never one about its place",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { "filter.title": { excludes: ["trailer"] }, "filter.position": { min: 2 } },
      });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("A", 2, { listKind: "tab", tab: "videos" }),
          listRow("B", 3, { listKind: "tab", tab: "videos" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const [a, b] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const row = (id: string, position: number, title: string): WalkRow => ({
        ...items(position, position, () => id)[0]!,
        title,
      });
      const pa = yield* h.probeOf(id, a!.id);
      // In A: one item turned away by its title, one by its place.
      yield* walk(pa, "A", header("A"), [
        [row("early", 1, "early"), row("shared", 2, "A trailer")],
      ]);
      yield* pa.end(listed("A", header("A")));
      const pb = yield* h.probeOf(id, b!.id);
      // In B the same two items: the title's reason follows its item, even
      // under a title B lists otherwise; the place's doesn't.
      yield* walk(pb, "B", header("B"), [[row("shared", 2, "the film"), row("early", 3, "early")]]);
      yield* pb.end(listed("B", header("B")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["early"]);
      // Each decision as its entry's view shows it.
      const reasonsOf = (list: string) =>
        Effect.gen(function* () {
          const out: Array<unknown> = [];
          for (const e of yield* h.library.entriesOf({ site: SITE, id: list })) {
            const d = (yield* h.tasks().entryOf(key, e.id))!.decision as Rec;
            out.push([e.leadsTo.id, d["_tag"], d["reason"]?.["code"], d["reason"]?.["params"]]);
          }
          return out;
        });
      const shared = (yield* h.library.entriesOf({ site: SITE, id: "A" })).find(
        (e) => e.leadsTo.id === "shared",
      )!;
      expect(yield* reasonsOf("A")).toEqual([
        ["early", "turned_away", "filter", { filter: "filter.position" }],
        ["shared", "turned_away", "filter", { filter: "filter.title" }],
      ]);
      expect(yield* reasonsOf("B")).toEqual([
        ["shared", "turned_away", "filter", { filter: "filter.title", sameItemAs: shared.id }],
        ["early", "kept", undefined, undefined],
      ]);
    }),
);

it.effect(
  "under `order: reversed` a list's kept entries are added once it is listed, taking their turns last first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { order: "reversed" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 3)]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      yield* c.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const turns = yield* h.sql<{ input: string; turn_order: number }>`
      SELECT input, turn_order FROM tasks_tasks WHERE add_key = ${key} AND id <> ${id}
      ORDER BY turn_order`;
      expect(turns.map((t) => (JSON.parse(t.input) as { url: string }).url)).toEqual(
        ["v3", "v2", "v1"].map(linkOf),
      );
    }),
);

// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  [{}, ["v1", "sub", "d1", "d2", "d3", "v3"]],
  [{ order: "reversed" }, ["v3", "d3", "d2", "d1", "sub", "v1"]],
] as const)(
  "the entries of a list an entry turns out to be take their turns right after that entry, in their listing's order (%o)",
  ([choices, turnsOf]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 3, (n) => (n === 2 ? "sub" : `v${n}`))]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const sub = (yield* h.entryTasks(key, id)).find((t) => t.link === linkOf("sub"))!;
      const own = yield* h.probeOf(sub.id);
      yield* walk(own, "sub", header("sub"), [items(1, 3, (n) => `d${n}`)]);
      yield* own.end(listed("sub", header("sub")));
      yield* h.until(sub.id, (x) => x["state"]["_tag"] === "done");
      const turns = yield* h.sql<{ input: string }>`
      SELECT input FROM tasks_tasks WHERE add_key = ${key} AND id <> ${id} ORDER BY turn_order`;
      expect(turns.map((t) => (JSON.parse(t.input) as { url: string }).url)).toEqual(
        turnsOf.map(linkOf),
      );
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

it.effect(
  "a list whose item has parts of its own gets a task for them, on the list's own entry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("post"));
      const post = header("post", { kind: "gallery" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "post", post, [items(1, 1)]);
      const own = itemProbed("post") as { readonly value: Probed };
      yield* c.end({
        _tag: "done",
        value: { ...own.value, offer: { ...own.value.offer, list: post } },
      });
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const tasks = yield* h.entryTasks(key, id);
      expect(linksOf(tasks).sort()).toEqual(["post", "v1"]);
      const self = tasks.find((t) => t.link === linkOf("post"))!;
      const r = yield* h.record(self.id);
      // The list probe's offer is its own: it asks the site nothing.
      expect(r["item"]).toEqual({ site: SITE, id: "post" });
      expect((yield* h.started).some((x) => x.step.task === self.id)).toBe(false);
      expect(r["origin"]).toMatchObject([{ list: { site: SITE, id: "post" }, task: id }]);
    }),
);

// A list's offer and its walk's start are written in one transaction
// (`onProbeEnd` in tasks.ts), so a crash between them leaves neither and
// the probe runs again.
it.effect("a list's offer is never recorded without its walk's start", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"));
    const pl = header("PL");
    // Its probe ends with the list's offer before listing a row, so the
    // walk starts with the offer.
    h.cut.noteList = true;
    yield* (yield* h.probeOf(id)).end(listed("PL", pl));
    const r = yield* h.until(id, (x) => x["state"]["_tag"] === "failed");
    expect(r["item"]).toBeUndefined();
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
      yield* h.until(id, (x) => x["steps"].some((st: Rec) => st["kind"] === "entry_probe"));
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

// Once a download has started, which it is (the video or its list) is
// fixed: an edit says so instead of reading as accepted and doing nothing.
it.effect("refuses an item or list edit on a task whose download started, saying why", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add("http://fixture.test/item/x?list=L");
    const c = yield* h.probeOf(id);
    // Looking up, nothing decided yet: the edit moves the look-up.
    const early = yield* h.write(id, { choices: { itemOrList: "item" } });
    expect(early.skipped).toEqual([]);
    yield* c.end(itemProbed("x"));
    yield* h.until(id, () => h.fetches.some((f) => f.step.task === id));
    const r = yield* h.write(id, { choices: { itemOrList: "list" } });
    expect(r.skipped).toMatchObject([
      { code: "started", path: ["patch", "choices", "itemOrList"] },
    ]);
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

it.effect("an entry whose listing row's offer says files were left out says so on its task", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    const v = itemProbed("v");
    if (v._tag !== "done") throw new Error("not an offer");
    const row = {
      ...items(1, 1, () => "v")[0]!,
      probed: { ...v.value, offer: { ...v.value.offer, skipped: ["a.mp3", "b.psd"] } },
    };
    yield* walk(c, "PL", header("PL"), [[row]]);
    yield* c.end(listed("PL", header("PL")));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const [entry] = yield* h.entryTasks(key, id);
    expect(notice(yield* h.record(entry!.id), "files_skipped")).toMatchObject({
      params: { count: 2, names: "a.mp3, b.psd" },
    });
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

it.effect("a list entry leading to a list the add already walks isn't walked again", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("CH"));
    const ch = header("CH", { kind: "channel" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "CH", ch, [[listRow("T", 1, { listKind: "tab", tab: "videos" })]]);
    yield* c.end(listed("CH", ch));
    const [t] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    const p = yield* h.probeOf(id, t!.id);
    // The tab lists the channel itself, and itself.
    const th = header("T", { kind: "tab", tab: "videos" });
    yield* walk(p, "T", th, [
      [
        listRow("CH", 1, { listKind: "tab", tab: "videos" }),
        listRow("T", 2, { listKind: "tab", tab: "videos" }),
      ],
    ]);
    yield* p.end(listed("T", th));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
  }),
);

it.effect("an entry's task that finds a list walks it, but not a list on its own origin", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"));
    const ch = header("CH", { kind: "channel" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "CH", ch, [[listRow("T", 1, { listKind: "tab", tab: "videos" })]]);
    yield* c.end(listed("CH", ch));
    const [t] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    const p = yield* h.probeOf(id, t!.id);
    const th = header("T", { kind: "tab", tab: "videos" });
    yield* walk(p, "T", th, [items(1, 1, () => "sub")]);
    yield* p.end(listed("T", th));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    // The entry's link turns out a list, which its task walks as its own,
    // under its list's origin; that list holds the channel again.
    const [sub] = yield* h.entryTasks(key, id);
    const e = yield* h.probeOf(sub!.id);
    const sh = header("sub");
    yield* walk(e, "sub", sh, [
      [listRow("CH", 1, { listKind: "tab", tab: "videos" }), ...items(2, 2, () => "deep")],
    ]);
    yield* e.end(listed("sub", sh));
    yield* h.until(sub!.id, (x) => x["state"]["_tag"] === "done");
    expect((yield* h.started).filter((x) => x.step.task === sub!.id)).toEqual([]);
    const deep = (yield* h.entryTasks(key, id)).find((x) => x.link === linkOf("deep"))!;
    expect(
      ((yield* h.record(deep.id))["origin"] as ReadonlyArray<Rec>).map((l) => l["list"]["id"]),
    ).toEqual(["CH", "T", "sub"]);
  }),
);

it.effect(
  "a newest-first list stops at a date bound with no notice once five entries in a row are older",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL", { newestFirst: true });
      const c = yield* h.probeOf(id);
      const dated = (from: number, to: number, date: string) =>
        items(from, to).map((r) => ({ ...r, date }));
      // A pinned old row at the top, then two new ones, then the old ones.
      expect(
        yield* walk(c, "PL", pl, [
          [
            ...dated(1, 1, "2020-01-01"),
            ...dated(2, 3, "2026-07-01"),
            ...dated(4, 8, "2026-01-01"),
          ],
          dated(9, 20, "2025-01-01"),
        ]),
      ).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "kept_first")).toBeUndefined();
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2", "v3"]);
    }),
);

it.effect("what a walk reads is fixed while it runs and applies at Retry", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", pl, [items(1, 2)]);
    // An edit while the walk runs: written, reported fixed, not read by it.
    const edit = yield* h.write(id, { choices: { "filter.title": { excludes: ["late"] } } });
    expect(edit.skipped).toContainEqual(
      expect.objectContaining({ code: "started", path: ["patch", "choices", "filter.title"] }),
    );
    const r = yield* h.record(id);
    expect(r["resolved"]["filter.title"]["editable"]).toMatchObject({
      code: "fixed",
      params: { why: "started" },
    });
    expect(yield* c.walk!.entries([{ ...items(3, 3)[0]!, title: "late one" }], "c2", [], 0)).toBe(
      "more",
    );
    yield* c.end(listed("PL", pl));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 3));
    // A Retry's walk reads it.
    yield* h.write(id, { retry: true });
    const again = yield* h.probeOf(id);
    yield* walk(again, "PL", pl, [[...items(1, 3), { ...items(4, 4)[0]!, title: "late two" }]]);
    yield* again.end(listed("PL", pl));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 3));
  }),
);

it.effect(
  "an edit of a site filter while a link's first probe runs changes now, and nothing of it reaches a link that turns out to be an item",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("v"));
      const c = yield* h.probeOf(id);
      for (const [key, value] of [
        ["filter.position", { max: 5 }],
        ["filter.date", { after: "2026-06-01" }],
        ["filter.duration", { max: 120_000 }],
        ["filter.views", { min: 10 }],
      ] as const) {
        const w = yield* h.write(id, { choices: { [key]: value } });
        expect([key, w.skipped]).toEqual([key, []]);
        expect([key, (yield* h.record(id))["resolved"][key]["editable"]["code"]]).toEqual([
          key,
          "changes_now",
        ]);
      }
      yield* c.end(itemProbed("v"));
      // No filter judged it: it goes on to fetch.
      yield* h.until(id, (x) => x["state"]["_tag"] === "active");
    }),
);

it.effect(
  "an edit of a filter the site applies, made before a list's first rows come, changes now: the listing that began under the old one is screened by none of its rows, and the list is listed again from its top under the new one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.position": { max: 2 } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(c.walk!.filters).toEqual([{ field: "position", op: "at_most", value: 2 }]);
      const w = yield* h.write(id, { choices: { "filter.position": { max: 4 } } });
      expect(w.skipped).toEqual([]);
      expect((yield* h.record(id))["resolved"]["filter.position"]["editable"]["code"]).toBe(
        "changes_now",
      );
      // The site kept the old range's two rows: the walk takes none of them.
      yield* c.walk!.list({ site: SITE, id: "PL" }, pl);
      expect(yield* c.walk!.entries(items(1, 2), "c1", ["position"], 0)).toBe("enough");
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      // Its own answer ended it: nothing stopped a listing from inside its batch.
      expect(h.stopped).not.toContain(stepId(c.step));
      yield* c.end(listed("PL", pl));
      const again = yield* h.probeOf(id);
      expect([again.walk!.filters, again.walk!.cursor]).toEqual([
        [{ field: "position", op: "at_most", value: 4 }],
        undefined,
      ]);
      yield* again.walk!.list({ site: SITE, id: "PL" }, pl);
      expect(yield* again.walk!.entries(items(1, 4), "c1", ["position"], 0)).toBe("more");
      yield* again.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 4));
    }),
);

it.effect(
  "a first listing that ends with no row under a filter the site applies, edited since it began, is listed again under the new one, as is one whose header came before the edit",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = header("PL");
      const from = (min: number) => [{ field: "position", op: "at_least", value: min }];
      // The site kept nothing from position 9 on of a list of two.
      const none = yield* h.add(linkOf("PL"), { choices: { "filter.position": { min: 9 } } });
      const c = yield* h.probeOf(none.id);
      expect(
        (yield* h.write(none.id, { choices: { "filter.position": { min: 2 } } })).skipped,
      ).toEqual([]);
      yield* c.walk!.list({ site: SITE, id: "PL" }, pl);
      yield* c.end(listed("PL", pl));
      const again = yield* h.probeOf(none.id);
      expect([again.walk!.filters, again.walk!.cursor]).toEqual([from(2), undefined]);
      yield* again.walk!.list({ site: SITE, id: "PL" }, pl);
      yield* again.walk!.entries(items(2, 2), "c1", ["position"], 0);
      yield* again.end(listed("PL", pl));
      yield* h.until(none.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(none.key, none.id))).toEqual(["v2"]);

      const pm = header("PM");
      const late = yield* h.add(linkOf("PM"), { choices: { "filter.position": { min: 9 } } });
      const d = yield* h.probeOf(late.id);
      yield* d.walk!.list({ site: SITE, id: "PM" }, pm);
      expect(
        (yield* h.write(late.id, { choices: { "filter.position": { min: 2 } } })).skipped,
      ).toEqual([]);
      // The listing under the old range, whose header came, is stopped at the edit.
      expect(h.stopped).toContain(stepId(d.step));
      const next = yield* h.probeOf(late.id);
      expect([next.walk!.filters, next.walk!.cursor]).toEqual([from(2), undefined]);
      yield* next.walk!.list({ site: SITE, id: "PM" }, pm);
      yield* next.walk!.entries(items(2, 3), "c1", ["position"], 0);
      yield* next.end(listed("PM", pm));
      yield* h.until(late.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(late.key, late.id))).toEqual(["v2", "v3"]);
    }),
);

it.effect(
  "an edit of a site filter on a list never reports an entry whose first probe runs, since an item's task reads none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 1, () => "sub")]);
      yield* c.end(listed("PL", header("PL")));
      const sub = (yield* h.entryTasks(key, id)).find((t) => t.link === linkOf("sub"))!;
      // Its probe runs: nothing yet says whether its link is an item or a list.
      yield* h.probeOf(sub.id);
      const w = yield* h.write(id, { choices: { "filter.position": { max: 10 } } });
      expect(w.skipped.flatMap((x) => x.ids ?? [])).not.toContain(sub.id);
      expect((yield* h.record(sub.id))["resolved"]["filter.position"]["editable"]["code"]).toBe(
        "changes_now",
      );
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

it.effect("an entry's task writes its own layer, even under an add of one input", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [items(1, 1)]);
    const [entry] = yield* h.entryTasks(key, id);
    const w = yield* h.write(entry!.id, { choices: { "quality.height": 480 } });
    expect(w.layer).toBe("task");
    const r = yield* h.record(entry!.id);
    expect(r["resolved"]["quality.height"]).toMatchObject({ value: 480, layer: "task" });
    expect(r["spec"]["choices"]).toEqual({ "quality.height": 480 });
    expect((yield* h.tasks().addRecord(key))?.["spec"]["choices"]).toBeUndefined();
    expect((yield* h.record(id))["spec"]).toEqual({});
  }),
);

it.effect("an entry's task reports no older version for a choice its list task's layer masks", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    // Two inputs: PL's list task has a layer of its own.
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
    yield* h.write(pl, { choices: { "quality.height": 720 } });
    const c = yield* h.probeOf(pl);
    yield* walk(c, "PL", header("PL"), [items(1, 1)]);
    yield* c.end(listed("PL", header("PL")));
    yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
    const [entry] = (yield* h.entryTasks(r.key, pl)).filter((t) => t.link === linkOf("v1"));
    const edited = yield* h.settings.write(
      [
        {
          ref: { _tag: "defaults" },
          patch: { choices: { "quality.height": 480, "names.item": "{title}" } },
        },
      ],
      { dryRun: false, who: h.session, at: 2_000_000 },
    );
    if (edited._tag !== "done") throw new Error(JSON.stringify(edited));
    const rec = yield* h.record(entry!.id);
    expect(rec["resolved"]["quality.height"]).toMatchObject({ value: 720 });
    // Only the key its list task's layer leaves open is older.
    expect(rec["versions"]["older"]).toEqual([{ layer: "defaults", choices: ["names.item"] }]);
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

// Whom "Change for this download" reaches, wherever the list task's
// layer is stored.
it.effect(
  "a list's task reads back its own layer and says every download its list adds reads it too, before its look-up where its link names a list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      for (const inputs of [[linkOf("PL")], [linkOf("PL"), linkOf("other")]]) {
        const r = yield* h
          .tasks()
          .add({ inputs: inputs.map((url) => ({ _tag: "link", url })) } as never, h.session);
        if (r._tag !== "created") throw new Error("not created");
        const id = r.tasks[0]!.id;
        yield* h.write(id, { choices: { "quality.height": 480 } });
        expect(yield* h.record(id)).toMatchObject({
          spec: { choices: { "quality.height": 480 } },
          choicesReach: "unknown",
        });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", header("PL"), [items(1, 1)]);
        // From its first listing, before its probe ends.
        expect((yield* h.record(id))["choicesReach"]).toBe("entries");
        yield* c.end(listed("PL", header("PL")));
        const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
        expect(done).toMatchObject({
          spec: { choices: { "quality.height": 480 } },
          choicesReach: "entries",
        });
        const [entry] = (yield* h.entryTasks(r.key, id)).filter((t) => t.link === linkOf("v1"));
        expect((yield* h.record(entry!.id))["resolved"]["quality.height"]).toMatchObject({
          value: 480,
        });
      }
      const { id } = yield* h.add("https://www.youtube.com/playlist?list=PLxyz");
      expect((yield* h.record(id))["choicesReach"]).toBe("entries");
      // A link naming both takes its list under item or list set to list.
      const both = yield* h.add("http://fixture.test/item/x?list=L", {
        choices: { itemOrList: "list" },
      });
      expect((yield* h.record(both.id))["choicesReach"]).toBe("entries");
    }),
);

it.effect(
  "Back to ‹profile› on a list's task unsets the layer its entries share, and is offered only while one of the list's tasks can still take a row",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("seven", { "quality.height": 720 });
      const { id, key } = yield* h.add(linkOf("PL"), {
        profile: "seven",
        choices: { "quality.height": 1080 },
      });
      // Its first listing still runs: the entries it added share its layer.
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 2)]);
      const backOf = () =>
        Effect.map(h.tasks().taskRecord(id, true), (r) =>
          (((r as Rec | undefined)?.["profileActions"] ?? []) as ReadonlyArray<Rec>).find(
            (a) => a["code"] === "back_to_profile",
          ),
        );
      expect(yield* backOf()).toMatchObject({
        changes: [{ choice: "quality.height", before: { value: 720, source: "set" }, after: 1080 }],
      });
      // The first entry's fetch has started: its height can't change now,
      // and Back's report says so, naming the entry.
      const [first] = yield* h.entryTasks(key, id);
      const pc = yield* h.probeOf(first!.id);
      yield* pc.end(itemProbed(first!.link.slice(`https://${SITE}/`.length)));
      yield* h.until(first!.id, () => h.fetches.length > 0);
      expect((yield* h.write(id, { back: {} })).skipped).toEqual([
        { code: "started", ids: [first!.id], path: ["patch", "choices", "quality.height"] },
      ]);
      // A choice written beside Back is reported with it, the entry once each.
      const beside = yield* h.write(id, { back: {}, choices: { "quality.frameRate": 30 } });
      expect(beside.skipped).toMatchObject([
        { code: "started", ids: [first!.id], path: ["patch", "choices", "quality.frameRate"] },
      ]);
      yield* h.write(id, { choices: { "quality.frameRate": null } });
      expect((yield* h.tasks().addRecord(key))?.["spec"]).not.toHaveProperty("choices");
      yield* c.end(listed("PL", header("PL")));
      // The other entry ended, and the first has started: nothing can take
      // the row, so none is offered.
      yield* h.write(id, { choices: { "quality.height": 1080 } });
      expect(yield* backOf()).toBeDefined();
      for (const t of yield* h.entryTasks(key, id))
        if (t.id !== first!.id) yield* h.write(t.id, { want: "cancelled" });
      yield* h.write(id, { want: "cancelled" });
      expect(yield* backOf()).toBeUndefined();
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

it.effect("a list that changes at each listing, a Mix, is listed from its top at each walk", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("RD"));
    const mix = header("RD", { kind: "mix", changes: true });
    const c = yield* h.probeOf(id);
    yield* c.walk!.list({ site: SITE, id: "RD" }, mix);
    yield* c.walk!.entries(items(1, 2), "c1", [], 0);
    // Paused and resumed mid-walk: no cursor resumes a Mix.
    yield* h.write(id, { want: "paused" });
    yield* h.write(id, { want: "go" });
    const resumed = yield* h.probeOf(id);
    expect(resumed.walk?.cursor).toBeUndefined();
    yield* walk(resumed, "RD", mix, [items(1, 3)]);
    yield* resumed.end(listed("RD", mix));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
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
  }),
);

it.effect(
  "a list's first probe cut short by a crash while its entry probes take every probe slot is offered again from its listing's cursor",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), {
        choices: { howMany: 5, "filter.date": { after: "2000-01-01" } },
      });
      const c = yield* h.probeOf(id);
      // Five rows wait for their entry probes, counted as kept: the budget
      // is met before the probe ends.
      expect(yield* walk(c, "PL", header("PL"), [items(1, 6)])).toEqual(["enough"]);
      yield* h.restart;
      const again = yield* h.probeOf(id);
      expect(again.walk?.cursor).toBe("c1");
    }),
);

it.effect(
  "a Retry of a list's task whose probe finds an item adds no entries from the walk it carried",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: 1 } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      // The rows past the stop would be kept at the Retry, were it a list.
      yield* h.write(id, { choices: { howMany: 3 } });
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      // An edit brings the task in line while its probe runs.
      yield* h.write(id, { choices: { "quality.height": 480 } });
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
      yield* again.end(itemProbed("PL"));
      yield* h.until(id, () => h.fetches.some((f) => f.step.task === id));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
    }),
);

it.effect(
  "an entry probe that turns its entry away reopens the budget, and the walk lists on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { howMany: 2, "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // Two rows wait for their probes, counted as kept: the budget is met.
      expect(yield* walk(c, "PL", pl, [items(1, 2)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const [e1, e2] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const p1 = yield* h.probeOf(id, e1!.id);
      const p2 = yield* h.probeOf(id, e2!.id);
      yield* p1.end(itemProbed("v1", { date: "2026-07-01" }));
      yield* p2.end(itemProbed("v2", { date: "2026-01-01" }));
      // v2 turned away: room for one more, which the walk lists on to find.
      const next = yield* h.probeOf(id);
      expect(next.walk?.cursor).toBe("c1");
      yield* walk(next, "PL", pl, [items(3, 4).map((r) => ({ ...r, date: "2026-08-01" }))]);
      yield* next.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v3"]);
    }),
);

it.effect("a turned-away entry offers Add it again, with no entry_removed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"), {
      choices: { "filter.title": { excludes: ["trailer"] }, "quality.height": "ask" },
    });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [[{ ...items(1, 1)[0]!, title: "a trailer" }]]);
    const [e] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const shown = (yield* h.tasks().entryOf(key, e!.id))!;
    expect(shown.decision).toMatchObject({ _tag: "turned_away" });
    expect(shown.notices).toEqual([]);
    // A one-off add of its item with the list task's layers, each ask unset.
    expect(
      shown.actions.map((a) => [
        a.code,
        (a.call as Obj)["inputs"],
        (a.call as Obj)["choices"],
        (a.call as Obj)["facts"],
      ]),
    ).toEqual([
      [
        "add_item_again",
        [{ _tag: "link", url: linkOf("v1") }],
        { "filter.title": { excludes: ["trailer"] } },
        { entry: e!.id },
      ],
    ]);
  }),
);

// An entry reads its list's profile, so its Add it again carries that
// profile, not the add's, where its list task has one of its own.
it.effect("a turned-away entry's Add it again carries the profile its list task reads", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.profile("small", { "quality.height": 480 });
    // Two inputs, so the list's task has a layer of its own.
    const added = yield* h.tasks().add(
      {
        inputs: [linkOf("PL"), linkOf("other")].map((url) => ({ _tag: "link", url })),
        choices: { "filter.title": { excludes: ["trailer"] } },
      },
      h.session,
    );
    if (added._tag !== "created") return expect.fail(added._tag);
    const { key } = added;
    const id = added.tasks[0]!.id;
    yield* h.write(id, { profile: "small" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [[{ ...items(1, 1)[0]!, title: "a trailer" }]]);
    const [e] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const shown = (yield* h.tasks().entryOf(key, e!.id))!;
    expect(shown.actions.map((a) => [a.code, (a.call as Obj)["profile"]])).toEqual([
      ["add_item_again", "small"],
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

// ARCHITECTURE.md, Library types, "A list's own files"; ARCHITECTURE.md,
// Failures, "A task's main output is required".
it.effect(
  "a show's task makes its tvshow.nfo and fetches its poster after its walk; a poster that fails is a notice, the NFO is delivered into the show's folder, and the task is done",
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
      yield* c.end({
        ...offer,
        value: {
          ...offer.value,
          offer: { ...offer.value.offer, thumbnails: [{ id: "small" }, { id: "best" }] },
        },
      });
      // Its walk is complete, but its own files are still to come.
      const waiting = yield* h.until(id, () => h.fetches.length > 0 && h.made.length > 0);
      expect(waiting["state"]).not.toBe("done");
      // The best picture, and the show's NFO from the list itself.
      expect(h.fetches[0]!.picks).toEqual([{ thumbnail: "best" }]);
      expect(h.made[0]!.input).toMatchObject({
        output: "list_nfo",
        nfo: { title: "The Show", site: SITE, id: "SH" },
      });
      const work = (h.made[0]!.input as { work: string }).work;
      fs.writeFileSync(path.join(work, "tvshow.nfo"), "<tvshow/>");
      yield* h.made[0]!.end({
        _tag: "done",
        value: { files: [{ path: path.join(work, "tvshow.nfo") }], notices: [] },
      });
      // The poster's fetch fails: the poster ends as a notice, never a failure.
      yield* h.fetches[0]!.end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "refused" } },
      });
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "extra_not_made")?.["params"]).toMatchObject({
        output: "list_files",
        reason: { code: "engine_error" },
      });
      expect(fs.readdirSync(path.join(folder, "The Show"))).toEqual(["tvshow.nfo"]);
      expect(fs.readFileSync(path.join(folder, "The Show", "tvshow.nfo"), "utf8")).toBe(
        "<tvshow/>",
      );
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
const imageProbed = (id: string, title: string): SiteEnded<Probed> => ({
  _tag: "done",
  value: {
    item: { site: SITE, id },
    offer: {
      link: linkOf(id),
      catalog: { title },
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
  kind: "video" | "audio" | "documents" = "video",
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
      kind === "video" ? ["picture", "sound"] : kind === "audio" ? ["sound"] : ["document"];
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

it.effect(
  "an add's completeness counts each kept entry as had, gone, removed without a result or missing, each with its entries",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = yield* playlistOf(h, four);
      const add = strict(yield* h.tasks().addRecord(pl.key, true));
      expect([add["list"], add["listTask"]]).toEqual([
        { site: SITE, id: "PL" },
        { _tag: "task", id: pl.id },
      ]);
      const tally = (n: string) => {
        const t = add["completeness"][n] as Rec;
        return [t["count"], pl.named(t["of"]["where"]["ids"])];
      };
      expect(add["completeness"]["complete"]).toBe(false);
      expect(tally("kept")).toEqual([4, ["v1", "v2", "v3", "v4"]]);
      expect(tally("have")).toEqual([1, ["v1"]]);
      expect(tally("gone")).toEqual([1, ["v3"]]);
      expect(tally("removedWithoutResult")).toEqual([1, ["v4"]]);
      expect(tally("missing")).toEqual([1, ["v2"]]);
      // `find` of adds by the list their input names.
      expect(yield* h.tasks().addKeys({ list: [{ site: SITE, id: "PL" }] })).toEqual([pl.key]);
    }),
);

it.effect(
  "an add isn't complete while its running walk holds an undecided entry, whatever the entries it kept have, and is once its walk ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1", false);
      yield* deliveredBefore(h, "v2", false);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: 2 } });
      const c = yield* h.probeOf(id);
      expect(yield* walk(c, "PL", header("PL"), [items(1, 4)])).toEqual(["enough"]);
      for (const t of yield* h.entryTasks(key, id)) {
        yield* (yield* h.probeOf(t.id)).end(avProbed(t.link.slice(-2)));
        yield* h.until(t.id, (x) => x["state"]["_tag"] === "done");
      }
      const mid = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
      expect([mid["kept"]["count"], mid["have"]["count"], mid["missing"]["count"]]).toEqual([
        2, 2, 0,
      ]);
      expect([mid["complete"], mid["undecided"]?.["count"]]).toEqual([false, 2]);
      const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const named = (ids: ReadonlyArray<string>) =>
        ids.map((e) => es.find((x) => x.id === e)!.leadsTo.id);
      expect(named(mid["undecided"]["of"]["where"]["ids"])).toEqual(["v3", "v4"]);
      const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
      expect(
        (pl["list"]["completeness"] as ReadonlyArray<Rec>).map((k) => [
          k["completeness"]["complete"],
          k["completeness"]["undecided"]["count"],
        ]),
      ).toEqual([[false, 2]]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const end = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
      expect([end["complete"], end["undecided"]["count"]]).toEqual([true, 0]);
    }),
);

it.effect(
  "a list whose walk holds undecided entries and has kept none isn't complete, and counts them undecided",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { order: "reversed" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 3)]);
      const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
      expect(
        (pl["list"]["completeness"] as ReadonlyArray<Rec>).map((k) => [
          k["completeness"]["kept"]["count"],
          k["completeness"]["undecided"]["count"],
          k["completeness"]["complete"],
        ]),
      ).toEqual([[0, 3, false]]);
    }),
);

it.effect(
  "a list's completeness counts an entry once when one add kept it and another's walk holds it undecided",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* playlistOf(h, [["v1", "had"]]);
      const other = yield* h.add(linkOf("PL"), { choices: { order: "reversed" } });
      const c = yield* h.probeOf(other.id);
      yield* walk(c, "PL", header("PL"), [items(1, 1)]);
      const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
      const k = (pl["list"]["completeness"] as ReadonlyArray<Rec>)[0]!["completeness"];
      expect([k["kept"]["count"], k["have"]["count"], k["undecided"]["count"]]).toEqual([1, 1, 0]);
    }),
);

it.effect(
  "an add isn't complete between two pages of its listing, whatever the entries it kept have, and is once its listing ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1", false);
      yield* deliveredBefore(h, "v2", false);
      const { id, key } = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* c.walk!.list({ site: SITE, id: "PL" }, pl);
      expect(yield* c.walk!.entries(items(1, 2), "c1", [], 0)).toEqual("more");
      for (const t of yield* h.entryTasks(key, id)) {
        yield* (yield* h.probeOf(t.id)).end(avProbed(t.link.slice(-2)));
        yield* h.until(t.id, (x) => x["state"]["_tag"] === "done");
      }
      const mid = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
      expect([mid["kept"]["count"], mid["have"]["count"], mid["undecided"]["count"]]).toEqual([
        2, 2, 0,
      ]);
      expect([mid["complete"], mid["listing"]]).toEqual([false, true]);
      const list = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
      expect(
        (list["list"]["completeness"] as ReadonlyArray<Rec>).map((k) => [
          k["completeness"]["complete"],
          k["completeness"]["listing"],
        ]),
      ).toEqual([[false, true]]);
      yield* c.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const end = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
      expect([end["complete"], end["listing"]]).toEqual([true, false]);
    }),
);

it.effect(
  "an add whose listing has ended has no more to list, and isn't complete while an entry probe is out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [[undated("u", 1)]]);
      const before = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
      expect([before["listing"], before["undecided"]["count"]]).toEqual([true, 1]);
      yield* c.end(listed("PL", pl));
      yield* h.until(id, () =>
        Effect.map(
          h.tasks().addRecord(key, true),
          (a) => (a?.["completeness"] as Rec | undefined)?.["listing"] === false,
        ),
      );
      const after = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
      expect([after["listing"], after["undecided"]["count"], after["complete"]]).toEqual([
        false,
        1,
        false,
      ]);
    }),
);

it.effect(
  "an entry gone at its site leaves its add complete; one whose task was removed without a result doesn't",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const gone = yield* playlistOf(h, [
        ["v1", "had"],
        ["v3", "gone"],
      ]);
      expect((yield* h.tasks().addRecord(gone.key, true))?.["completeness"]?.["complete"]).toBe(
        true,
      );
      const h2 = yield* setup;
      const removed = yield* playlistOf(h2, [
        ["v1", "had"],
        ["v4", "removed"],
      ]);
      expect((yield* h2.tasks().addRecord(removed.key, true))?.["completeness"]?.["complete"]).toBe(
        false,
      );
    }),
);

it.effect(
  "a show's poster, fetched and made a JPEG, arrives as poster.jpg in the show's folder",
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
      yield* c.end({
        ...offer,
        value: { ...offer.value, offer: { ...offer.value.offer, thumbnails: [{ id: "best" }] } },
      });
      yield* h.until(id, () => h.fetches.length > 0 && h.made.length > 0);
      const fetch = h.fetches[0]!;
      const fetched = path.join(fetch.work, "thumbnail.webp");
      fs.writeFileSync(fetched, "webp");
      yield* fetch.end({ _tag: "done", value: [{ format: "best", parts: [], path: fetched }] });
      const nfo = h.made.find((m) => m.input.output === "list_nfo")!;
      fs.writeFileSync(path.join(fetch.work, "tvshow.nfo"), "<tvshow/>");
      yield* nfo.end({
        _tag: "done",
        value: { files: [{ path: path.join(fetch.work, "tvshow.nfo") }], notices: [] },
      });
      // Media makes the fetched picture a JPEG.
      yield* h.until(id, () => h.made.some((m) => m.input.output === "thumbnail"));
      const jpeg = h.made.find((m) => m.input.output === "thumbnail")!;
      expect(jpeg.input).toMatchObject({ output: "thumbnail", path: fetched });
      fs.writeFileSync(path.join(fetch.work, "thumbnail.jpg"), "jpeg");
      yield* jpeg.end({
        _tag: "done",
        value: { files: [{ path: path.join(fetch.work, "thumbnail.jpg") }], notices: [] },
      });
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "extra_not_made")).toBeUndefined();
      expect(fs.readdirSync(path.join(folder, "The Show")).sort()).toEqual([
        "poster.jpg",
        "tvshow.nfo",
      ]);
      expect(fs.readFileSync(path.join(folder, "The Show", "poster.jpg"), "utf8")).toBe("jpeg");
    }),
);

// ARCHITECTURE.md, Failures, "A task's main output is required; extras are
// optional": a list's own file waits out pacing as an item's extra does,
// and ends as a notice whose action makes it again on any hold that isn't
// one an extra waits out, its task having nothing else left to make.
it.effect(
  "a show's poster waits out pacing, then held on a cooldown ends as a notice whose action makes it again, the NFO delivered meanwhile",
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
      yield* c.end({
        ...offer,
        value: { ...offer.value, offer: { ...offer.value.offer, thumbnails: [{ id: "best" }] } },
      });
      yield* h.until(id, () => h.fetches.length > 0 && h.made.length > 0);
      const work = h.fetches[0]!.work;
      fs.writeFileSync(path.join(work, "tvshow.nfo"), "<tvshow/>");
      yield* h.made[0]!.end({
        _tag: "done",
        value: { files: [{ path: path.join(work, "tvshow.nfo") }], notices: [] },
      });
      const hold = (code: "pacing" | "cooldown", until?: number): Hold => ({
        code,
        params: { site: SITE },
        since: 0,
        ...(until === undefined ? {} : { until }),
        keys: [`${code}:${SITE}`],
        startNow: false,
        tryNow: false,
      });
      // Pacing: the poster waits, the NFO delivered meanwhile.
      yield* h.fetches[0]!.end({ _tag: "hold", hold: hold("pacing", 1_000_000) });
      const waiting = yield* h.until(
        id,
        (x) =>
          x["state"]["wait"]?.["hold"]?.["code"] === "pacing" &&
          x["outputs"].some((o: Rec) => o["part"] === "nfo" && o["state"] === "delivered"),
      );
      expect(waiting["state"]["wait"]).toMatchObject({ _tag: "held", output: "extra" });
      expect(fs.readdirSync(path.join(folder, "The Show"))).toEqual(["tvshow.nfo"]);
      // Once paced, fetched again: a cooldown isn't waited out.
      yield* TestClock.adjust("1 second");
      yield* h.until(id, () => h.fetches.length > 1);
      yield* h.fetches[1]!.end({ _tag: "hold", hold: hold("cooldown") });
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const n = notice(r, "extra_not_made")!;
      expect(n["params"]).toEqual({
        output: "list_files",
        part: "image",
        reason: { code: "cooldown", params: { site: SITE } },
      });
      expect(n["actions"].map((a: Rec) => [a["code"], a["call"]["batch"][0]["patch"]])).toEqual([
        ["make_extra", { retry: true }],
      ]);
      expect(r["outputs"].map((o: Rec) => [o["part"], o["state"]])).toEqual([
        ["nfo", "delivered"],
        ["image", "not_made"],
      ]);
      // Its action walks the show again and fetches the poster once more.
      yield* h.write(id, n["actions"][0]["call"]["batch"][0]["patch"]);
      const again = yield* h.probeOf(id, undefined, 2);
      yield* walk(again, "SH", sh, [items(1, 1)]);
      yield* again.end({
        ...offer,
        value: { ...offer.value, offer: { ...offer.value.offer, thumbnails: [{ id: "best" }] } },
      });
      yield* h.until(id, () => h.fetches.length > 2);
      expect(h.fetches[2]!.step.epoch).toBe(2);
      expect(h.fetches[2]!.picks).toEqual([{ thumbnail: "best" }]);
    }),
);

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
      expect(
        (r["notices"] as ReadonlyArray<Rec>)
          .filter((n) => n["code"] === "extra_not_made")
          .map((n) => [n["params"], n["actions"].map((a: Rec) => a["code"])]),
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
const dayHeld = () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const folder = path.join(h.dir, "courses");
    const { id, key } = yield* h.add(linkOf("CL"), {
      choices: {
        libraryType: "courses",
        folder,
        "names.item": "{place} {title}",
        "extras.playlist": false,
      },
    });
    const c = yield* h.probeOf(id);
    const cl = header("CL", { newestFirst: true, title: "Course" });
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
    const held = yield* h.until(e1!.id, (x) => x["state"]["wait"]?.["_tag"] === "held");
    // It names the list's task, whose walk lists the day.
    expect(held["state"]["wait"]).toMatchObject({
      hold: { code: "day_open", params: { day: "2026-01-02", task: id }, movedBy: "arroxy" },
    });
    return { h, id, c, cl, e1: e1!, folder };
  });
const dayOpen = (how: "ends" | "is removed") =>
  Effect.gen(function* () {
    const { h, id, c, cl, e1, folder } = yield* dayHeld();
    // The walk ends, or its task goes: Library counts the day, and the
    // delivery names with it.
    if (how === "ends") yield* c.end(listed("CL", cl));
    else yield* h.write(id, { remove: true });
    yield* h.until(e1.id, (x) => x["state"]["_tag"] === "done");
    return fs.readdirSync(path.join(folder, "Course"));
  });
it.effect(
  "an entry named by its date number waits to deliver until its day is counted as its walk ends, then takes its count",
  () => Effect.map(dayOpen("ends"), (files) => expect(files).toEqual(["20260102.2 T1.jpg"])),
);
it.effect(
  "an entry named by its date number waits to deliver until its day is counted as its list's task goes, then takes its count",
  () => Effect.map(dayOpen("is removed"), (files) => expect(files).toEqual(["20260102.2 T1.jpg"])),
);
// A delivery waiting on its list's day takes the mover of the list's
// task, so behind a paused walk it waits on a person, offering its Resume.
it.effect(
  "an entry whose day is open waits on a person while its list's task is paused, offering its Resume",
  () =>
    Effect.gen(function* () {
      const { h, id, e1 } = yield* dayHeld();
      yield* h.write(id, { want: "paused" });
      const resume = ((yield* h.record(id))["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "resume",
      );
      expect(resume).toBeDefined();
      const behindPaused = yield* h.record(e1.id);
      expect(behindPaused["state"]["wait"]["hold"]).toMatchObject({
        code: "day_open",
        movedBy: "person",
        actions: expect.arrayContaining([resume]),
      });
      const waited = yield* h.tasks().waitOn({ _tag: "task", id: e1.id }, 20);
      expect(waited["settled"]).toBe(true);
    }),
);

it.effect(
  "an entry's record shows each kept decision's kind kept under and kind made, its task's state, failure or duplicate notice, and the notice of a task removed without a result",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = yield* playlistOf(h, four);
      const shown = (v: string) =>
        Effect.map(h.tasks().entries.entryRecord(pl.entryOf(v), [pl.key]), (r) => {
          const rec = strict(r);
          return { rec, d: rec["decisions"][0]["decision"] as Rec };
        });
      const v1 = yield* shown("v1");
      // Kept under the add's Automatic kind, as served, as Arroxy ships it;
      // made as a video, the kind its picture and sound make.
      expect([v1.d["kind"], v1.d["made"], v1.d["parts"]]).toEqual([
        "as_served",
        "video",
        ["picture", "sound"],
      ]);
      expect([
        v1.d["taskState"]?.["_tag"],
        v1.d["taskState"]?.["duplicate"]?.["code"],
        v1.d["result"],
        v1.d["counts"],
      ]).toEqual(["done", "duplicate", "present", true]);
      const v2 = yield* shown("v2");
      expect([v2.d["taskState"]?.["_tag"], v2.d["counts"]]).toEqual(["active", false]);
      const v3 = yield* shown("v3");
      expect([v3.rec["gone"], v3.d["taskState"]?.["failure"]?.["code"], v3.d["counts"]]).toEqual([
        true,
        "gone",
        true,
      ]);
      // The removed task's notice and its Add it again reach the entry's record.
      const v4 = yield* shown("v4");
      expect(v4.d["task"]).toEqual({ _tag: "removed", withResult: false });
      expect(v4.rec["notices"].map((n: Rec) => n["code"])).toEqual(["entry_removed"]);
      expect(v4.rec["actions"].map((a: Rec) => a["code"])).toEqual(["add_item_again"]);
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

it.effect("entries are found by what their add's decisions say, scoped to that add", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const pl = yield* playlistOf(h, [...four, ["trailer", "away"]], {
      "filter.title": { excludes: ["trailer"] },
    });
    const found = (w: Obj) => Effect.map(h.tasks().entries.select(entryWhere(w)), pl.named);
    const add = [pl.key];
    expect(yield* found({ add, duplicate: true })).toEqual(["v1"]);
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
      expect(yield* h.tasks().entries.selectItems(itemWhere({ isList: true }))).toEqual([
        { site: SITE, id: "PL" },
      ]);
    }),
);

it.effect("an item gone at its site stays so until a later probe gets it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* playlistOf(h, [["v3", "gone"]]);
    expect(yield* h.tasks().entries.selectItems(itemWhere({ gone: true }))).toEqual([
      { site: SITE, id: "v3" },
    ]);
    const again = yield* h.add(linkOf("v3"));
    yield* (yield* h.probeOf(again.id)).end(avProbed("v3"));
    yield* h.until(again.id, (x) => x["item"] !== undefined);
    expect(yield* h.tasks().entries.selectItems(itemWhere({ gone: true }))).toEqual([]);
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
  "an edit of an entry filter on a list's task offers the list again under the edited filter, skipping what is had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), {
        choices: {
          libraryType: "general",
          "filter.title": { excludes: ["trailer"] },
          "quality.height": 720,
          duplicates: "again",
        },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [[{ ...items(1, 1)[0]!, title: "a trailer" }]]);
      // While its first listing runs, the walk already read the filter fixed.
      // Its library type unset, the type is only a guess until the list's
      // offer, which the call leaves out.
      yield* h.write(id, { choices: { libraryType: null } });
      const listing = yield* h.write(id, { choices: { "filter.title": { excludes: ["clip"] } } });
      expect((listing.notices ?? []).map((x) => x["code"])).toContain("filter_edited");
      const guessed = (listing.notices ?? []).find((x) => x["code"] === "filter_edited") as Rec;
      expect(guessed["actions"][0]["call"]["choices"]).not.toHaveProperty("libraryType");
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const edited = yield* h.write(id, { choices: { "filter.title": { excludes: ["teaser"] } } });
      const n = (edited.notices ?? []).find((x) => x["code"] === "filter_edited") as Rec;
      expect(n["params"]).toEqual({ task: id });
      expect(n["actions"].map((a: Rec) => [a["code"], a["call"]])).toEqual([
        [
          "add_list_again",
          {
            _tag: "add",
            inputs: [{ _tag: "link", url: linkOf("PL") }],
            profile: "plain",
            // The type the planner picked, which a new add of the link may not pick.
            choices: {
              libraryType: "general",
              "filter.title": { excludes: ["teaser"] },
              "quality.height": 720,
              duplicates: "skip_present",
            },
          },
        ],
      ]);
      // A choice the walk doesn't read offers nothing.
      const other = yield* h.write(id, { choices: { "quality.height": 1080 } });
      expect((other.notices ?? []).map((x) => x["code"])).not.toContain("filter_edited");
    }),
);

it.effect(
  "completeness counts as had what begin skips: a file not found too under ever had, never under the shipped choice",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const ever = yield* playlistOf(h, [["v1", "lost"]], { duplicates: "skip_ever_had" });
      // `begin` skipped it: its task ended as a duplicate.
      yield* h.until(ever.tasks[0]!.id, (x) => x["state"]["_tag"] === "done");
      const a = yield* h.tasks().addRecord(ever.key, true);
      expect(a?.["completeness"]?.["have"]?.["count"]).toBe(1);
      const h2 = yield* setup;
      const shipped = yield* playlistOf(h2, [["v1", "lost"]]);
      // Skipping only what is present, `begin` downloads it again.
      yield* h2.until(shipped.tasks[0]!.id, (x) => x["state"]["_tag"] === "active");
      const b = yield* h2.tasks().addRecord(shipped.key, true);
      expect(b?.["completeness"]?.["missing"]?.["count"]).toBe(1);
    }),
);

it.effect(
  "a deleted result counts toward completeness only once the add's duplicates choice skips what was ever had",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = yield* playlistOf(h, [["v1", "had"]]);
      // The user removes the result in Arroxy (not built yet): its record
      // stays, deleted.
      yield* h.sql`UPDATE library_results SET deleted = made WHERE item_id = 'v1'`;
      // With its list's task removed, the add's own layer says.
      yield* h.write(pl.id, { remove: true });
      const before = yield* h.tasks().addRecord(pl.key, true);
      expect(before?.["completeness"]?.["have"]?.["count"]).toBe(0);
      yield* h
        .tasks()
        .writeAdd(
          pl.key,
          { choices: { duplicates: "skip_ever_had" } },
          undefined,
          h.session,
          false,
        );
      const after = yield* h.tasks().addRecord(pl.key, true);
      expect(after?.["completeness"]?.["have"]?.["count"]).toBe(1);
    }),
);

it.effect(
  "an entry gone at its site whose task was removed counts as gone, a task removed with its result leaves its entry had, and `taskRemoved` finds only removals without a result",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const pl = yield* playlistOf(h, [
        ["v1", "had"],
        ["v3", "goneRemoved"],
      ]);
      yield* h.write(pl.tasks.find((t) => t.link === linkOf("v1"))!.id, { remove: true });
      const c = (yield* h.tasks().addRecord(pl.key, true))?.["completeness"] as Rec;
      expect([
        c["have"]["count"],
        c["gone"]["count"],
        c["removedWithoutResult"]["count"],
        c["complete"],
      ]).toEqual([1, 1, 0, true]);
      const v1 = strict(yield* h.tasks().entries.entryRecord(pl.entryOf("v1"), [pl.key]));
      expect(v1["decisions"][0]["decision"]["task"]).toEqual({ _tag: "removed", withResult: true });
      expect(
        pl.named(yield* h.tasks().entries.select(entryWhere({ add: [pl.key], taskRemoved: true }))),
      ).toEqual(["v3"]);
    }),
);

it.effect("a list's completeness counts an entry as had when one of its adds has it", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* playlistOf(h, [["v1", "had"]]);
    // A second add of the list keeps v1 too, and its task goes before it
    // made anything.
    const other = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(other.id);
    yield* walk(c, "PL", header("PL"), [items(1, 1)]);
    yield* c.end(listed("PL", header("PL")));
    const [t] = yield* h.entryTasks(other.key, other.id);
    yield* h.write(t!.id, { remove: true });
    const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
    const k = (pl["list"]["completeness"] as ReadonlyArray<Rec>)[0]!["completeness"];
    expect([k["kept"]["count"], k["have"]["count"], k["complete"]]).toEqual([1, 1, true]);
  }),
);

it.effect("an entry whose task found a list counts as that list's entries, never as itself", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    // `sub`'s link names the list `sub`; `alias`'s names a list of another
    // key, as a site's short link may.
    yield* walk(c, "PL", header("PL"), [items(1, 2, (n) => (n === 1 ? "sub" : "alias"))]);
    yield* c.end(listed("PL", header("PL")));
    const [sub, alias] = yield* h.entryTasks(key, id);
    for (const [t, list, row] of [
      [sub!, "sub", "s1"],
      [alias!, "other", "o1"],
    ] as const) {
      const p = yield* h.probeOf(t.id);
      yield* walk(p, list, header(list), [items(1, 1, () => row)]);
      yield* p.end(listed(list, header(list)));
      yield* h.until(t.id, (x) => x["state"]["_tag"] === "done");
    }
    const done = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
    const es = [
      ...(yield* h.library.entriesOf({ site: SITE, id: "sub" })),
      ...(yield* h.library.entriesOf({ site: SITE, id: "other" })),
    ];
    expect(done["kept"]["of"]["where"]["ids"]).toEqual(es.map((e) => e.id));
    // Still so once `sub`'s task is removed: Library keeps `sub` as a list.
    yield* h.write(sub!.id, { remove: true });
    const later = (yield* h.tasks().addRecord(key, true))?.["completeness"] as Rec;
    expect(later["kept"]["count"]).toBe(2);
    // The list's own record counts the lists its entries' tasks walked.
    const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
    expect(
      (pl["list"]["completeness"] as ReadonlyArray<Rec>)[0]!["completeness"]["kept"]["count"],
    ).toBe(2);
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
    }),
);

// Same-day counts follow the listing that recorded the day (oldest first:
// in listing order; newest first: the later listed is the older): an
// entry's place in a listing is its first row there.
const countsIn = (h: Effect.Success<typeof setup>, list: string) =>
  Effect.map(h.library.entriesOf({ site: SITE, id: list }), (es) =>
    Object.fromEntries(es.map((e) => [e.leadsTo.id, e.numbers.date?.count])),
  );
const dated = (id: string, position: number, date: string): WalkRow => ({
  ...items(position, position, () => id)[0]!,
  date,
});

it.effect("an item repeated across a Download the rest keeps its same-day count", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), { choices: { howMany: 2 } });
    const pl = header("PL", { newestFirst: true });
    const c = yield* h.probeOf(id);
    // A tab, which keeps the task going, then x and y of one day: the budget
    // stops it before y.
    yield* walk(c, "PL", pl, [
      [
        listRow("T", 1, { listKind: "tab", tab: "videos" }),
        dated("x", 2, "2026-11-05"),
        dated("y", 3, "2026-11-05"),
      ],
    ]);
    yield* c.end(listed("PL", pl));
    const [tab] = yield* h.library.entriesOf({ site: SITE, id: "PL" }, { isList: true });
    yield* h.probeOf(id, tab!.id);
    yield* h.write(id, { rest: { sizeOk: true } });
    const next = yield* h.probeOf(id);
    // The same listing goes on: x comes again further down, then an older day.
    yield* walk(next, "PL", pl, [[dated("x", 4, "2026-11-05"), dated("z", 5, "2026-11-04")]]);
    expect(yield* countsIn(h, "PL")).toMatchObject({ x: 2, y: 1 });
  }),
);

it.effect("a Mix listed afresh is counted in its new listing's order", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("RD"));
    const mix = header("RD", { kind: "mix", changes: true, newestFirst: true });
    const c = yield* h.probeOf(id);
    yield* c.walk!.list({ site: SITE, id: "RD" }, mix);
    yield* c.walk!.entries([dated("x", 1, "2026-11-05"), dated("y", 2, "2026-11-05")], "c1", [], 0);
    yield* h.write(id, { want: "paused" });
    yield* h.write(id, { want: "go" });
    // Listed again from its top, changed: y now above x, then an older day.
    const again = yield* h.probeOf(id);
    yield* walk(again, "RD", mix, [
      [dated("y", 1, "2026-11-05"), dated("x", 2, "2026-11-05"), dated("z", 3, "2026-11-04")],
    ]);
    expect(yield* countsIn(h, "RD")).toMatchObject({ x: 1, y: 2 });
  }),
);

it.effect("dates entry probes learn stop a newest-first walk at its date bound", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"), {
      choices: { howMany: 5, "filter.date": { after: "2026-06-01" } },
    });
    const pl = header("PL", { newestFirst: true });
    const c = yield* h.probeOf(id);
    // Undated rows, each waiting for its entry probe, fill the budget.
    expect(yield* walk(c, "PL", pl, [items(1, 5)])).toEqual(["enough"]);
    yield* c.end(listed("PL", pl));
    const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const probes = yield* Effect.forEach(es, (e) => h.probeOf(id, e.id));
    // Each turns its entry away, which reopens the budget; but five in a
    // row dated before the bound end the walk, which lists no further.
    for (const [i, p] of probes.entries())
      yield* p.end(itemProbed(`v${i + 1}`, { date: "2026-01-01" }));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(yield* h.entryTasks(key, id)).toEqual([]);
    expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
  }),
);

it.effect("entries its first page adds take the list's type pick at once", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"));
    const ch = header("CH-videos", { kind: "tab", tab: "videos", newestFirst: true });
    const c = yield* h.probeOf(id);
    // A channel's tab is Channels before its first probe has ended.
    yield* walk(c, "CH-videos", ch, [items(1, 2)]);
    const types = yield* h.sql<{ library_type: string | null }>`
      SELECT library_type FROM tasks_tasks WHERE add_key = ${key} AND id <> ${id}`;
    expect(types.map((t) => t.library_type)).toEqual(["channels", "channels"]);
  }),
);

it.effect(
  "an entry whose probe finds a list gets a task that walks that list, which its entry's watchers hear",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { "filter.date": { after: "2000-01-01" } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 1, () => "sub")]);
      yield* c.end(listed("PL", pl));
      const [e] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      const p = yield* h.probeOf(id, e!.id);
      // The entry's link is a list.
      yield* p.end(listed("sub", header("sub")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [sub] = yield* h.entryTasks(key, id);
      const own = yield* h.probeOf(sub!.id);
      expect(own.walk).toBeDefined();
      const walking = h.hub.current();
      yield* walk(own, "sub", header("sub"), [items(1, 1, () => "deep")]);
      expect(yield* changesSince(h, walking)).toContain(`entry:${e!.id}`);
      yield* own.end(listed("sub", header("sub")));
      // It walks as any list task, under its list's choices: the date filter
      // sends its undated row to an entry probe.
      const [deep] = yield* h.library.entriesOf({ site: SITE, id: "sub" });
      yield* (yield* h.probeOf(sub!.id, deep!.id)).end(itemProbed("deep"));
      yield* h.until(sub!.id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(["deep", "sub"]);
    }),
);

it.effect("a paused list's walk decides nothing; on Resume its entries' tasks go", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    // A tab keeps the task going after the list stops at its budget.
    yield* walk(c, "PL", pl, [
      [listRow("T", 1, { listKind: "tab", tab: "videos" }), ...items(2, 120)],
    ]);
    yield* c.end(listed("PL", pl));
    const [tab] = yield* h.library.entriesOf({ site: SITE, id: "PL" }, { isList: true });
    yield* h.probeOf(id, tab!.id);
    yield* h.write(id, { want: "paused" });
    expect((yield* h.write(id, { rest: { sizeOk: true } })).changed).toEqual([id]);
    expect((yield* h.entryTasks(key, id)).length).toBe(99);
    yield* h.write(id, { want: "go" });
    const entries = yield* h.entryTasks(key, id);
    expect(entries.length).toBe(119);
    // Each took its want from the list task as it was when added: go.
    expect(entries.slice(99).every((e) => e.want === "go" || e.want === null)).toBe(true);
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
      expect(yield* h.entryTasks(two.key, two.id)).toEqual([]);
      yield* h.write(two.id, { want: "go" });
      // So does the entry probe of w1, which its listing gave no date.
      const w1 = (yield* h.library.entriesOf({ site: SITE, id: "PL2" })).find(
        (e) => e.leadsTo.id === "w1",
      );
      const p = yield* h.probeOf(two.id, w1!.id);
      yield* h.write(two.id, { want: "paused" });
      yield* p.end(itemProbed("w1", { date: "2026-07-01" }));
      // Landed once the walk shows no entry probe.
      yield* h.until(two.id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).every((st) => st["kind"] !== "entry_probe"),
      );
      expect(linksOf(yield* h.entryTasks(two.key, two.id))).toEqual(["PL2"]);
      yield* h.write(two.id, { want: "go" });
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

it.effect("two walks of one list in one add decide each entry once, under `reversed`", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const r = yield* h.tasks().add(
      {
        inputs: [
          { _tag: "link", url: linkOf("PL") },
          { _tag: "link", url: linkOf("PL-again") },
        ],
        choices: { order: "reversed" },
      } as never,
      h.session,
    );
    if (r._tag !== "created") throw new Error("not created");
    const [one, two] = r.tasks.map((t) => t.id);
    const pl = header("PL");
    // Both links lead to the same list: each walk lists it whole, the
    // second showing an entry more, which it decides, so both tasks have
    // begun and stay.
    const a = yield* h.probeOf(one!);
    const b = yield* h.probeOf(two!);
    yield* walk(a, "PL", pl, [items(1, 2)]);
    yield* walk(b, "PL", pl, [items(1, 3)]);
    yield* a.end(listed("PL", pl));
    yield* b.end(listed("PL", pl));
    yield* h.until(one!, (x) => x["state"]["_tag"] === "done");
    yield* h.until(two!, (x) => x["state"]["_tag"] === "done");
    const tasks = yield* h.sql<{ input: string }>`
      SELECT input FROM tasks_tasks WHERE add_key = ${r.key} AND id NOT IN (${one!}, ${two!})`;
    expect(tasks.map((t) => (JSON.parse(t.input) as { url: string }).url).sort()).toEqual(
      ["v1", "v2", "v3"].map(linkOf),
    );
    expect(yield* h.record(one!)).toBeDefined();
    expect(yield* h.record(two!)).toBeDefined();
    expect((yield* h.tasks().addRecord(r.key))?.["repeats"]).toEqual([]);
  }),
);

it.effect("an entry's origin follows the entries that led to its walk, never a cycle's", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"));
    const ch = header("CH", { kind: "channel" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "CH", ch, [[listRow("T", 1, { listKind: "tab", tab: "videos" })]]);
    yield* c.end(listed("CH", ch));
    const [t] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    const p = yield* h.probeOf(id, t!.id);
    // The tab holds the channel again, kept but never walked, then v1.
    yield* walk(p, "T", header("T", { kind: "tab", tab: "videos" }), [
      [listRow("CH", 1, { listKind: "tab", tab: "videos" }), ...items(2, 2)],
    ]);
    const [entry] = yield* h.entryTasks(key, id);
    const origin = (yield* h.record(entry!.id))["origin"] as ReadonlyArray<Rec>;
    expect(origin.map((l) => [l["list"]["id"], l["entry"]])).toEqual([
      ["CH", t!.id],
      ["T", expect.any(String)],
    ]);
  }),
);

it.effect("tasks under a list stay under it once a list task between them is removed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", pl, [items(1, 1, () => "sub")]);
    yield* c.end(listed("PL", pl));
    // The entry's own link is a list, which its task walks.
    const [sub] = yield* h.entryTasks(key, id);
    const own = yield* h.probeOf(sub!.id);
    yield* walk(own, "sub", header("sub"), [items(1, 1, () => "deep")]);
    yield* own.end(listed("sub", header("sub")));
    yield* h.until(sub!.id, (x) => x["state"]["_tag"] === "done");
    const deep = (yield* h.entryTasks(key, id)).find((t) => t.link === linkOf("deep"))!;
    yield* h.write(sub!.id, { remove: true });
    expect(yield* h.tasks().taskIdsOf({ _tag: "task", id })).toContain(deep.id);
    const byList = yield* h.tasks().select({ origin: [{ site: SITE, id: "PL" }] });
    expect(byList.rows.map((r) => r.t.id)).toEqual([deep.id]);
  }),
);

it.effect(
  "a Mix is listed to its end in one call, and Download the rest keeps on without listing it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("RD"), { choices: { howMany: 2 } });
      const mix = header("RD", { kind: "mix", changes: true });
      const c = yield* h.probeOf(id);
      // A tab keeps the task going; the budget is met at v1, yet a Mix is
      // listed whole, never resumed.
      expect(
        yield* walk(c, "RD", mix, [
          [listRow("T", 1, { listKind: "tab", tab: "videos" }), ...items(2, 3)],
          items(4, 4),
        ]),
      ).toEqual(["more", "more"]);
      yield* c.end(listed("RD", mix));
      const [tab] = yield* h.library.entriesOf({ site: SITE, id: "RD" }, { isList: true });
      const t = yield* h.probeOf(id, tab!.id);
      // Listed to its end, its rest is the two rows it listed past the
      // budget, a size that asks no yes.
      const ended = yield* h.until(
        id,
        (x) => notice(x, "kept_first")?.["actions"][0]["size"]["known"] === true,
      );
      expect(notice(ended, "kept_first")!["actions"][0]["size"]).toEqual({
        count: 2,
        known: true,
      });
      yield* h.write(id, { rest: {} });
      yield* t.end(listed("T", header("T", { kind: "tab", tab: "videos" })));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2", "v3", "v4"]);
      // No page of the Mix was listed again.
      expect(
        (yield* h.started).filter((x) => x.step.task === id && x.step.on === undefined),
      ).toEqual([]);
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

// A backoff an hour long, which Try now passes for a step gone out anonymous.
const backoff: SiteEnded<Probed> = {
  _tag: "hold",
  hold: {
    code: "backoff",
    params: { site: SITE },
    since: 0,
    until: 3_600_000_000,
    keys: [],
    startNow: false,
    tryNow: true,
  },
};

it.effect("Try now reaches a list task's walk steps held on what it passes", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), {
      choices: { "filter.date": { after: "2000-01-01" } },
    });
    const pl = header("PL");
    // Its first listing still runs.
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", pl, [items(1, 1)]);
    const [e] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    yield* (yield* h.probeOf(id, e!.id)).end(backoff);
    const r = yield* h.until(id, (x) =>
      (x["actions"] as ReadonlyArray<Rec>).some((a) => a["code"] === "try_now"),
    );
    expect(r["state"]["_tag"]).toBe("active");
    yield* h.write(id, { tryAt: true });
    expect((yield* h.probeOf(id, e!.id)).step.on).toBe(e!.id);
  }),
);

it.effect(
  "Try now runs a which-entries question's fill-in probe held on what it passes in the question's lane, which the queue's pause doesn't hold",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.tasks().writeGroupWant({ _tag: "queue" }, "paused", undefined, h.session, false);
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 1)]);
      yield* c.end(listed("PL", header("PL")));
      // Its one row, listed with no title or length, is filled in by its
      // entry probe, which meets a backoff an hour long.
      const [e] = yield* listedOf(h, yield* openQuestion(h, id));
      const entry = e!["id"] as string;
      yield* (yield* h.probeOf(id, entry)).end(backoff);
      yield* h.until(id, (x) =>
        (x["actions"] as ReadonlyArray<Rec>).some((a) => a["code"] === "try_now"),
      );
      // Its probe starts again, the queue still paused, and no longer waits
      // for a Try now.
      yield* h.write(id, { tryAt: true });
      yield* h.probeOf(id, entry);
      const codes = ((yield* h.record(id))["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
      expect(codes).not.toContain("try_now");
    }),
);

it.effect(
  "Try now goes with a held step the plan no longer has, as an entry's probe its answer turns away",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      // Both rows, listed with no title or length, are filled in by their
      // entry probes: v1's meets a backoff, v2's still runs.
      const [e1, e2] = yield* listedOf(h, yield* openQuestion(h, id));
      yield* h.probeOf(id, e2!["id"]);
      yield* (yield* h.probeOf(id, e1!["id"])).end(backoff);
      const q = yield* h.until(id, (x) => codesOf(x).includes("try_now"));
      // The answer keeps only v2: v1's probe leaves the plan, and Try now with it.
      yield* send(h, answering(q["state"]["question"], { keep: [e2!["id"]] }));
      const r = yield* h.record(id);
      expect(r["state"]["_tag"]).toBe("active");
      expect(codesOf(r)).not.toContain("try_now");
      expect(yield* h.write(id, { tryAt: true })).toMatchObject({
        skipped: [{ code: "not_settable", ids: [id] }],
      });
    }),
);

// The question lane offers the steps that open a question before those
// that fill one in (dispatcher.ts), however a fill-in probe is readied:
// by its walk, at its hold's end or by Try now.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["Try now", true],
  ["its hold's end", false],
] as const)(
  "a held fill-in probe offered again by %s still waits behind another add's probe that opens a question, though readied before it",
  ([, tryNow]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.slotted.on = true;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 6)]);
      yield* c.end(listed("PL", header("PL")));
      // The question lane runs the probe slots plus three, five: four of its
      // fill-in probes, once v1's is held on a backoff, and another add's
      // opening probe take them.
      const shown = yield* listedOf(h, yield* openQuestion(h, id));
      const probes = yield* Effect.forEach(shown.slice(0, 5), (e) => h.probeOf(id, e["id"]));
      yield* probes[0]!.end(backoff);
      yield* h.until(id, (x) => codesOf(x).includes("try_now"));
      const other = yield* h.add(linkOf("X"), { choices: { entries: "ask" } });
      yield* h.probeOf(other.id);
      // Every slot taken, this add's probe waits.
      const opening = yield* h.add(linkOf("PL2"), { choices: { entries: "ask" } });
      yield* h.until(opening.id, (x) => x["state"]["wait"]?.["hold"]?.["code"] === "slot");
      // Offered again, v1's probe finds no free slot either; then one frees.
      if (tryNow) yield* h.write(id, { tryAt: true });
      else yield* TestClock.adjust("1 hour");
      const v1 = stepId(probes[0]!.step);
      yield* h.until(id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).some(
          (s) => s["id"] === v1 && s["hold"]?.["code"] === "slot",
        ),
      );
      yield* probes[1]!.end(itemProbed("v2"));
      const next = yield* h.nextStarted;
      expect([next.step.task, next.step.on]).toEqual([opening.id, undefined]);
    }),
);

it.effect("the task for a list's own parts keeps the choices about one input", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    // A section is about one input: an entry's task drops it, the task for
    // the list's own parts keeps it.
    const { id, key } = yield* h.add(linkOf("post"), {
      choices: { "section.range": { from: 1_000, to: 2_000 } },
    });
    const post = header("post", { kind: "gallery" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "post", post, [items(1, 1)]);
    const own = itemProbed("post") as { readonly value: Probed };
    yield* c.end({
      _tag: "done",
      value: { ...own.value, offer: { ...own.value.offer, list: post } },
    });
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const tasks = yield* h.entryTasks(key, id);
    const self = tasks.find((t) => t.link === linkOf("post"))!;
    const entry = tasks.find((t) => t.link === linkOf("v1"))!;
    expect((yield* h.record(self.id))["resolved"]["section.range"]?.["value"]).toEqual({
      from: 1_000,
      to: 2_000,
    });
    expect((yield* h.record(entry.id))["resolved"]["section.range"]?.["value"]).toBeUndefined();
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
  "completeness judges by the duplicates choice the list's task resolves, its own layer included",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Two inputs: each task has a layer of its own.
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
      const [pl, pm] = r.tasks.map((t) => t.id);
      const m = yield* h.probeOf(pm!);
      yield* walk(m, "PM", header("PM"), [[]]);
      yield* m.end(listed("PM", header("PM")));
      yield* h.until(pm!, (x) => x["state"]["_tag"] === "done");
      yield* h.write(pl!, { choices: { duplicates: "skip_ever_had" } });
      const folder = yield* Effect.acquireRelease(
        Effect.sync(() => fs.mkdtempSync(path.join(os.tmpdir(), "arroxy-had-"))),
        (d) => Effect.sync(() => fs.rmSync(d, { recursive: true, force: true })),
      );
      const from = path.join(folder, "v1.mp4");
      fs.writeFileSync(from, "v1");
      yield* h.library.begin(
        {
          task: "earlier",
          epoch: 1,
          item: { site: SITE, id: "v1", link: linkOf("v1") },
          catalog: { title: "v1" },
          kind: "video",
          parts: ["picture", "sound"],
          libraryType: "general",
          folder,
          need: 0,
        },
        1,
      );
      // `within` is only the file's journal key here, not Host's.
      const d = yield* h.library.deliver(
        "earlier",
        [
          {
            output: "media",
            parts: ["picture", "sound"],
            at: from,
            within: path.relative(path.parse(from).root, from),
          },
        ],
        { engine: "fake", identity: "anonymous", formats: [] },
        2,
        titleOnly("v1"),
      );
      if (d._tag === "delivered") for (const f of d.files) fs.rmSync(f.path, { force: true });
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [items(1, 1)]);
      yield* c.end(listed("PL", header("PL")));
      const v1 = (yield* h.entryTasks(r.key, pl!)).find((t) => t.link === linkOf("v1"));
      yield* (yield* h.probeOf(v1!.id)).end(avProbed("v1"));
      yield* h.until(v1!.id, (x) => x["state"]["_tag"] === "done");
      const a = yield* h.tasks().addRecord(r.key, true);
      expect(a?.["completeness"]?.["have"]?.["count"]).toBe(1);
    }),
);

it.effect(
  "a list's completeness counts an entry removed without a result only when every add's task was",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* playlistOf(h, [["v2", "fetching"]]);
      const other = yield* h.add(linkOf("PL"));
      const c = yield* h.probeOf(other.id);
      yield* walk(c, "PL", header("PL"), [items(1, 1, () => "v2")]);
      yield* c.end(listed("PL", header("PL")));
      const [t] = yield* h.entryTasks(other.key, other.id);
      yield* h.write(t!.id, { remove: true });
      const pl = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "PL" }));
      const k = (pl["list"]["completeness"] as ReadonlyArray<Rec>)[0]!["completeness"];
      expect([k["missing"]["count"], k["removedWithoutResult"]["count"]]).toEqual([1, 0]);
    }),
);

const undated = (id: string, position: number): WalkRow => items(position, position, () => id)[0]!;

it.effect("under `reversed`, waiting entries are decided once their list's probes end", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"), {
      choices: { order: "reversed", "filter.date": { after: "2026-06-01" } },
    });
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    // u waits for its entry probe; v waits, kept, for the list's end.
    yield* walk(c, "PL", pl, [[undated("u", 1), dated("v", 2, "2026-07-01")]]);
    yield* c.end(listed("PL", pl));
    const [eu] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const p = yield* h.probeOf(id, eu!.id);
    expect(yield* h.entryTasks(key, id)).toEqual([]);
    yield* p.end(itemProbed("u", { date: "2026-08-01" }));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(["u", "v"]);
  }),
);

it.effect("under `reversed`, a list listed to its budget has its waiting entries decided", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"), {
      choices: { order: "reversed", howMany: 2, "filter.date": { after: "2000-01-01" } },
    });
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    // Both wait for their probes, which fill the budget: the walk stops listing.
    expect(yield* walk(c, "PL", pl, [[undated("u1", 1), undated("u2", 2)]])).toEqual(["enough"]);
    yield* c.end(listed("PL", pl));
    const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    for (const [i, e] of es.entries())
      yield* (yield* h.probeOf(id, e.id)).end(itemProbed(`u${i + 1}`, { date: "2026-08-01" }));
    // At its budget, the walk looks one row past it: here, the list's end.
    const peek = yield* h.probeOf(id);
    yield* peek.end(listed("PL", pl));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(["u1", "u2"]);
  }),
);

it.effect(
  "a list stops at its budget only once no entry probe is pending, which may reopen it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { howMany: 2, "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [
        [undated("u", 1), dated("v", 2, "2026-07-01"), dated("w", 3, "2026-07-01")],
      ]);
      yield* c.end(listed("PL", pl));
      const [eu] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      // u turns out older than the bound: w takes its place.
      yield* (yield* h.probeOf(id, eu!.id)).end(itemProbed("u", { date: "2026-01-01" }));
      // At its budget again, the walk looks one row past it: the list's end.
      const peek = yield* h.probeOf(id);
      yield* peek.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v", "w"]);
      expect(notice(r, "kept_first")).toBeUndefined();
    }),
);

it.effect("a later page that `enough` stopped is listed on once its budget reopens", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), {
      choices: { howMany: 2, "filter.date": { after: "2026-06-01" } },
    });
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    expect(yield* walk(c, "PL", pl, [[undated("u1", 1), undated("u2", 2)]])).toEqual(["enough"]);
    yield* c.end(listed("PL", pl));
    const [e1, e2] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    const p1 = yield* h.probeOf(id, e1!.id);
    const p2 = yield* h.probeOf(id, e2!.id);
    yield* p1.end(itemProbed("u1", { date: "2026-01-01" }));
    // The next page fills the budget again with a row waiting on its probe.
    const page2 = yield* h.probeOf(id);
    expect(yield* page2.walk!.entries([undated("u3", 3)], "c2", [], 0)).toBe("enough");
    yield* page2.end(listed("PL", pl));
    yield* p2.end(itemProbed("u2", { date: "2026-01-01" }));
    // The page that ended after `enough` isn't the list's end.
    const page3 = yield* h.probeOf(id);
    expect(page3.walk?.cursor).toBe("c2");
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

it.effect("a list's own parts don't count toward its budget, later pages included", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("post"), {
      choices: { howMany: 1, "filter.date": { after: "2026-06-01" } },
    });
    const post = header("post", { kind: "gallery" });
    const c = yield* h.probeOf(id);
    expect(yield* walk(c, "post", post, [[undated("u1", 1)]])).toEqual(["enough"]);
    const own = itemProbed("post") as { readonly value: Probed };
    yield* c.end({
      _tag: "done",
      value: { ...own.value, offer: { ...own.value.offer, list: post } },
    });
    const [e1] = (yield* h.library.entriesOf({ site: SITE, id: "post" })).filter(
      (e) => e.leadsTo.id === "u1",
    );
    yield* (yield* h.probeOf(id, e1!.id)).end(itemProbed("u1", { date: "2026-01-01" }));
    // u1 turned away: the budget has room for one, which the next page gives.
    const next = yield* h.probeOf(id);
    yield* walk(next, "post", post, [[dated("v2", 2, "2026-07-01")]]);
    yield* next.end(listed("post", post));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(["post", "v2"]);
  }),
);

it.effect("a date bound stops only a newest-first list", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), {
      choices: { "filter.date": { after: "2026-06-01" } },
    });
    const c = yield* h.probeOf(id);
    const old = Array.from({ length: 6 }, (_, i) => dated(`o${i}`, i + 1, "2026-01-01"));
    expect(yield* walk(c, "PL", header("PL"), [old])).toEqual(["more"]);
    // Nor do dates its entry probes learn: five old ones turn away and the
    // walk lists on.
    const b = yield* h.add(linkOf("PM"), {
      choices: { howMany: 5, "filter.date": { after: "2026-06-01" } },
    });
    const d = yield* h.probeOf(b.id);
    const undatedRows = Array.from({ length: 5 }, (_, i) => undated(`u${i}`, i + 1));
    expect(yield* walk(d, "PM", header("PM"), [undatedRows])).toEqual(["enough"]);
    yield* d.end(listed("PM", header("PM")));
    const es = yield* h.library.entriesOf({ site: SITE, id: "PM" });
    const probes = yield* Effect.forEach(es, (e) => h.probeOf(b.id, e.id));
    for (const [i, p] of probes.entries())
      yield* p.end(itemProbed(`u${i}`, { date: "2026-01-01" }));
    expect((yield* h.probeOf(b.id)).walk?.cursor).toBe("c1");
  }),
);

it.effect("a walk that ends counts its list's open same-day counts", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    // Not newest first: no older day passes it, so only the walk's end counts it.
    yield* walk(c, "PL", header("PL"), [
      [dated("x", 1, "2026-11-05"), dated("y", 2, "2026-11-05")],
    ]);
    yield* c.end(listed("PL", header("PL")));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(yield* countsIn(h, "PL")).toEqual({ x: 1, y: 2 });
  }),
);

it.effect("a walk runs at most the probe slots plus three of its steps at once", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), {
      choices: { "filter.date": { after: "2000-01-01" } },
    });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [
      Array.from({ length: 10 }, (_, i) => undated(`u${i}`, i + 1)),
    ]);
    yield* c.end(listed("PL", header("PL")));
    const es = yield* h.library.entriesOf({ site: SITE, id: "PL" });
    // The probe slots ship at 2: five entry probes start, the sixth when one ends.
    const first = yield* Effect.forEach(es.slice(0, 5), (e) => h.probeOf(id, e.id));
    const live = ((yield* h.record(id))["steps"] as ReadonlyArray<Rec>).filter(
      (x) => x["kind"] === "entry_probe" && (x["state"] === "running" || x["state"] === "waiting"),
    );
    expect(live.length).toBe(5);
    yield* first[0]!.end(itemProbed("u0"));
    expect((yield* h.probeOf(id, es[5]!.id)).step.on).toBe(es[5]!.id);
  }),
);

it.effect("an edit to a filter on parts offers no list again: it judges parts at begin", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"));
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [items(1, 1)]);
    yield* c.end(listed("PL", header("PL")));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const w = yield* h
      .tasks()
      .writeAdd(key, { choices: { "filter.media": ["audio"] } }, undefined, h.session, false);
    expect((w.notices ?? []).filter((n) => n["code"] === "filter_edited")).toEqual([]);
  }),
);

// ---- The list's question (ARCHITECTURE.md, Questions).
// Expected values are the rule's: a page is the load limit's entries (100,
// as shipped), shown with their positions and preselected; the answer
// decides the page.

// Item rows a listing shows whole, title and length included, which no
// entry probe fills in.
const titled = (from: number, to: number): ReadonlyArray<WalkRow> =>
  items(from, to).map((r) => ({ ...r, title: r.leadsTo.id, duration: 60_000 }));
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
    h.tasks().summarize(out.outcomes, 1),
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
  "which entries: the walk lists one page and a row past it, then asks with every shown entry preselected; no entry's task exists before the answer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 130 });
      const oneDated = titled(1, 60).map((r) =>
        r.position === 1 ? { ...r, date: "2026-01-01" } : r,
      );
      expect(yield* walk(c, "PL", pl, [oneDated, titled(61, 130)])).toEqual(["more", "enough"]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const p = entriesPrompt(q);
      const shown = yield* listedOf(h, q);
      expect(shown.map((e: Rec) => e["position"])).toEqual(
        Array.from({ length: 100 }, (_, i) => i + 1),
      );
      expect([p["listed"]["count"], p["total"], p["more"], p["howMany"]]).toEqual([
        100,
        130,
        true,
        false,
      ]);
      // The prompt names the list that asks, as its listing said it, whose
      // positions name the same entries at every listing; not every row
      // dated.
      expect([p["list"], p["positions"], p["dated"]]).toEqual([
        { item: { site: SITE, id: "PL" }, kind: "playlist", entryWord: "items" },
        true,
        undefined,
      ]);
      expect(shown.every((e) => e["preselected"] === true)).toBe(true);
      // With no how many in the way, the preselection takes the 30 not listed yet.
      expect(p["preselectsRest"]).toBe(true);
      // Each shows its length and what the library holds of it: nothing yet.
      expect([shown[0]!["duration"], shown[0]!["result"]]).toEqual([60_000, "none"]);
      expect(q["step"]).toBe(`${id}.1.screen`);
      expect((yield* h.record(id))["state"]["wait"]["_tag"]).toBe("question");
      expect(yield* h.entryTasks(key, id)).toEqual([]);
    }),
);

it.effect(
  "under a how many the user set, the question says whether the preselection takes the rest not listed yet: not when its places go to the listed entries the filters leave in, which it ticks, but when they outlast them",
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
          };
        });
      // 3 places: v2 is left out by the filter, so v1, v3 and v4 take them,
      // and nothing is left for what isn't listed yet.
      expect(yield* open({ howMany: 3 })).toEqual({ ticked: ["v1", "v3", "v4"], rest: undefined });
      // 5 places fit the 5 entries the filter keeps, and leave none either.
      expect(yield* open({ howMany: 5 })).toEqual({
        ticked: ["v1", "v3", "v4", "v5", "v6"],
        rest: undefined,
      });
      // 8 places outlast the page: the rest is preselected too.
      expect(yield* open({ howMany: 8 })).toEqual({
        ticked: ["v1", "v3", "v4", "v5", "v6"],
        rest: true,
      });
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

it.effect(
  "an answer naming no entries but one to download again past the places a set how many leaves downloads that one too",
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
      yield* openQuestion(h, id);
      // v1 is kept once the filter goes, which leaves v3, shown, past the 2 places.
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
      const v3 = (yield* listedOf(h, q)).find((e) => e["leadsTo"]["id"] === "v3")!;
      yield* send(h, answering(q, { again: [v3["id"]], sizeOk: true }));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v3"]);
    }),
);

it.effect(
  "an answer keeps the entries it names, by id or position range, and turns the rest of the page away: by the filter that leaves one out, else not picked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.title": { excludes: ["v9"] } },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 10)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      // Listed to its end: no More to ask for.
      expect(q["answer"]["slots"].map((s: Rec) => s["need"])).not.toContain("more");
      const shown = yield* listedOf(h, q);
      const w = yield* send(h, answering(q, { keep: [{ from: 2, to: 4 }, shown[7]!["id"]] }));
      expect(w.changed).toEqual([id]);
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2", "v3", "v4", "v8"]);
      const away = yield* h.tasks().entryOf(key, shown[0]!["id"]);
      expect(away!.decision).toMatchObject({ _tag: "turned_away", reason: { code: "not_picked" } });
      // As a client's find of the entry reads it.
      const record = strict(yield* h.tasks().entries.entryRecord(shown[0]!["id"], [key]));
      expect(record["decisions"][0]["decision"]["reason"]["code"]).toBe("not_picked");
      const out = yield* h.tasks().entryOf(key, shown[8]!["id"]);
      expect(out!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "filter", params: { filter: "filter.title" } },
      });
      // Listed to its end and answered: nothing holds the walk.
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "kept_first")).toBeUndefined();
    }),
);

it.effect(
  "a channel whose nested tab's which-entries question is open says nothing kept only once it is answered and kept nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { entries: "ask", "filter.title": { excludes: ["v1", "v2"] } },
      });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-shorts", 1, { listKind: "tab", tab: "shorts" }),
          listRow("CH-videos", 2, { listKind: "tab", tab: "videos" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const tabs = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const videos = tabs.find((e) => e.leadsTo.id === "CH-videos")!;
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      const t = yield* h.probeOf(id, videos.id);
      yield* walk(t, "CH-videos", vh, [titled(1, 2)]);
      yield* t.end(listed("CH-videos", vh));
      const q = yield* openQuestion(h, id);
      // The Shorts tab is already turned away; the open question is no complete walk.
      expect(notice(yield* h.record(id), "nothing_kept")).toBeUndefined();
      yield* send(h, answering(q, {}));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      expect(notice(r, "nothing_kept")!["params"]).toEqual({
        count: 3,
        filters: ["filter.tab", "filter.title"],
        entryWord: "items",
      });
    }),
);

// One add of two lists; each list's own task says what it kept.
it.effect(
  "a paste of two lists gives the notice to the list that kept nothing, not to the one that kept an entry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PL2") },
          ],
          choices: { "filter.title": { excludes: ["w1", "w2"] } },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error("not created");
      const [a, b] = r.tasks.map((t) => t.id) as [string, string];
      const pl = header("PL");
      // An album, whose tracks the notice names as its site's word.
      const pl2 = header("PL2", { kind: "album" });
      const ca = yield* h.probeOf(a);
      const cb = yield* h.probeOf(b);
      yield* walk(ca, "PL", pl, [titled(1, 1)]);
      yield* ca.end(listed("PL", pl));
      const ws = items(1, 2, (n) => `w${n}`).map((x) => ({
        ...x,
        title: x.leadsTo.id,
        duration: 60_000,
      }));
      yield* walk(cb, "PL2", pl2, [ws]);
      yield* cb.end(listed("PL2", pl2));
      const first = yield* h.until(a, (x) => x["state"]["_tag"] === "done");
      const second = yield* h.until(b, (x) => x["state"]["_tag"] === "done");
      expect(notice(first, "nothing_kept")).toBeUndefined();
      expect(notice(second, "nothing_kept")!["params"]).toEqual({
        count: 2,
        filters: ["filter.title"],
        entryWord: "tracks",
      });
    }),
);

it.effect("a Retry of a list that kept an entry and turned another away gives no notice", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), {
      choices: { "filter.title": { excludes: ["v2"] } },
    });
    const pl = header("PL");
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", pl, [titled(1, 2)]);
    yield* c.end(listed("PL", pl));
    const first = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(notice(first, "nothing_kept")).toBeUndefined();
    yield* h.write(id, { retry: true });
    const again = yield* h.probeOf(id);
    yield* walk(again, "PL", pl, [titled(1, 2)]);
    yield* again.end(listed("PL", pl));
    const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(notice(r, "nothing_kept")).toBeUndefined();
  }),
);

it.effect(
  "a channel whose kept tab another input of its add walks gives no notice for the tabs it turned away",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("CH") },
            { _tag: "link", url: linkOf("CH-videos") },
          ],
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error("not created");
      const [chId, tabId] = r.tasks.map((t) => t.id) as [string, string];
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      const tab = yield* h.probeOf(tabId);
      yield* walk(tab, "CH-videos", vh, [items(1, 1)]);
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(chId);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-shorts", 1, { listKind: "tab", tab: "shorts" }),
          listRow("CH-videos", 2, { listKind: "tab", tab: "videos" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const done = yield* h.until(chId, (x) => x["state"]["_tag"] === "done");
      expect(notice(done, "nothing_kept")).toBeUndefined();
      yield* tab.end(listed("CH-videos", vh));
    }),
);

it.effect(
  "a channel whose kept tab another input of its add walks gives no notice for the tabs it turned away, though that input's task ended before the channel walked the tab",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("CH") },
            { _tag: "link", url: linkOf("CH-videos") },
          ],
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error("not created");
      const [chId, tabId] = r.tasks.map((t) => t.id) as [string, string];
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      const tab = yield* h.probeOf(tabId);
      yield* walk(tab, "CH-videos", vh, [items(1, 1)]);
      yield* tab.end(listed("CH-videos", vh));
      yield* h.until(tabId, (x) => x["state"]["_tag"] === "done");
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(chId);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-shorts", 1, { listKind: "tab", tab: "shorts" }),
          listRow("CH-videos", 2, { listKind: "tab", tab: "videos" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      // The channel walks the tab again, whose entries its own task decided.
      const tabs = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const again = yield* h.probeOf(chId, tabs.find((e) => e.leadsTo.id === "CH-videos")!.id);
      yield* walk(again, "CH-videos", vh, [items(1, 1)]);
      yield* again.end(listed("CH-videos", vh));
      const done = yield* h.until(chId, (x) => x["state"]["_tag"] === "done");
      expect(notice(done, "nothing_kept")).toBeUndefined();
    }),
);

it.effect(
  "a list's composed answer has slots for kept entries' own profiles, Download again and the yes to its size, Accept the yes to its size too, and Add without starting is the same answer with the pause beside it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const at = (k: string) => ["batch", 0, "patch", "pick", k];
      expect(q["answer"]["slots"]).toEqual([
        { at: at("keep"), need: "answer", prompt: 0 },
        { at: at("profile"), need: "profile", prompt: 0 },
        { at: at("profiles"), need: "profiles", prompt: 0 },
        { at: at("again"), need: "again", prompt: 0 },
        { at: at("sizeOk"), need: "sizeOk" },
      ]);
      // The preselection keeps no `keep` of its own.
      expect(q["answer"]["call"]["batch"][0]["patch"]["pick"]).toEqual({});
      const paused = (q["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "answer_paused",
      );
      expect(paused?.["call"]["batch"][0]["patch"]).toEqual({
        ...q["answer"]["call"]["batch"][0]["patch"],
        want: "paused",
      });
      expect(paused?.["slots"]).toEqual(q["answer"]["slots"]);
      const accept = (q["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "accept");
      expect(
        (accept!["slots"] as ReadonlyArray<Rec>).filter((sl) => sl["need"] === "sizeOk"),
      ).toEqual([{ at: at("sizeOk"), need: "sizeOk" }]);
    }),
);

// The size rule: a list's answer, Accept and Download the rest that keep
// more than 1,000 entries, or an unknown number, need the person's yes.
const sizeOf = (q: Rec, code: string) =>
  code === "answer"
    ? q["answer"]["size"]
    : (q["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === code)!["size"];

it.effect(
  "a list's answer, Accept or Add without starting past 1,000 entries asks the person's yes to its size: without it, or with a yes to fewer, each is skipped with its size and decides nothing; with it, the answer lands, though the probe that listed the page still runs, and holds once it ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 1200 });
      // The page and a row past it are listed: the question opens before
      // the probe ends.
      expect(yield* walk(c, "PL", pl, [titled(1, 10)])).toEqual(["enough"]);
      const q = yield* openQuestion(h, id);
      // The preselection keeps every entry, counted by the site's total.
      const size = { count: 1200, known: false, ask: true };
      expect(["answer", "accept", "answer_paused"].map((code) => sizeOf(q, code))).toEqual([
        size,
        size,
        size,
      ]);
      const [e1] = yield* listedOf(h, q);
      for (const pick of [{}, { keep: { allBut: [e1!["id"]] } }]) {
        const refused = yield* send(h, answering(q, pick));
        expect(refused.skipped).toEqual([
          expect.objectContaining({
            code: "size_unconfirmed",
            params: { count: pick.keep === undefined ? 1200 : 1199, known: false },
          }),
        ]);
      }
      for (const code of ["accept", "answer_paused"])
        expect((yield* send(h, acting(q, code))).skipped).toEqual([
          expect.objectContaining({
            code: "size_unconfirmed",
            params: { count: 1200, known: false },
          }),
        ]);
      // A yes to fewer, such as 1,100, is no yes.
      const fewer = { count: 1100, known: false, ask: true };
      expect((yield* send(h, answering(q, { sizeOk: fewer }))).skipped).toEqual([
        expect.objectContaining({
          code: "size_unconfirmed",
          params: { count: 1200, known: false },
        }),
      ]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      yield* send(h, answering(yield* openQuestion(h, id), { sizeOk: size }));
      expect(linksOf(yield* h.entryTasks(key, id)).slice(0, 3)).toEqual(["v1", "v2", "v3"]);
      // Its end lists on past the page, as the answer keeps every entry,
      // asking nothing again.
      yield* c.end(listed("PL", pl));
      expect((yield* h.probeOf(id)).walk?.cursor).toBe("c1");
      const r = yield* h.record(id);
      expect([r["state"]["question"], r["needsPerson"]]).toEqual([undefined, false]);
    }),
);

it.effect(
  "the entries prompt says how many of the entries not listed yet the library has, from what it recorded of the list before, never more than the rest, and nothing for a list never listed past its page",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      yield* deliveredBefore(h, "v5");
      yield* deliveredBefore(h, "v9");
      yield* deliveredBefore(h, "v2");
      const pl = header("PL", { total: 10 });
      // A first look at the list recorded all ten.
      const first = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c1 = yield* h.probeOf(first.id);
      yield* walk(c1, "PL", pl, [titled(1, 10)]);
      yield* openQuestion(h, first.id);
      // A second one that lists no further than its page of three.
      const again = yield* h.add(linkOf("PL"), { choices: { entries: "ask", kind: "video" } });
      const c2 = yield* h.probeOf(again.id);
      yield* walk(c2, "PL", pl, [titled(1, 4)]);
      const prompt = entriesPrompt(yield* openQuestion(h, again.id));
      // v2 is listed, v5 and v9 are the rest's.
      expect([prompt["had"], prompt["hadRest"]]).toEqual([1, 2]);
      // Never more than the rest: the list since shrank to five, and the
      // library has four it once held beyond them.
      for (const v of ["v6", "v7", "v8"]) yield* deliveredBefore(h, v);
      const old = yield* h.add(linkOf("PC"), { choices: { entries: "ask" } });
      const c4 = yield* h.probeOf(old.id);
      yield* walk(c4, "PC", header("PC", { total: 10 }), [[...titled(1, 3), ...titled(6, 9)]]);
      yield* openQuestion(h, old.id);
      const shrunk = yield* h.add(linkOf("PC"), { choices: { entries: "ask", kind: "video" } });
      const c5 = yield* h.probeOf(shrunk.id);
      yield* walk(c5, "PC", header("PC", { total: 5 }), [titled(1, 4)]);
      expect(entriesPrompt(yield* openQuestion(h, shrunk.id))["hadRest"]).toBe(2);
      // A list that was never listed past its page has no record of its rest.
      const fresh = header("PN", { total: 10 });
      const other = yield* h.add(linkOf("PN"), { choices: { entries: "ask" } });
      const c3 = yield* h.probeOf(other.id);
      yield* walk(c3, "PN", fresh, [titled(1, 4)]);
      expect(entriesPrompt(yield* openQuestion(h, other.id))["hadRest"]).toBeUndefined();
    }),
);

it.effect(
  "a list's answer of unknown size asks a yes, but one that keeps a known few needs none: the entries it names, none of them, the profile's how many, an asked how many as preselected, or a list listed to its end, its left-out rows aside",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      // No total, and more to list: its size is unknown.
      const open = (choices: Rec = {}) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf("PL"), {
            choices: { entries: "ask", ...choices },
          });
          const c = yield* h.probeOf(id);
          yield* walk(c, "PL", header("PL"), [titled(1, 10)]);
          yield* c.end(listed("PL", header("PL")));
          return { id, key, q: yield* openQuestion(h, id) };
        });
      const unknown = yield* open();
      expect(sizeOf(unknown.q, "answer")).toEqual({ known: false, ask: true });
      expect((yield* send(h, answering(unknown.q, {}))).skipped).toEqual([
        expect.objectContaining({ code: "size_unconfirmed", params: { known: false } }),
      ]);
      const [e1, e2] = yield* listedOf(h, unknown.q);
      expect(
        (yield* send(h, answering(unknown.q, { keep: [e1!["id"], e2!["id"]] }))).skipped,
      ).toEqual([]);
      expect(linksOf(yield* h.entryTasks(unknown.key, unknown.id))).toEqual(["v1", "v2"]);
      // None of them, as Discard after an answer sends.
      const none = yield* open();
      expect((yield* send(h, answering(none.q, { keep: "none" }))).skipped).toEqual([]);
      // A how many the profile sets bounds it.
      const fifty = yield* open({ howMany: 50 });
      expect(sizeOf(fifty.q, "answer")).toEqual({ count: 50, known: false });
      // So does an asked how many, at its preselection, which an answer
      // naming none keeps.
      const asked = yield* open({ entries: undefined, howMany: "ask" });
      expect(sizeOf(asked.q, "answer")).toEqual({ count: 3, known: true });
      expect((yield* send(h, { ...answering(asked.q, {}), patch: { pick: {} } })).skipped).toEqual(
        [],
      );
      expect(linksOf(yield* h.entryTasks(asked.key, asked.id))).toEqual(["v1", "v2", "v3"]);
      // Listed to its end: counted exactly, a row its filters leave out aside.
      const { id } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.title": { excludes: ["v2"] } },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      expect(sizeOf(yield* openQuestion(h, id), "answer")).toEqual({ count: 2, known: true });
    }),
);

it.effect(
  "a row the filters leave out counts toward an answer's size once the answer gives it a profile of its own that keeps it, which its draft's plan counts it under and shows it kept by, the rest under the download's: 1,000 needs no yes, 1,001 does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("picky", { "filter.title": { excludes: ["v2"] } });
      const open = (p: Obj) =>
        Effect.gen(function* () {
          const { id, key } = yield* h.add(linkOf("PL"), p);
          const c = yield* h.probeOf(id);
          const pl = header("PL", { total: 1001 });
          yield* walk(c, "PL", pl, [titled(1, 10)]);
          yield* c.end(listed("PL", pl));
          return { id, key, q: yield* openQuestion(h, id) };
        });
      const small = { profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }] };
      // The download's profile leaves v2 out, and small, given it, keeps it.
      const picky = yield* open({ profile: "picky", choices: { entries: "ask" } });
      // The site's 1,001 less v2, which the filter leaves out.
      expect(sizeOf(picky.q, "answer")).toEqual({ count: 1000, known: false });
      const page = yield* listedOf(h, picky.q);
      const p2 = page[1];
      expect(p2!["out"]).toMatchObject({ code: "filter" });
      // The preselection keeps the three shown: v2 too, under small.
      expect(yield* screenedOf(h, answering(picky.q, small))).toEqual({
        byProfile: [
          { count: 1000, known: false },
          { profile: "small", count: 1, known: true },
        ],
        entries: [{ entry: p2!["id"] }],
        preselected: page.map((e) => e["id"]),
        preselectsRest: true,
      });
      expect((yield* send(h, answering(picky.q, small))).skipped).toEqual([
        expect.objectContaining({
          code: "size_unconfirmed",
          params: { count: 1001, known: false },
        }),
      ]);
    }),
);

it.effect(
  "under a how many the user set, a draft that gives entries profiles says which shown entries its preselection keeps: one the download's profile leaves out but its own profile keeps takes a place, which the next entry then loses",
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
    }),
);

// A draft that changes an entry filter beside its pick, giving no entry a
// profile, judges the shown entries under the choices it leaves: its size
// and the preselection it says read the new filter, not the page's
// verdicts.
it.effect(
  "a draft that changes an entry filter beside its pick preselects and counts the shown entries under that filter",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", howMany: 2, "filter.title": "ask" },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 6)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const page = yield* listedOf(h, q);
      const idOf = (v: string) => page.find((e) => e["leadsTo"]["id"] === v)!["id"];
      const s = yield* screenedOf(h, answering(q, {}, { "filter.title": { excludes: ["v1"] } }));
      // The page shows the 2 the how many takes; v1 the new filter leaves out.
      expect(s?.["preselected"]).toEqual([idOf("v2")]);
    }),
);

it.effect(
  "an answer's size says how many of the entries it counts the add's duplicates choice skips: the had ones it keeps, none under download again, and says nothing of one it leaves out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1");
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      // Download all counts the three tasks it starts, one of which ends as a duplicate.
      const had = { count: 3, known: true, skipped: 1 };
      expect(["answer", "accept", "answer_paused"].map((code) => sizeOf(q, code))).toEqual([
        had,
        had,
        had,
      ]);
      const [e1, e2, e3] = yield* listedOf(h, q);
      const sizeKeeping = (...keep: Array<Rec>) =>
        Effect.map(
          acceptOf(h, answering(q, { keep: keep.map((e) => e["id"]) })),
          (a) => a?.["size"],
        );
      expect(yield* sizeKeeping(e2!, e3!)).toEqual({ count: 2, known: true });
      expect(yield* sizeKeeping(e1!, e3!)).toEqual({ count: 2, known: true, skipped: 1 });
      // Judged under the profile an answer gives it, v1, had as a video, isn't had as audio.
      const audio = acceptOf(
        h,
        answering(q, { profiles: [{ entries: [e1!["id"]], profile: "builtin.audio" }] }),
      );
      expect((yield* audio)?.["size"]).toEqual({ count: 3, known: true });
      // Download again leaves none to skip.
      yield* h.write(id, { choices: { duplicates: "again" } });
      expect(sizeOf(yield* openQuestion(h, id), "answer")).toEqual({ count: 3, known: true });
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
  "Download the rest says how many of the rows the walk listed and left the add skips, the had ones, and counts the rest with them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      yield* deliveredBefore(h, "v2");
      yield* deliveredBefore(h, "v5");
      yield* deliveredBefore(h, "v9");
      const { id } = yield* h.add(linkOf("PL"));
      const pl = header("PL", { total: 10 });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 10)]);
      yield* c.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      // The first three are kept, v2 among them; v5 and v9 are among the 7 left.
      expect(notice(r, "kept_first")!["actions"][0]["size"]).toEqual({
        count: 7,
        known: true,
        skipped: 2,
      });
    }),
);

it.effect(
  "a paste's Download carries the entries each of its questions skips, with the videos it counts beside them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1");
      const { key, ids } = yield* pasted(h, [linkOf("PL"), VB]);
      const [pl] = ids as [string, string];
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* openQuestion(h, pl);
      // The playlist's three, one of them had, and the video not probed yet.
      expect((yield* addActionOf(h, key, "accept"))?.["size"]).toEqual({
        count: 4,
        known: true,
        skipped: 1,
      });
    }),
);

// Bug: a playlist whose site gave its total on the first page, while later
// pages were still listing, counted as an unknown number on the paste's
// Download, though its row showed the total.
it.effect(
  "a paste's Download counts a list still listing at most its site's total within its how many, and a channel, whose entries are tabs, as unknown",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const listing = (id: string, h0: ListHeader, rows: ReadonlyArray<WalkRow>, choices = {}) =>
        Effect.gen(function* () {
          const { key, ids } = yield* pasted(h, [linkOf(id)], choices);
          const c = yield* h.probeOf(ids[0]!);
          yield* walk(c, id, h0, [rows]);
          yield* h.until(ids[0]!, (x) => x["state"]["question"]?.["pending"] === true);
          return (yield* addActionOf(h, key, "accept"))?.["size"];
        });
      // Five by the site's count, two listed so far.
      expect(yield* listing("PL", header("PL", { total: 5 }), titled(1, 2))).toEqual({
        count: 5,
        known: false,
      });
      // Within a how many the user set, here the add's.
      expect(
        yield* listing("PM", header("PM", { total: 5 }), titled(1, 2), { howMany: 3 }),
      ).toEqual({
        count: 3,
        known: false,
      });
      const tabs: ReadonlyArray<WalkRow> = [
        {
          leadsTo: { site: SITE, id: "CH-videos" },
          isList: true,
          position: 1,
          link: linkOf("CH-videos"),
        },
      ];
      expect(yield* listing("CH", header("CH", { kind: "channel", total: 3 }), tabs)).toEqual({
        known: false,
        ask: true,
      });
    }),
);

it.effect(
  "a list's question asks once, for all the shown entries its profile's kind leaves none of, which profile they read, preselecting none: the answer's missing profile keeps them, and left out they are turned away as before; a kind the add set asks nothing",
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
      // A profile the user doesn't have is refused as any other.
      expect((yield* send(h, answering(q, { missing: "builtin.nothere" }))).skipped).toMatchObject([
        { code: "not_found" },
      ]);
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
  "a turn-away about an item made before its add's profile changed never turns away another entry of that item a Retry walks under the changed profile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("p", { kind: "audio" });
      const { id, key } = yield* h.add(linkOf("PL"), { profile: "p" });
      // A video with no sound part, which audio can't make.
      const v = itemProbed("v");
      if (v._tag !== "done") throw new Error("not an offer");
      const row = { ...items(1, 1, () => "v")[0]!, probed: v.value };
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [[row]]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const decisionOf = (entry: string) =>
        Effect.map(h.tasks().entryOf(key, entry), (e) => e!.decision);
      const [inPL] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      expect(yield* decisionOf(inPL!.id)).toMatchObject({
        _tag: "turned_away",
        reason: { code: "wrong_kind" },
      });
      // p now takes what an item serves, and PL now also lists L2, which
      // lists v again.
      yield* h.settings.write(
        [
          {
            ref: { _tag: "profile", key: "p" },
            patch: { choices: { kind: "as_served" } },
          } as never,
        ],
        { dryRun: false, who: h.session, at: 2 },
      );
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      yield* walk(again, "PL", header("PL"), [[row, listRow("L2", 2)]]);
      yield* again.end(listed("PL", header("PL")));
      const l2 = (yield* h.library.entriesOf({ site: SITE, id: "PL" })).find(
        (e) => e.leadsTo.id === "L2",
      )!;
      const p2 = yield* h.probeOf(id, l2.id);
      yield* walk(p2, "L2", header("L2"), [[row]]);
      yield* p2.end(listed("L2", header("L2")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      // PL's entry stays decided; L2's, under the changed p, is kept.
      expect(yield* decisionOf(inPL!.id)).toMatchObject({ _tag: "turned_away" });
      const [inL2] = yield* h.library.entriesOf({ site: SITE, id: "L2" });
      expect(yield* decisionOf(inL2!.id)).toMatchObject({ _tag: "kept" });
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v"]);
    }),
);

it.effect(
  "an answer's Accept counts an entry it gives a profile under that profile and the choices the answer changed: a title filter the answer sets that leaves the entry out does, and the answer turns it away",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const accept = yield* acceptOf(
        h,
        answering(
          q,
          { profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }] },
          { "filter.title": { excludes: ["v2"] } },
        ),
      );
      expect(accept?.["size"]).toEqual({ count: 2, known: true });
      expect((yield* send(h, itemOf(accept!))).skipped).toEqual([]);
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v3"]);
    }),
);

it.effect(
  "an answer giving entries a profile removed since it was drafted is refused not_found before any yes to its size, and its draft offers no Accept, its plan marking that profile gone and counting nothing under it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      yield* h.profile("small", { "quality.height": 360 });
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 1200 });
      yield* walk(c, "PL", pl, [titled(1, 10)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const draft = answering(q, {
        profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }],
      });
      // Its size asks a yes while small is there.
      expect((yield* acceptOf(h, draft))?.["size"]).toMatchObject({ ask: true });
      yield* h.settings.remove([{ ref: { _tag: "profile", key: "small" } }], {
        dryRun: false,
        who: h.session,
        at: 1,
      });
      expect(yield* acceptOf(h, draft)).toBeUndefined();
      // The site's 1,200 less v2, which counts nowhere.
      expect(yield* screenedOf(h, draft)).toEqual({
        byProfile: [
          { count: 1199, known: false },
          { profile: "small", known: false, gone: true },
        ],
        entries: [],
      });
      expect((yield* send(h, draft)).skipped).toMatchObject([{ code: "not_found" }]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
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
          params: { count: 1050, known: false },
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
  "Download the rest past 1,000 entries asks the person's yes to its size: without it, or with a yes to fewer, it is skipped with its size and the list stays stopped; a few left need none",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"));
      const pl = header("PL", { total: 5000 });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 150)]);
      yield* c.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const take = notice(r, "kept_first")!["actions"][0];
      expect([take["size"], take["slots"]]).toEqual([
        { count: 4900, known: false, ask: true },
        [{ at: ["batch", 0, "patch", "rest", "sizeOk"], need: "sizeOk" }],
      ]);
      for (const rest of [{}, { sizeOk: { count: 4000, known: false, ask: true as const } }]) {
        const refused = yield* h.write(id, { rest, retry: true });
        expect([refused.changed, refused.skipped]).toEqual([
          [],
          [
            expect.objectContaining({
              code: "size_unconfirmed",
              params: { count: 4900, known: false },
            }),
          ],
        ]);
      }
      expect(notice(yield* h.record(id), "kept_first")).toBeDefined();
      expect((yield* h.write(id, { rest: { sizeOk: take["size"] }, retry: true })).changed).toEqual(
        [id],
      );
      // 50 listed and left, and 10 the site counts past them.
      const few = yield* h.add(linkOf("PS"));
      const ps = header("PS", { total: 160 });
      const fc = yield* h.probeOf(few.id);
      yield* walk(fc, "PS", ps, [items(1, 150, (n) => `w${n}`)]);
      yield* fc.end(listed("PS", ps));
      const ended = yield* h.until(few.id, (x) => x["state"]["_tag"] === "done");
      expect(notice(ended, "kept_first")!["actions"][0]["size"]).toEqual({
        count: 60,
        known: false,
      });
      expect((yield* h.write(few.id, { rest: {}, retry: true })).changed).toEqual([few.id]);
    }),
);

it.effect(
  "`plan` over a list task's draft judges it as the question's plan does, over the library type's sample",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const p = yield* h.tasks().preview(
        {
          _tag: "edit",
          items: [
            {
              ref: { _tag: "task", id },
              patch: { choices: q["answer"]["call"]["batch"][0]["patch"]["choices"] },
              checked: { invalid: {}, notBuilt: [] },
            },
          ],
        },
        h.session,
      );
      // The folder's free space is read afresh by each, so only where it is.
      const rows = (x: Rec) => [
        x["offer"],
        x["sample"],
        x["names"],
        x["folder"]["path"],
        x["needs"],
      ];
      expect(rows(p.planned[0] as Rec)).toEqual(rows(q["plan"]["planned"][0]));
    }),
);

// A task's offer says it is a list, as its list's header reported it.
it.effect("a list task's offer carries the list's kind, order and total as entries", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
    const c = yield* h.probeOf(id);
    const head = header("PL", { newestFirst: true, total: 3 });
    yield* walk(c, "PL", head, [titled(1, 3)]);
    yield* c.end(listed("PL", head));
    yield* openQuestion(h, id);
    const r = (yield* h.tasks().taskRecord(id, true)) as unknown as Rec;
    expect(r["offer"]["entries"]).toEqual({ kind: "playlist", newestFirst: true, total: 3 });
  }),
);

it.effect(
  "the preselection keeps the page and what the list's how many resolves to: Automatic lists on past the page and keeps all, a user-set count holds",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(10);
      const all = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(all.id);
      const pl = header("PL", { total: 16 });
      yield* walk(c, "PL", pl, [titled(1, 15)]);
      yield* c.end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, all.id), {}));
      const next = yield* h.probeOf(all.id);
      yield* walk(next, "PL", pl, [titled(16, 16)]);
      yield* next.end(listed("PL", pl));
      const r = yield* h.until(all.id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(all.key, all.id)).length).toBe(16);
      expect(notice(r, "kept_first")).toBeUndefined();

      const some = yield* h.add(linkOf("PM"), { choices: { entries: "ask", howMany: 12 } });
      const m = yield* h.probeOf(some.id);
      const pm = header("PM", { total: 15, kind: "album" });
      yield* walk(m, "PM", pm, [titled(1, 15)]);
      yield* m.end(listed("PM", pm));
      const q = yield* openQuestion(h, some.id);
      expect((yield* listedOf(h, q)).length).toBe(10);
      yield* send(h, answering(q, {}));
      const s = yield* h.until(some.id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(some.key, some.id)).length).toBe(12);
      expect(notice(s, "kept_first")?.["params"]).toEqual({
        count: 12,
        of: 15,
        entryWord: "tracks",
      });
    }),
);

it.effect(
  "a list's own task is told from its entries' downloads by listTask, so a count of downloads can leave it out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 3 });
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, id), {}));
      const idsOf = (where: Rec) =>
        Effect.map(h.tasks().select({ add: [key], ...where }), (s) => s.rows.map((r) => r.t.id));
      const entries = (yield* h.entryTasks(key, id)).map((t) => t.id);
      expect(entries.length).toBe(3);
      expect(yield* idsOf({ listTask: true })).toEqual([id]);
      expect((yield* idsOf({ listTask: false })).sort()).toEqual([...entries].sort());
      expect((yield* idsOf({})).sort()).toEqual([id, ...entries].sort());
    }),
);

it.effect(
  "everything-but keeps every entry but those it names, entries listed past the page included, and turns those away not picked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(10);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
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

it.effect(
  "Download again names kept entries, whose tasks set duplicates to again in their own layer; naming one the answer doesn't keep is refused",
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
    }),
);

it.effect(
  "an answer naming entries it can't is refused, and plan over a draft naming them offers no Accept: a range past what is listed, one that counts backwards, or one on a list whose positions shift (newest first, or different at each listing, as its prompt says), an id the page doesn't show, which that plan counts nowhere, counting the rest, and shows not shown where the draft gives it a profile",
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
      const unseen = yield* send(h, answering(q, { keep: { allBut: ["e_not_on_the_page"] } }));
      expect(unseen.skipped).toMatchObject([
        { code: "pick_refused", params: { why: "not_shown" } },
      ]);
      const backwards = yield* send(h, answering(q, { keep: [{ from: 3, to: 1 }] }));
      expect(backwards.skipped).toMatchObject([
        { code: "pick_refused", params: { why: "range_reversed" } },
      ]);
      // Plan over a draft naming them offers no Accept, as over one it takes.
      expect(yield* acceptOf(h, answering(q, {}))).toBeDefined();
      for (const pick of [
        { keep: [{ from: 2, to: 5 }] },
        { keep: [{ from: 3, to: 1 }] },
        { profiles: [{ entries: ["e_not_on_the_page"], profile: "builtin.audio" }] },
      ])
        expect(yield* acceptOf(h, answering(q, pick))).toBeUndefined();
      // Its plan counts the rest, and shows an id it gives a profile not shown.
      expect(
        yield* screenedOf(
          h,
          answering(q, {
            keep: { allBut: ["e_also_not_on_the_page"] },
            profiles: [{ entries: ["e_not_on_the_page"], profile: "builtin.audio" }],
          }),
        ),
      ).toEqual({
        byProfile: [
          { count: 3, known: true },
          { profile: "builtin.audio", count: 0, known: true },
        ],
        entries: [
          { entry: "e_not_on_the_page", out: expect.objectContaining({ code: "not_shown" }) },
        ],
      });
      for (const pick of [
        { keep: { allBut: ["e_not_on_the_page"] } },
        { again: ["e_not_on_the_page"] },
      ])
        expect(yield* screenedOf(h, answering(q, pick))).toEqual({
          byProfile: [{ count: 3, known: true }],
          entries: [],
        });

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

it.effect(
  "a list's row says how many of its entries the library has, as its task's duplicates choice counts them, whether or not a question is open",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1");
      const rowHad = (id: string) =>
        Effect.map(h.record(id), (r) => r["summary"]?.["list"]?.["had"] as number | undefined);
      const listed2 = (list: string, choices: Obj) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf(list), { choices: choices });
          const c = yield* h.probeOf(id);
          yield* walk(c, list, header(list), [titled(1, 2)]);
          yield* c.end(listed(list, header(list)));
          return id;
        });
      // A question open: its prompt and the row agree.
      const asking = yield* listed2("PL", { entries: "ask" });
      const q = yield* openQuestion(h, asking);
      expect(yield* rowHad(asking)).toBe(1);
      expect(entriesPrompt(q)["had"]).toBe(1);
      // No question: the row still says it.
      const all = yield* listed2("PM", { entries: "all" });
      yield* h.until(all, (x) => x["summary"]?.["list"]?.["had"] === 1);
      // Download again counts none.
      const again = yield* listed2("PN", { entries: "all", duplicates: "again" });
      yield* h.until(again, (x) => x["summary"]?.["list"] !== undefined);
      expect(yield* rowHad(again)).toBeUndefined();
    }),
);

it.effect(
  "a list's row counts an item the library has as a document, which an item with no picture or sound is taken as, among what it has under the video kind",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1", false, "documents");
      const { id } = yield* h.add(linkOf("PD"), { choices: { kind: "video", entries: "all" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PD", header("PD"), [titled(1, 2)]);
      yield* c.end(listed("PD", header("PD")));
      const row = yield* h.until(id, (x) => x["summary"]?.["list"]?.["had"] === 1);
      expect(row["summary"]["list"]["had"]).toBe(1);
    }),
);

it.effect(
  "a list's row counts what its open question counts as had, never an entry its list no longer holds, so the row agrees with its Download all",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1");
      // The list once held v1; listed again it holds v2 and v3.
      const first = yield* h.add(linkOf("PT"), { choices: { entries: "ask" } });
      const c1 = yield* h.probeOf(first.id);
      yield* walk(c1, "PT", header("PT"), [titled(1, 2)]);
      yield* c1.end(listed("PT", header("PT")));
      yield* openQuestion(h, first.id);
      const again = yield* h.add(linkOf("PT"), { choices: { entries: "ask", kind: "video" } });
      const c2 = yield* h.probeOf(again.id);
      yield* walk(c2, "PT", header("PT"), [titled(2, 3)]);
      yield* c2.end(listed("PT", header("PT")));
      const q = yield* openQuestion(h, again.id);
      expect(entriesPrompt(q)["had"]).toBe(0);
      const row = yield* h.record(again.id);
      expect(row["summary"]["list"]["had"]).toBeUndefined();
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

it.effect("an entry probe's offer keeps a shown row's had mark until Library judges it again", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    // v1 is had as a video; listed bare, any result marks it.
    yield* deliveredBefore(h, "v1");
    const { id } = yield* h.add(linkOf("PV"), { choices: { entries: "ask" } });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PV", header("PV"), [items(1, 1, () => "v1")]);
    yield* c.end(listed("PV", header("PV")));
    const q = yield* openQuestion(h, id);
    const [v1] = yield* listedOf(h, q);
    expect(v1!["had"]).toBe(true);
    // Its offer, a picture alone, would turn the mark off, but Library
    // can't judge it now.
    h.cut.judgeEntry = true;
    yield* (yield* h.probeOf(id, v1!["id"] as string)).end(itemProbed("v1"));
    const landed = yield* h.until(id, (x) =>
      Effect.map(listedOf(h, x["state"]["question"]), (es) => es[0]!["probing"] === false),
    );
    expect(h.cut.judgeEntry).toBe(false);
    expect((yield* listedOf(h, landed["state"]["question"]))[0]!["had"]).toBe(true);
  }),
);

it.effect(
  "a delivery of a listed entry's item after the question opens tells the walk's task, moves that entry's stamp alone, and the prompt counts it; another task beginning to make one shows it being made, not had, and no longer once that task lets it go",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      const at = entriesPrompt(q)["listed"]["of"]["where"]["walk"];
      const [v1, v2] = (yield* listedOf(h, q)).map((e) => e["id"] as string);
      const stamps = Effect.map(
        h.tasks().listed.rows(at),
        (rs) => new Map(rs.map((r) => [r.entry, r.stamp])),
      );
      const entry = (e: string) =>
        Effect.map(listedOf(h, q), (es) => es.find((x) => x["id"] === e)!);
      // The first change of the walk's task since `from` after which the
      // entry's record satisfies `pred`.
      const told = (from: number, e: string, pred: (r: Rec) => boolean) =>
        Effect.gen(function* () {
          const changes = (yield* h.hub.since(from))!;
          return yield* changes.pipe(
            Stream.filter((x) => "change" in x && x.change.type === "task" && x.change.key === id),
            Stream.mapEffect(() => entry(e)),
            Stream.filter(pred),
            Stream.runHead,
          );
        }).pipe(Effect.scoped);
      const before = yield* stamps;
      const delivering = h.hub.current();
      yield* deliveredBefore(h, "v1");
      yield* told(delivering, v1!, (r) => r["had"] === true);
      const after = yield* stamps;
      expect([after.get(v1!) === before.get(v1!), after.get(v2!) === before.get(v2!)]).toEqual([
        false,
        true,
      ]);
      expect(entriesPrompt((yield* h.record(id))["state"]["question"])["had"]).toBe(1);
      expect(yield* entry(v1!)).toMatchObject({ had: true, result: "present" });

      const making = h.hub.current();
      yield* h.library.begin(
        {
          task: "other-v2",
          epoch: 1,
          item: { site: SITE, id: "v2", link: linkOf("v2") },
          catalog: { title: "v2" },
          kind: "video",
          parts: ["picture", "sound"],
          libraryType: "general",
          folder: path.join(h.dir, "other"),
          need: 0,
        },
        3,
      );
      yield* told(making, v2!, (r) => r["result"] === "being_made");
      expect(entriesPrompt((yield* h.record(id))["state"]["question"])["had"]).toBe(1);
      const lettingGo = h.hub.current();
      yield* h.library.abandon("other-v2");
      yield* told(lettingGo, v2!, (r) => r["result"] === "none");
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

it.effect("Add without starting adds the kept entries' tasks paused, with the list's task", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
    yield* c.end(listed("PL", header("PL")));
    const q = yield* openQuestion(h, id);
    const item = (q["actions"] as ReadonlyArray<Rec>).find((a) => a["code"] === "answer_paused")![
      "call"
    ]["batch"][0];
    yield* h.tasks().writeItem(item.ref, item.patch, item.revision, h.session, false);
    expect((yield* h.entryTasks(key, id)).map((t) => t.want)).toEqual(["paused", "paused"]);
    const actions = (yield* h.record(id))["actions"] as ReadonlyArray<Rec>;
    expect(actions.map((a) => a["code"])).toContain("resume");
  }),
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
        expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v3"]);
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
      // Listing on past the page, it is active, and no longer looked up.
      const after = yield* h.record(id);
      expect(after["state"]["_tag"]).toBe("active");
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

// The item-or-list question holds the probe, and its answer
// decides only what the probe gets (ARCHITECTURE.md, Questions); Interactive
// asks on after it, and a look-up stays looked up until its first answer
// beyond item or list (ARCHITECTURE.md, Adds and subscriptions, "A look-up
// is an add").
it.effect(
  "a link naming both, asked item or list, starts its probe only once answered, in its first attempt, and the list's answer walks the list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add("http://fixture.test/item/x?list=L", {
        choices: { itemOrList: "ask" },
      });
      const q = yield* openQuestion(h, id);
      expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
      yield* send(h, answering(q, {}, { itemOrList: "list" }));
      const probe = yield* h.probeOf(id);
      expect([probe.walk !== undefined, probe.step.epoch]).toEqual([true, 1]);
    }),
);

it.effect(
  "an entry whose link names both is its item: an add asking item or list never asks it of the entry, whose probe starts",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { itemOrList: "ask" } });
      const c = yield* h.probeOf(id);
      const both = items(1, 1).map((r) => ({ ...r, link: "http://fixture.test/item/v1?list=PL" }));
      yield* walk(c, "PL", header("PL"), [both]);
      yield* c.end(listed("PL", header("PL")));
      const [entry] = yield* h.entryTasks(key, id);
      expect((yield* h.record(entry!.id))["state"]["question"]).toBeUndefined();
      expect((yield* h.probeOf(entry!.id)).walk).toBeUndefined();
    }),
);

it.effect(
  "a look-up of a link naming both asks item or list alone before its probe; answered the list, it asks which entries, still looked up",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      const { id, key } = yield* h.add(both, {
        choices: { "*": "ask", itemOrList: "ask" },
        facts: { lookUp: true },
      });
      const early = yield* openQuestion(h, id);
      expect((early["prompts"] as ReadonlyArray<Rec>).map((p) => p["choice"])).toEqual([
        "itemOrList",
      ]);
      expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
      yield* send(h, answering(early, {}, { itemOrList: "list" }));
      const c = yield* h.probeOf(id);
      const pl = header("L", { total: 160 });
      yield* walk(c, "L", pl, [titled(1, 150)]);
      yield* c.end(listed("L", pl));
      const q = yield* openQuestion(h, id);
      expect(entriesPrompt(q)).toBeDefined();
      const r = yield* h.record(id);
      expect([r["state"]["_tag"], r["state"]["wait"]["_tag"], r["needsPerson"]]).toEqual([
        "queued",
        "looked_up",
        false,
      ]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
    }),
);

// An add that asks nothing is no look-up, whatever its facts say, so a
// link naming both takes its usual item, never the look-up's list.
it.effect("a plain add whose facts say look-up takes a link naming both as its video", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const both = "http://fixture.test/item/x?list=L";
    const { id } = yield* h.add(both, { choices: { "*": "accepted" }, facts: { lookUp: true } });
    const c = yield* h.probeOf(id);
    expect([c.link, c.walk]).toEqual([both, undefined]);
  }),
);

// An edit of item or list on a task nothing has decided yet looks the
// link up again as the edit says, from any client, sent to the task or to
// its one-input add, where the task's edit lands too.
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([["its task"], ["its add"]] as const)(
  "a link naming both, listed as its list with nothing decided, switched to the video by an edit of %s, looks the video up instead, still looked up; one an answer decided keeps its list",
  ([via]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      const toVideo = (task: string, add: string) =>
        via === "its task"
          ? h.write(task, { choices: { itemOrList: "item" } })
          : h
              .tasks()
              .writeAdd(add, { choices: { itemOrList: "item" } }, undefined, h.session, false);
      const both = "http://fixture.test/item/x?list=L";
      const { id, key } = yield* h.add(both, {
        choices: { "*": "ask", itemOrList: "ask" },
        facts: { lookUp: true },
      });
      yield* send(h, answering(yield* openQuestion(h, id), {}, { itemOrList: "list" }));
      const c = yield* h.probeOf(id);
      yield* walk(c, "L", header("L", { total: 3 }), [titled(1, 3)]);
      yield* c.end(listed("L", header("L", { total: 3 })));
      expect(entriesPrompt(yield* openQuestion(h, id))).toBeDefined();
      yield* toVideo(id, key);
      const again = yield* h.probeOf(id);
      expect([again.link, again.walk]).toEqual([both, undefined]);
      yield* again.end(itemProbed("x"));
      const q = yield* openQuestion(h, id);
      expect(promptsOf(q)).toContain("kind");
      expect(entriesPrompt(q)).toBeUndefined();
      const r = yield* h.record(id);
      expect([r["state"]["_tag"], r["state"]["wait"]["_tag"]]).toEqual(["queued", "looked_up"]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);

      const decided = yield* h.add("http://fixture.test/item/y?list=M", {
        choices: { "*": "ask", itemOrList: "ask" },
        facts: { lookUp: true },
      });
      yield* send(h, answering(yield* openQuestion(h, decided.id), {}, { itemOrList: "list" }));
      const m = yield* h.probeOf(decided.id);
      const head = header("M", { total: 2, title: "Fixture M" });
      yield* walk(m, "M", head, [titled(1, 2)]);
      yield* m.end(listed("M", head));
      yield* send(h, answering(yield* openQuestion(h, decided.id), {}, { kind: "audio" }));
      yield* toVideo(decided.id, decided.key);
      // Not looked up again: its list's download goes on.
      const kept = yield* h.record(decided.id);
      expect([kept["state"]["_tag"], kept["summary"]?.["title"]]).toEqual(["active", "Fixture M"]);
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
it.effect(
  "a pasted link naming both whose list its site doesn't serve, as a Mix it doesn't build, leads to its video alone: its add offers Download and nothing to switch to the video",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, ["http://fixture.test/item/x?list=RDx"], {
        itemOrList: "list",
      });
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      yield* c.end(itemProbed("x"));
      yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      expect(yield* addActionOf(h, key, "accept")).toBeDefined();
      for (const code of ["download_item", "download_item_paused", "choose_item", "keep_list"])
        expect(yield* addActionOf(h, key, code)).toBeUndefined();
    }),
);
it.effect(
  "a pasted link naming both lists its list at once, asking nothing, and its add offers the video alone: Download this video looks the video up instead and downloads it, and its Add without starting adds it paused",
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
        r.position === 2 ? { ...r, leadsTo: { site: "fixture", id: "x" }, title: "Fixture x" } : r,
      );
      yield* walk(c, "L", head, [entries]);
      yield* c.end(listed("L", head));
      const q = yield* openQuestion(h, id);
      expect(promptsOf(q)).not.toContain("itemOrList");
      const listedRow = yield* h.record(id);
      // Its row names the list, and which video of it was pasted.
      expect([
        listedRow["state"]["wait"]["_tag"],
        listedRow["summary"]?.["title"],
        listedRow["summary"]?.["named"],
      ]).toEqual(["looked_up", "Fixture L", { title: "Fixture x" }]);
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
      const paused = yield* h.record(m);
      expect([paused["state"]["wait"]["_tag"], paused["state"]["wait"]["by"]]).toEqual([
        "paused",
        "add",
      ]);
      expect(paused["state"]["question"]["plan"]["planned"][0]["choices"]["itemOrList"].value).toBe(
        "item",
      );
      expect(yield* h.entryTasks(later.key, m)).toEqual([]);
    }),
);

it.effect(
  "a pasted link naming both whose list is listed offers Choose before downloading…, which looks the video up alone and starts nothing: the add keeps its Download, which then downloads the video",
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
      const again = yield* h.probeOf(id);
      expect([again.link, again.walk]).toEqual([both, undefined]);
      yield* again.end(itemProbed("x"));
      const looked = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      expect(looked["state"]["wait"]["_tag"]).toBe("looked_up");
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      // Switched to the video: nothing is left to switch, and Download is the add's.
      expect(yield* addActionOf(h, key, "choose_item")).toBeUndefined();
      expect(yield* addActionOf(h, key, "download_item")).toBeUndefined();
      yield* runBatch(h, yield* addActionOf(h, key, "accept"));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "active");
      expect(done["state"]["_tag"]).toBe("active");
    }),
);

it.effect(
  "a pasted link naming both whose list is listed offers Keep the list, which answers item or list as the list and starts nothing: the item is no longer offered, the list's question stays open with the picks saved before it, and the add's Download still downloads the list as they pick",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      const { key, ids } = yield* pasted(h, [both], { itemOrList: "list" });
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      const head = header("L", { total: 3, title: "Fixture L" });
      yield* walk(c, "L", head, [titled(1, 3)]);
      // Before the list's question is open there is nothing to keep it as.
      expect(yield* addActionOf(h, key, "keep_list")).toBeUndefined();
      yield* c.end(listed("L", head));
      const q = yield* openQuestion(h, id);
      for (const code of ["download_item", "choose_item", "keep_list"])
        expect(yield* addActionOf(h, key, code)).toBeDefined();
      const [e1, , e3] = yield* listedOf(h, q);
      const picks = { keep: [e1!["id"], e3!["id"]] };
      const save = acting(q, "save_answer");
      yield* send(h, {
        ...save,
        patch: { savedAnswer: { ...save.patch.savedAnswer, pick: picks } },
      });
      yield* runBatch(h, yield* addActionOf(h, key, "keep_list"));
      for (const code of ["download_item", "download_item_paused", "choose_item", "keep_list"])
        expect(yield* addActionOf(h, key, code)).toBeUndefined();
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      const kept = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      expect(kept["state"]["wait"]["_tag"]).toBe("looked_up");
      // Nothing started: the look-up's task stays queued.
      expect(kept["state"]["_tag"]).toBe("queued");
      expect((yield* openQuestion(h, id))["savedAnswer"]["pick"]).toEqual(picks);
      yield* runBatch(h, yield* addActionOf(h, key, "accept"));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v3"]);
    }),
);

it.effect(
  "Keep the list on a list past 1,000 videos asks no yes to its size, since it starts nothing, and withdraws the item as for a small one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      const { key, ids } = yield* pasted(h, [both], { itemOrList: "list" });
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      const head = header("L", { total: 1500, title: "Fixture L" });
      yield* walk(c, "L", head, [titled(1, 1500)]);
      yield* c.end(listed("L", head));
      yield* openQuestion(h, id);
      yield* runBatch(h, yield* addActionOf(h, key, "keep_list"));
      expect(yield* addActionOf(h, key, "download_item")).toBeUndefined();
      expect(yield* h.entryTasks(key, id)).toEqual([]);
    }),
);

// A video looked up alone out of a list it listed keeps what it knew of
// the list, so the row reads as the list did and Download all counts it.
it.effect(
  "a pasted link naming both, switched to its video alone, keeps its list's title, kind and count in its row and counts its Download all by them, which asks no yes for a list that small",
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
      yield* (yield* h.probeOf(id)).end(itemProbed("x"));
      const row = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      expect(row["summary"]).toMatchObject({
        title: "Fixture L",
        list: { total: 3, kind: "playlist" },
      });
      for (const code of ["download_list", "download_list_paused"])
        expect((yield* addActionOf(h, key, code))?.["size"]).toEqual({ count: 3, known: true });
    }),
);

// The video's row mirrors its list's actions, so the way back is as
// plain as the way there.
it.effect(
  "a pasted link naming both, switched to its video alone, offers its list again as Download the playlist, Add the playlist without starting and Open the playlist, which looks the list up again",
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
      // As a list, only the way to its video is offered.
      for (const code of ["download_list", "download_list_paused", "choose_list"])
        expect(yield* addActionOf(h, key, code)).toBeUndefined();
      yield* runBatch(h, yield* addActionOf(h, key, "choose_item"));
      const alone = yield* h.probeOf(id);
      yield* alone.end(itemProbed("x"));
      yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      for (const code of ["choose_item", "download_item", "download_item_paused"])
        expect(yield* addActionOf(h, key, code)).toBeUndefined();
      const all = yield* addActionOf(h, key, "download_list");
      expect([
        all?.["message"],
        (yield* addActionOf(h, key, "download_list_paused"))?.["message"],
        (yield* addActionOf(h, key, "choose_list"))?.["message"],
      ]).toEqual([
        "Download the playlist",
        "Add the playlist without starting",
        "Open the playlist",
      ]);
      yield* runBatch(h, yield* addActionOf(h, key, "choose_list"));
      const again = yield* h.probeOf(id);
      expect(again.link).toBe(both);
      yield* walk(again, "L", head, [titled(1, 3)]);
      yield* again.end(listed("L", head));
      yield* openQuestion(h, id);
      // Back as a list, with its way to the video offered again, and nothing started.
      expect(yield* addActionOf(h, key, "download_item")).toBeDefined();
      expect(yield* addActionOf(h, key, "download_list")).toBeUndefined();
      expect(yield* h.entryTasks(key, id)).toEqual([]);
    }),
);

it.effect(
  "a pasted link naming both, switched to its video alone, adds its list paused from Add the playlist without starting",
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
      // The list was counted when it was listed: no yes is asked for 3.
      expect(act?.["size"]).toEqual({ count: 3, known: true });
      yield* runBatch(h, act);
      const again = yield* h.probeOf(id);
      expect(again.link).toBe(both);
      yield* walk(again, "L", head, [titled(1, 3)]);
      yield* again.end(listed("L", head));
      const paused = yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "paused");
      expect(paused["state"]["wait"]["by"]).toBe("add");
      // Looked up again as its list, covered by the paused Download.
      expect(paused["summary"]?.["list"]).toEqual({
        total: 3,
        kind: "playlist",
        entryWord: "items",
      });
      expect(yield* h.entryTasks(key, id)).toEqual([]);
    }),
);

// The list a video's link names was never listed here, so only item or list
// says the add's Download over it starts many, until it is listed.
it.effect(
  "a pasted link naming both, looked up as its video and never listed, switched to its list by Download all, counts as an unknown number of downloads: the add's Download is refused without the yes to it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      const { key, ids } = yield* pasted(h, [both], { itemOrList: "item" });
      const id = ids[0]!;
      yield* (yield* h.probeOf(id)).end(itemProbed("x"));
      yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "looked_up");
      const all = yield* addActionOf(h, key, "download_list");
      expect(all?.["size"]).toEqual({ known: false, ask: true });
      const [toList, accept] = all!["call"]["batch"] as ReadonlyArray<Rec>;
      yield* h
        .tasks()
        .writeItem(toList!["ref"], toList!["patch"], toList!["revision"], h.session, false);
      const refused = yield* h
        .tasks()
        .writeAdd(accept!["ref"]["key"], accept!["patch"], undefined, h.session, false);
      expect(refused.skipped.map((k) => k.code)).toEqual(["size_unconfirmed"]);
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

// Item or list says where one link leads, never what a profile keeps.
it.effect(
  "where a pasted link leads, its list or its video alone, is no change a profile is offered to keep",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/x?list=L";
      const { key, ids } = yield* pasted(h, [both], {
        itemOrList: "list",
        "quality.frameRate": 30,
      });
      const id = ids[0]!;
      const changed = () =>
        Effect.map(h.tasks().taskRecord(id, true), (r) =>
          (((r as Rec | undefined)?.["profileActions"] ?? []) as ReadonlyArray<Rec>).map((a) => [
            a["code"],
            (a["changes"] as ReadonlyArray<Rec>).map((x) => x["choice"]),
          ]),
        );
      // Back unsets only the frame rate, so the link still leads where it did.
      const rows = [
        ["save_as_profile", ["quality.frameRate"]],
        ["update_profile", ["quality.frameRate"]],
        ["make_default", ["quality.frameRate"]],
        ["back_to_profile", ["quality.frameRate"]],
      ];
      const c = yield* h.probeOf(id);
      const head = header("L", { total: 3 });
      yield* walk(c, "L", head, [titled(1, 3)]);
      yield* c.end(listed("L", head));
      yield* openQuestion(h, id);
      expect(yield* changed()).toEqual(rows);
      yield* runBatch(h, yield* addActionOf(h, key, "download_item"));
      yield* (yield* h.probeOf(id)).end(itemProbed("x"));
      yield* h.until(id, (x) => x["state"]["_tag"] === "active");
      expect(yield* changed()).toEqual(rows);
    }),
);

// A list task's planned entry reads the walk's choices from the layers it
// runs under, as its question's prompts do, so How many, Order and the
// filters show where each came from instead of Automatic.
it.effect(
  "an edit of a list's task plans the walk's choices from the layer that sets them, not as Automatic",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const edited = yield* h.settings.write(
        [
          {
            ref: { _tag: "defaults" },
            patch: { choices: { howMany: 25, order: "reversed", "quality.height": 720 } },
          },
        ],
        { dryRun: false, who: h.session, at: 2_000_000 },
      );
      if (edited._tag !== "done") throw new Error(JSON.stringify(edited));
      const { ids } = yield* pasted(h, ["http://fixture.test/list/L"], {
        "filter.title": { excludes: ["trailer"] },
      });
      const id = ids[0]!;
      const c = yield* h.probeOf(id);
      yield* walk(c, "L", header("L", { total: 3 }), [titled(1, 3)]);
      yield* c.end(listed("L", header("L", { total: 3 })));
      yield* openQuestion(h, id);
      const p = yield* h.tasks().preview(
        {
          _tag: "edit",
          items: [
            {
              ref: { _tag: "task", id },
              patch: { choices: {} },
              checked: { invalid: {}, notBuilt: [] },
            },
          ],
        },
        h.session,
      );
      const choices = (p.planned[0] as Rec)["choices"] as Rec;
      expect([
        choices["howMany"],
        choices["order"],
        choices["quality.height"],
        choices["filter.title"],
      ]).toMatchObject([
        { value: 25, layer: "defaults" },
        { value: "reversed", layer: "defaults" },
        { value: 720, layer: "defaults" },
        { value: { excludes: ["trailer"] }, layer: "add" },
      ]);
    }),
);

// A link naming a video and its list, pasted, is one row: a link naming
// both that its add still offers as the video alone leads to no download
// yet; pasted with others, it is its list.
it.effect(
  "a pasted link naming both, listed as its list with nothing answered, is one row with its playlist's own link pasted beside it, and pasted alone, its add offers the video alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const listsAll = (id: string, list: string) =>
        Effect.gen(function* () {
          const c = yield* h.probeOf(id);
          yield* walk(c, list, header(list), [titled(1, 2)]);
          yield* c.end(listed(list, header(list)));
        });
      const together = yield* pasted(
        h,
        ["http://fixture.test/item/x?list=L", "http://fixture.test/list/L"],
        { itemOrList: "list" },
      );
      const [both, own] = together.ids as [string, string];
      yield* listsAll(both, "L");
      yield* listsAll(own, "L");
      yield* h.until(both, () => Effect.map(repeatsOf(h, together.key), (r) => r.length > 0));
      expect(yield* repeatsOf(h, together.key)).toEqual([{ input: 1, of: 0, task: both }]);
      expect(yield* h.record(own)).toBeUndefined();
      // Pasted with another link, its video alone is never offered.
      expect(yield* addActionOf(h, together.key, "download_item")).toBeUndefined();

      const alone = yield* pasted(h, ["http://fixture.test/item/y?list=M"], { itemOrList: "list" });
      yield* listsAll(alone.ids[0]!, "M");
      yield* openQuestion(h, alone.ids[0]!);
      expect(yield* addActionOf(h, alone.key, "download_item")).toBeDefined();
      expect((yield* h.record(alone.ids[0]!))["state"]["wait"]["_tag"]).toBe("looked_up");
    }),
);

it.effect(
  "a look-up of two links naming both, one answered the video, asks its choices once probed, still looked up, fetching nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Two inputs, so the answer lands in the task's own layer.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: "http://fixture.test/item/x?list=L" },
            { _tag: "link", url: "http://fixture.test/item/y?list=L" },
          ],
          choices: { "*": "ask", itemOrList: "ask" },
          facts: { lookUp: true },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const id = r.tasks[0]!.id;
      const early = yield* openQuestion(h, id);
      expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
      yield* send(h, answering(early, {}, { itemOrList: "item" }));
      const c = yield* h.probeOf(id);
      expect(c.walk).toBeUndefined();
      yield* c.end(itemProbed("x"));
      const q = yield* openQuestion(h, id);
      expect((q["prompts"] as ReadonlyArray<Rec>).map((p) => p["choice"])).toContain("kind");
      const after = yield* h.record(id);
      expect([after["state"]["wait"]["_tag"], after["needsPerson"]]).toEqual(["looked_up", false]);
      expect(h.fetches).toEqual([]);
    }),
);

// In one paste, two links are the same only when they lead to the
// same download, the same video alone or the same list.
it.effect(
  "a video-in-playlist link answered Whole playlist and the same video's bare link are two downloads in one paste",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const inList = "http://fixture.test/item/x?list=L";
      const bare = "http://fixture.test/item/x";
      // The plan repeats neither, as the add does.
      const p = yield* h
        .tasks()
        .preview(
          { _tag: "links", inputs: [inList, bare].map((url) => ({ _tag: "link", url })) },
          h.session,
        );
      expect(p.planned.map((x) => (x["input"] as Obj)["repeatOf"])).toEqual([undefined, undefined]);
      const { key, ids } = yield* pasted(h, [inList, bare]);
      expect(ids).toHaveLength(2);
      const [list, video] = ids as [string, string];
      expect(video).not.toBe(list);
      yield* send(h, answering(yield* openQuestion(h, list), {}, { itemOrList: "list" }));
      const c = yield* h.probeOf(list);
      expect(c.walk).toBeDefined();
      const v = yield* h.probeOf(video);
      expect(v.link).toBe(bare);
      yield* walk(c, "L", header("L"), [titled(1, 2)]);
      yield* c.end(listed("L", header("L")));
      yield* v.end(itemProbed("x"));
      // Probed, the video asks its own choices, a row of its own.
      const q = yield* openQuestion(h, video);
      expect((q["prompts"] as ReadonlyArray<Rec>).map((p) => p["choice"])).toContain("kind");
      // Listed, the playlist asks which entries, a download of its own.
      expect(entriesPrompt(yield* openQuestion(h, list))).toBeDefined();
      // Neither input's download is the other's.
      expect((yield* h.tasks().addRecord(key))?.["repeats"]).toEqual([]);
    }),
);

// The inputs whose downloads an add's record says other inputs' tasks
// make, by input, since nothing promises their order.
const repeatsOf = (h: Effect.Success<typeof setup>, key: string) =>
  Effect.map(h.tasks().addRecord(key), (a) =>
    [
      ...((a?.["repeats"] ?? []) as ReadonlyArray<{ input: number; of?: number; task: string }>),
    ].sort((x, y) => x.input - y.input),
  );
// A two-input add that isn't a look-up, so the other link's task goes on
// without an answer: a link naming both a video and its playlist, then
// `other`.
const bothThen = (
  h: Effect.Success<typeof setup>,
  other: string,
  both = "http://fixture.test/item/x?list=L",
) =>
  Effect.gen(function* () {
    const r = yield* h.tasks().add(
      {
        inputs: [
          { _tag: "link", url: both },
          { _tag: "link", url: other },
        ],
        choices: { itemOrList: "ask", "filter.date": { after: "2026-06-01" } },
      } as never,
      h.session,
    );
    if (r._tag !== "created") throw new Error(JSON.stringify(r));
    return { key: r.key, ids: r.tasks.map((t) => t.id) as [string, string] };
  });
const promptsOf = (q: Rec) => (q["prompts"] as ReadonlyArray<Rec>).map((p) => p["choice"]);

it.effect(
  "a video-in-playlist link answered just the video is one download with the video's bare link in one paste, and answered Whole playlist with the playlist's link: the later input's task goes whichever probe ends first, each input it stood for is recorded as the kept one's, and the kept one goes on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const inList = "http://fixture.test/item/x?list=L";
      const bareLink = "http://fixture.test/item/x";
      // Just the video: the bare link's task, probed first and asking its
      // own choices, goes, the first link's task the one download, which
      // then asks its own.  The bare link pasted again repeats it from the
      // start, then the first link.
      const video = yield* pasted(h, [inList, bareLink, bareLink]);
      const [both, bare, again] = video.ids as [string, string, string];
      expect(again).toBe(bare);
      expect(yield* repeatsOf(h, video.key)).toEqual([{ input: 2, of: 1, task: bare }]);
      yield* (yield* h.probeOf(bare)).end(itemProbed("x"));
      yield* openQuestion(h, bare);
      yield* send(h, answering(yield* openQuestion(h, both), {}, { itemOrList: "item" }));
      yield* (yield* h.probeOf(both)).end(itemProbed("x"));
      yield* h.until(both, () => Effect.map(repeatsOf(h, video.key), (r) => r.length > 1));
      expect(yield* h.record(bare)).toBeUndefined();
      expect(yield* repeatsOf(h, video.key)).toEqual([
        { input: 1, of: 0, task: both },
        { input: 2, of: 0, task: both },
      ]);
      expect(promptsOf(yield* openQuestion(h, both))).toContain("kind");
      // The first link's task probed first, the bare link's task goes all
      // the same, in a paste of another video's links, which replaces the
      // first.
      const first = yield* pasted(h, [
        "http://fixture.test/item/y?list=L",
        "http://fixture.test/item/y",
      ]);
      const [both7, bare7] = first.ids as [string, string];
      yield* send(h, answering(yield* openQuestion(h, both7), {}, { itemOrList: "item" }));
      yield* (yield* h.probeOf(both7)).end(itemProbed("y"));
      yield* openQuestion(h, both7);
      yield* (yield* h.probeOf(bare7)).end(itemProbed("y"));
      yield* h.until(both7, () => Effect.map(repeatsOf(h, first.key), (r) => r.length > 0));
      expect(yield* h.record(bare7)).toBeUndefined();
      expect(yield* repeatsOf(h, first.key)).toEqual([{ input: 1, of: 0, task: both7 }]);
      // Whole playlist: the playlist link's task, listed and asking which
      // entries, goes.
      const list = yield* pasted(h, [
        "http://fixture.test/item/z?list=L",
        "http://fixture.test/list/L",
      ]);
      const [both2, own] = list.ids as [string, string];
      const o = yield* h.probeOf(own);
      yield* walk(o, "L", header("L"), [titled(1, 2)]);
      yield* o.end(listed("L", header("L")));
      yield* openQuestion(h, own);
      yield* send(h, answering(yield* openQuestion(h, both2), {}, { itemOrList: "list" }));
      const c = yield* h.probeOf(both2);
      yield* walk(c, "L", header("L"), [titled(1, 2)]);
      yield* c.end(listed("L", header("L")));
      yield* h.until(both2, () => Effect.map(repeatsOf(h, list.key), (r) => r.length > 0));
      expect(entriesPrompt(yield* openQuestion(h, both2))).toBeDefined();
      expect(yield* h.record(own)).toBeUndefined();
      expect(yield* repeatsOf(h, list.key)).toEqual([{ input: 1, of: 0, task: both2 }]);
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

it.effect(
  "a link naming both a video and its playlist repeats only one naming both the same, in the plan and the add, and two naming the video in different playlists, each answered just the video, are one download",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const links = [
        "http://fixture.test/item/x?list=L",
        "http://fixture.test/item/x?list=L",
        "http://fixture.test/item/x?list=M",
      ];
      const p = yield* h
        .tasks()
        .preview({ _tag: "links", inputs: links.map((url) => ({ _tag: "link", url })) }, h.session);
      expect(p.planned.map((x) => (x["input"] as Obj)["repeatOf"])).toEqual([
        undefined,
        0,
        undefined,
      ]);
      const { key, ids } = yield* pasted(h, links);
      expect(ids[1]).toBe(ids[0]);
      expect(ids[2]).not.toBe(ids[0]);
      expect(yield* repeatsOf(h, key)).toEqual([{ input: 1, of: 0, task: ids[0] }]);
      // Each answered just the video, both lead to it alone: the later
      // input's task goes, though its probe ended first.
      const [l, m] = [ids[0]!, ids[2]!];
      yield* send(h, answering(yield* openQuestion(h, l), {}, { itemOrList: "item" }));
      yield* send(h, answering(yield* openQuestion(h, m), {}, { itemOrList: "item" }));
      yield* (yield* h.probeOf(m)).end(itemProbed("x"));
      yield* openQuestion(h, m);
      yield* (yield* h.probeOf(l)).end(itemProbed("x"));
      yield* h.until(l, () => Effect.map(h.record(m), (r) => r === undefined));
      expect(yield* h.record(m)).toBeUndefined();
      expect(yield* repeatsOf(h, key)).toEqual([
        { input: 1, of: 0, task: l },
        { input: 2, of: 0, task: l },
      ]);
    }),
);

it.effect(
  "a video-in-playlist link's task goes for another link of its add that leads to the same download and has begun: answered, fetching, a walk that decided an entry, done",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Fetching: the bare link's task fetches before the first link's
      // answer.
      const video = yield* bothThen(h, "http://fixture.test/item/x");
      const [both, bare] = video.ids;
      yield* (yield* h.probeOf(bare)).end(itemProbed("x"));
      yield* h.until(bare, () => h.fetches.some((f) => f.step.task === bare));
      yield* send(h, answering(yield* openQuestion(h, both), {}, { itemOrList: "item" }));
      yield* (yield* h.probeOf(both)).end(itemProbed("x"));
      // The fold records the repeat, then removes the task that goes, then
      // tells of the one that stays.
      yield* h.until(bare, () => Effect.map(h.record(both), (r) => r === undefined));
      expect(yield* h.record(both)).toBeUndefined();
      expect(yield* repeatsOf(h, video.key)).toEqual([{ input: 0, of: 1, task: bare }]);
      // Answered: in a paste, the bare link's task answered while paused,
      // so it fetches nothing.
      const asked = yield* pasted(h, [
        "http://fixture.test/item/x?list=L",
        "http://fixture.test/item/x",
      ]);
      const [both3, bare3] = asked.ids as [string, string];
      yield* (yield* h.probeOf(bare3)).end(itemProbed("x"));
      yield* h.write(bare3, { want: "paused" });
      yield* send(h, answering(yield* openQuestion(h, bare3), {}));
      yield* send(h, answering(yield* openQuestion(h, both3), {}, { itemOrList: "item" }));
      yield* (yield* h.probeOf(both3)).end(itemProbed("x"));
      yield* h.until(bare3, () => Effect.map(h.record(both3), (r) => r === undefined));
      expect(yield* h.record(both3)).toBeUndefined();
      expect(h.fetches.some((f) => f.step.task === bare3)).toBe(false);
      expect(yield* repeatsOf(h, asked.key)).toEqual([{ input: 0, of: 1, task: bare3 }]);
      // A walk that decided an entry: the playlist link's walk keeps its
      // first entry before the answer, and its task goes on: its second
      // entry, showing no date, waits for its entry probe.
      const list = yield* bothThen(h, "http://fixture.test/list/L");
      const [both2, own] = list.ids;
      const o = yield* h.probeOf(own);
      const rows = items(1, 2).map((r) => (r.position === 1 ? { ...r, date: "2026-07-01" } : r));
      yield* walk(o, "L", header("L"), [rows]);
      yield* o.end(listed("L", header("L")));
      yield* h.until(own, (x) => x["steps"].some((st: Rec) => st["kind"] === "entry_probe"));
      yield* h.until(own, () => Effect.map(h.entryTasks(list.key, own), (ts) => ts.length > 1));
      yield* send(h, answering(yield* openQuestion(h, both2), {}, { itemOrList: "list" }));
      const c = yield* h.probeOf(both2);
      yield* walk(c, "L", header("L"), [rows]);
      yield* c.end(listed("L", header("L")));
      yield* h.until(own, () => Effect.map(h.record(both2), (r) => r === undefined));
      expect(yield* h.record(both2)).toBeUndefined();
      expect((yield* h.record(own))["state"]["ended"]).toBeUndefined();
      expect(yield* repeatsOf(h, list.key)).toEqual([{ input: 0, of: 1, task: own }]);
      // Done: the playlist link's task made its download, and the first
      // link's task goes.
      const made = yield* bothThen(
        h,
        "http://fixture.test/list/Q",
        "http://fixture.test/item/x?list=Q",
      );
      const [both5, own5] = made.ids;
      const dated = items(1, 2).map((r) => ({ ...r, date: "2026-07-01" }));
      const o5 = yield* h.probeOf(own5);
      yield* walk(o5, "Q", header("Q"), [dated]);
      yield* o5.end(listed("Q", header("Q")));
      yield* h.until(own5, (x) => x["state"]["_tag"] === "done");
      yield* send(h, answering(yield* openQuestion(h, both5), {}, { itemOrList: "list" }));
      const c5 = yield* h.probeOf(both5);
      yield* walk(c5, "Q", header("Q"), [dated]);
      yield* c5.end(listed("Q", header("Q")));
      yield* h.until(own5, () => Effect.map(h.record(both5), (r) => r === undefined));
      expect(yield* h.record(both5)).toBeUndefined();
      expect(yield* repeatsOf(h, made.key)).toEqual([{ input: 0, of: 1, task: own5 }]);
    }),
);

it.effect("a cancelled or failed task of the add takes no other's place", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    // Cancelled, the bare link's task made nothing, so the first link's
    // task makes the download.
    const dropped = yield* bothThen(
      h,
      "http://fixture.test/item/y",
      "http://fixture.test/item/y?list=L",
    );
    const [both4, bare4] = dropped.ids;
    yield* (yield* h.probeOf(bare4)).end(itemProbed("y"));
    yield* h.write(bare4, { want: "cancelled" });
    yield* h.until(bare4, (x) => x["state"]["_tag"] === "cancelled");
    yield* send(h, answering(yield* openQuestion(h, both4), {}, { itemOrList: "item" }));
    yield* (yield* h.probeOf(both4)).end(itemProbed("y"));
    yield* h.until(both4, () => h.fetches.some((f) => f.step.task === both4));
    expect(yield* repeatsOf(h, dropped.key)).toEqual([]);
    // Failed, likewise.
    const lost = yield* bothThen(
      h,
      "http://fixture.test/item/w",
      "http://fixture.test/item/w?list=L",
    );
    const [both6, bare6] = lost.ids;
    yield* (yield* h.probeOf(bare6)).end(itemProbed("w"));
    yield* h.until(bare6, () => h.fetches.some((f) => f.step.task === bare6));
    yield* h.fetches
      .find((f) => f.step.task === bare6)!
      .end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "refused" } },
      });
    yield* h.until(bare6, (x) => x["state"]["_tag"] === "failed");
    yield* send(h, answering(yield* openQuestion(h, both6), {}, { itemOrList: "item" }));
    yield* (yield* h.probeOf(both6)).end(itemProbed("w"));
    yield* h.until(both6, () => h.fetches.some((f) => f.step.task === both6));
    expect(yield* repeatsOf(h, lost.key)).toEqual([]);
  }),
);

it.effect(
  "two links of one add that lead to the same video stay two downloads when both tasks have fetched before the later probe ends",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("a") },
            { _tag: "link", url: linkOf("b") },
          ],
          choices: { "*": "ask" },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [a, b] = r.tasks.map((t) => t.id) as [string, string];
      const fetching = (id: string, epoch: number) =>
        h.until(id, () => h.fetches.some((f) => f.step.task === id && f.step.epoch === epoch));
      // The later link's task, answered, fetches and fails; the first's,
      // answered, fetches; then the later one's Retry probes it again, and
      // it fetches anew.
      yield* (yield* h.probeOf(b)).end(itemProbed("x"));
      yield* send(h, answering(yield* openQuestion(h, b), {}));
      yield* fetching(b, 1);
      yield* h.fetches
        .find((f) => f.step.task === b)!
        .end({
          _tag: "failed",
          failure: { code: "engine_error", params: { engine: "fake", output: "refused" } },
        });
      yield* h.until(b, (x) => x["state"]["_tag"] === "failed");
      yield* (yield* h.probeOf(a)).end(itemProbed("x"));
      yield* send(h, answering(yield* openQuestion(h, a), {}));
      yield* fetching(a, 1);
      // Paused, so the network is free for the later one's next fetch.
      yield* h.write(a, { want: "paused" });
      yield* h.write(b, { retry: true });
      yield* (yield* h.probeOf(b)).end(itemProbed("x"));
      yield* fetching(b, 2);
      expect(yield* h.record(a)).toBeDefined();
      expect(yield* repeatsOf(h, r.key)).toEqual([]);
    }),
);

// The paste bar holds one paste at a time: a new paste replaces the one
// still waiting, as its Clear would, so a link and its list pasted apart
// never both wait to walk the same list.
it.effect(
  "a new paste replaces its device's paste still waiting: each task of it still looked up goes, a failed one included, its add with it, while a task its Download covered or its row answered, with its add, and another device's paste stay",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const covered = yield* pasted(h, [VA]);
      yield* sendAdd(h, yield* addActionOf(h, covered.key, "accept"));
      // One row answered by its own Download, the other still looked up.
      const partly = yield* pasted(h, [VB, "http://fixture.test/item/c"]);
      const [answered, quiet] = partly.ids as [string, string];
      yield* (yield* h.probeOf(answered)).end(itemProbed("b"));
      yield* send(h, answering(yield* openQuestion(h, answered), {}));
      const first = yield* pasted(h, [VA, VB, "http://fixture.test/item/d"]);
      expect(first.ids[0]).not.toBe(covered.ids[0]);
      expect(yield* h.record(quiet)).toBeUndefined();
      expect(yield* h.record(answered)).toBeDefined();
      expect(yield* h.tasks().addRecord(partly.key)).toBeDefined();
      // Failed, a row still waits with its paste.
      yield* (yield* h.probeOf(first.ids[2]!)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "it failed" } },
      });
      yield* h.until(first.ids[2]!, (x) => x["state"]["_tag"] === "failed");
      const phone = yield* pasted(h, [VB], {}, { ...h.session, device: "d_phone" });
      const second = yield* pasted(h, [VB]);
      expect(second.ids[0]).not.toBe(first.ids[1]);
      expect(yield* repeatsOf(h, second.key)).toEqual([]);
      for (const id of first.ids) expect(yield* h.record(id)).toBeUndefined();
      expect(yield* h.tasks().addRecord(first.key)).toBeUndefined();
      expect(yield* h.record(covered.ids[0]!)).toBeDefined();
      expect(yield* h.record(phone.ids[0]!)).toBeDefined();
    }),
);

// A paste of a link naming a video and its playlist beside the playlist's
// own link takes both as the list: its Download, pressed before either
// is listed, must still walk the list once.
it.effect(
  "a pasted link naming both and its playlist's own link pasted beside it, the paste's Download pressed before either lists, are one row once both list it: the later link's task goes",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const paste = yield* pasted(
        h,
        ["http://fixture.test/item/y?list=M", "http://fixture.test/list/M"],
        { itemOrList: "list" },
      );
      const [both, own] = paste.ids as [string, string];
      yield* sendAdd(h, yield* addActionOf(h, paste.key, "accept"));
      for (const id of [both, own]) {
        const c = yield* h.probeOf(id);
        yield* walk(c, "M", header("M"), [titled(1, 2)]);
        yield* c.end(listed("M", header("M")));
      }
      yield* h.until(both, () => Effect.map(repeatsOf(h, paste.key), (r) => r.length > 0));
      expect(yield* repeatsOf(h, paste.key)).toEqual([{ input: 1, of: 0, task: both }]);
      expect(yield* h.record(own)).toBeUndefined();
    }),
);

it.effect(
  "a look-up whose listing fails needs no person before it is answered or covered by its paste's Download, while an add that isn't one does",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const failure: Failed = {
        code: "engine_error",
        params: { engine: "fake", output: "it failed" },
      };
      const failed = (facts: Obj, list: string) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf(list), { choices: { "*": "ask" }, facts });
          yield* (yield* h.probeOf(id)).end({ _tag: "failed", failure });
          return (yield* h.until(id, (x) => x["state"]["_tag"] === "failed"))["needsPerson"];
        });
      expect(yield* failed({ lookUp: true }, "PL")).toBe(false);
      expect(yield* failed({}, "PM")).toBe(true);
      // The queue's Needs you counts the add that isn't one alone.
      expect((yield* h.tasks().queueView).needsPerson.count).toBe(1);
      // Covered by the paste's Download, it is decided, no longer
      // quiet, whether it fails after the Download or before it.
      const { key, ids } = yield* pasted(h, [linkOf("PN")]);
      yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
      yield* (yield* h.probeOf(ids[0]!)).end({ _tag: "failed", failure });
      expect((yield* h.until(ids[0]!, (x) => x["state"]["_tag"] === "failed"))["needsPerson"]).toBe(
        true,
      );
      const before = yield* pasted(h, [linkOf("PO")]);
      yield* (yield* h.probeOf(before.ids[0]!)).end({ _tag: "failed", failure });
      yield* h.until(before.ids[0]!, (x) => x["state"]["_tag"] === "failed");
      yield* sendAdd(h, yield* addActionOf(h, before.key, "accept"));
      expect((yield* h.record(before.ids[0]!))["needsPerson"]).toBe(true);
    }),
);

// The core marks each task still a look-up, so a client shows a
// paste's rows once without copying the quiet rule.
it.effect(
  "a task says it is a quiet look-up while its paste waits for Download, failed included, and not once Download covers it, nor in an add that isn't one",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const failure: Failed = {
        code: "engine_error",
        params: { engine: "fake", output: "it failed" },
      };
      const { key, ids } = yield* pasted(h, [linkOf("PL"), linkOf("PM")]);
      yield* h.probeOf(ids[0]!);
      expect((yield* h.record(ids[0]!))["quietLookUp"]).toBe(true);
      yield* (yield* h.probeOf(ids[1]!)).end({ _tag: "failed", failure });
      expect((yield* h.until(ids[1]!, (x) => x["state"]["_tag"] === "failed"))["quietLookUp"]).toBe(
        true,
      );
      yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
      expect((yield* h.record(ids[0]!))["quietLookUp"]).toBeUndefined();
      expect((yield* h.record(ids[1]!))["quietLookUp"]).toBeUndefined();
      const { id } = yield* h.add(linkOf("PN"), { choices: { "*": "ask" } });
      expect((yield* h.record(id))["quietLookUp"]).toBeUndefined();
    }),
);

// A quiet look-up that failed waits with its paste, which a client
// shows from its watch of all tasks, so that watch starts with it.
it.effect("a watch of all tasks starts with a quiet look-up that failed", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const failure: Failed = {
      code: "engine_error",
      params: { engine: "fake", output: "it failed" },
    };
    const { ids } = yield* pasted(h, [linkOf("PL")]);
    yield* (yield* h.probeOf(ids[0]!)).end({ _tag: "failed", failure });
    yield* h.until(ids[0]!, (x) => x["state"]["_tag"] === "failed");
    expect((yield* h.tasks().watchStart({}, undefined)).send).toEqual(ids);
  }),
);

// The queue's counts by state and by section and its one figure are its
// downloads': the tray's "downloading" and the window's figure never count
// a paste's links while they wait for Download, which the paste row shows,
// and the list a count opens agrees with it.
it.effect(
  "a paste's look-ups count in neither the queue's tasks, its sections nor its progress until its Download covers them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL")]);
      yield* h.probeOf(ids[0]!);
      const looked = yield* h.tasks().queueView;
      expect([looked.tasks, looked.progress]).toEqual([[], undefined]);
      expect(looked.sections.filter((g) => g.count > 0)).toEqual([]);
      yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
      // The next paste, still looked up, leaves the covered one be.
      const other = (yield* pasted(h, [linkOf("PM")])).ids[0]!;
      yield* h.probeOf(other);
      const covered = yield* h.tasks().queueView;
      expect([
        covered.tasks.map((g) => [g.key, g.count]),
        covered.progress,
        (yield* h.record(other))["state"]["_tag"],
      ]).toEqual([[[{ state: "queued" }, 1]], { unit: "bytes" }, "queued"]);
      // A group's ref lists what it counted, though the other paste's
      // look-up is in the same state; the look-ups have a ref of their own.
      const listed = (where: Rec) =>
        Effect.map(h.tasks().select(where), (s) => s.rows.map((r) => r.t.id));
      expect(yield* listed((covered.tasks[0]!.of as Rec)["where"])).toEqual([ids[0]]);
      const counted = covered.sections.filter((g) => g.count > 0);
      expect(counted.map((g) => [g.key, g.count])).toEqual([[{ section: "inLine" }, 1]]);
      expect(yield* listed((counted[0]!.of as Rec)["where"])).toEqual([ids[0]]);
      expect(yield* listed({ quietLookUp: true })).toEqual([other]);
    }),
);

// A paste row's X has a Remove to send from the start, whether its
// link is still being looked up, failed or asked, and clearing the paste
// leaves no add, as a trial add's removal leaves none.
it.effect(
  "a look-up's task offers Remove until its paste's Download covers it, and Remove clears it, its add going with its last task",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const removing = (r: Rec) =>
        Effect.gen(function* () {
          const a = (r["actions"] as ReadonlyArray<Rec>).find((x) => x["code"] === "remove");
          if (a === undefined) throw new Error("the task offers no Remove");
          expect([a["call"]["_tag"], a["deletes"]]).toEqual(["remove", true]);
          const item = a["call"]["batch"][0];
          yield* h.tasks().writeItem(item.ref, { remove: true }, item.revision, h.session, false);
        });
      const { key, ids } = yield* pasted(h, [
        linkOf("PA"),
        "http://fixture.test/item/x?list=L",
        linkOf("PB"),
      ]);
      // Still being looked up.
      yield* removing(yield* h.record(ids[0]!));
      expect(yield* h.record(ids[0]!)).toBeUndefined();
      // Asked item or list.
      yield* removing(yield* openQuestion(h, ids[1]!).pipe(Effect.andThen(h.record(ids[1]!))));
      expect(yield* h.record(ids[1]!)).toBeUndefined();
      expect(yield* h.tasks().addRecord(key)).toBeDefined();
      // Failed, its last task.
      yield* (yield* h.probeOf(ids[2]!)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "it failed" } },
      });
      yield* removing(yield* h.until(ids[2]!, (x) => x["state"]["_tag"] === "failed"));
      expect(yield* h.tasks().addRecord(key)).toBeUndefined();
      // Covered by the paste's Download, it is a download like any other.
      const covered = yield* pasted(h, [linkOf("PC")]);
      yield* sendAdd(h, yield* addActionOf(h, covered.key, "accept"));
      expect(codesOf(yield* h.record(covered.ids[0]!))).not.toContain("remove");
    }),
);

it.effect(
  "a paste's last row cleared leaves its add while a download it started is left, across a restart",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL"), linkOf("PB")]);
      const c = yield* h.probeOf(ids[0]!);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      yield* send(h, answering(yield* openQuestion(h, ids[0]!), {}));
      const entries = (yield* h.entryTasks(key, ids[0]!))
        .map((t) => t.id)
        .filter((id) => id !== ids[1]);
      expect(entries).toHaveLength(2);
      yield* h.write(ids[0]!, { remove: true });
      const row = (yield* h.record(ids[1]!))["actions"].find((a: Rec) => a["code"] === "remove");
      const item = row["call"]["batch"][0];
      yield* h.tasks().writeItem(item.ref, { remove: true }, item.revision, h.session, false);
      yield* h.restart;
      expect(yield* h.tasks().addRecord(key)).toBeDefined();
      for (const id of entries) expect(yield* h.record(id), id).toBeDefined();
    }),
);

it.effect(
  "an add marked as a look-up that isn't interactive is a plain add, whose question needs a person",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const plain = yield* h.add(linkOf("PM"), {
        choices: { entries: "ask", "*": "accepted" },
        facts: { lookUp: true },
      });
      const p = yield* h.probeOf(plain.id);
      yield* walk(p, "PM", header("PM"), [titled(1, 2)]);
      yield* p.end(listed("PM", header("PM")));
      yield* openQuestion(h, plain.id);
      const pr = yield* h.record(plain.id);
      expect([pr["state"]["wait"]["_tag"], pr["needsPerson"]]).toEqual(["question", true]);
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
  session = h.session,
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
const VA = "http://fixture.test/item/a";
const VB = "http://fixture.test/item/b";

it.effect(
  "a paste's Download answers each of its links as that row's Download would: the playlist keeps every listed entry past the load limit and starts, each video starts with no question left, and the add offers Download no more",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // A load limit of 3, with 5 entries listed past it: what a limit of 100 does with 150.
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
      const list = yield* h.record(pl);
      expect([list["state"]["_tag"], list["state"]["question"]]).toEqual(["active", undefined]);
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual(
        range(1, 5),
      );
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
  "a paste's record counts its links, those not added (never a row removed since), those still looking up (never a failed one) and those ticked, what its Download starts, what each list gives of how many and the biggest of them, and the Download's report says what it started and how many links it left out",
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
        downloads: { count: 6, known: true },
        biggest: { task: pl, count: 3 },
        // The fixture's lists are a generic site's, whose entries are items.
        word: "downloads",
        lists: undefined,
      });
      expect(figures["lists"]).toEqual(
        expect.arrayContaining([
          { task: pl, takes: { count: 3, known: true }, of: 3 },
          { task: pm, takes: { count: 2, known: true }, of: 2 },
        ]),
      );
      const write = (id: string, patch: TaskPatch) =>
        h.tasks().writeItem({ _tag: "task", id }, patch, undefined, h.session, false);
      yield* write(vb, { ticked: false });
      yield* write(vf, { remove: true });
      expect(yield* paste()).toMatchObject({
        links: 5,
        notAdded: 1,
        ticked: 2,
        downloads: { count: 5, known: true },
      });
      const report = yield* sendAdd(h, yield* addActionOf(h, key, "accept"));
      expect(report.notices?.find((n) => n["code"] === "paste_downloading")?.["params"]).toEqual({
        count: 5,
        known: true,
        leftOut: 1,
      });
    }),
);

it.effect(
  "a pasted playlist's entry that another ticked link of the paste downloads alone isn't preselected, marked with that link, takes no place in the Download's size, and is left to that link by the Download; unticking that link preselects it again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL"), "http://fixture.test/item/v2"]);
      const [pl, video] = ids as [string, string];
      yield* (yield* h.probeOf(video)).end(itemProbed("v2"));
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const marks = () =>
        Effect.gen(function* () {
          const q = yield* openQuestion(h, pl);
          return (yield* listedOf(h, q)).map((e) => [e["preselected"], e["pastedAs"]]);
        });
      expect(yield* marks()).toEqual([
        [true, undefined],
        [undefined, { input: 1 }],
        [true, undefined],
      ]);
      // The playlist's two and the video.
      expect((yield* addActionOf(h, key, "accept"))?.["size"]).toEqual({ count: 3, known: true });
      const tick = (ticked: boolean) =>
        h.tasks().writeItem({ _tag: "task", id: video }, { ticked }, undefined, h.session, false);
      yield* tick(false);
      expect(yield* marks()).toEqual([
        [true, undefined],
        [true, undefined],
        [true, undefined],
      ]);
      yield* tick(true);
      expect((yield* sendAdd(h, yield* addActionOf(h, key, "accept"))).outcome).toBe("changed");
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual([
        "v1",
        "v3",
      ]);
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
  "an entry of a pasted list past its page that another link of the paste downloads is turned away as that link's by the walk, while an answer that names such an entry keeps it",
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
    }),
);

it.effect(
  "a pasted list's question is heard again when another link of the paste turns out to lead to one of its entries, and an add that isn't a paste leaves its entries preselected",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { ids } = yield* pasted(h, [linkOf("PL"), "http://fixture.test/item/v2"]);
      const [pl, video] = ids as [string, string];
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* openQuestion(h, pl);
      const from = h.hub.current();
      yield* (yield* h.probeOf(video)).end(itemProbed("v2"));
      yield* openQuestion(h, video);
      const heard = yield* Stream.runCollect(
        Stream.take((yield* h.hub.since(from))!, h.hub.current() - from),
      ).pipe(Effect.scoped);
      expect(
        [...heard].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
      ).toContain(`task:${pl}`);
      // The same links in an add of the CLI's, which no paste holds.
      const plain = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PM") },
            { _tag: "link", url: "http://fixture.test/item/v2" },
          ],
          choices: { "*": "ask" },
        } as never,
        h.session,
      );
      if (plain._tag !== "created") throw new Error(JSON.stringify(plain));
      const [pm, v2] = plain.tasks.map((t) => t.id) as [string, string];
      yield* (yield* h.probeOf(v2)).end(itemProbed("v2"));
      const m = yield* h.probeOf(pm);
      yield* walk(m, "PM", header("PM"), [titled(1, 3)]);
      yield* m.end(listed("PM", header("PM")));
      const shown = yield* listedOf(h, yield* openQuestion(h, pm));
      expect(shown.map((e) => [e["preselected"], e["pastedAs"]])).toEqual([
        [true, undefined],
        [true, undefined],
        [true, undefined],
      ]);
    }),
);

it.effect(
  "a paste's add is heard changing as its playlist lists, its Download then sized by that playlist's question",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL")]);
      const c = yield* h.probeOf(ids[0]!);
      const from = h.hub.current();
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* openQuestion(h, ids[0]!);
      const heard = yield* Stream.runCollect(
        Stream.take((yield* h.hub.since(from))!, h.hub.current() - from),
      ).pipe(Effect.scoped);
      expect(
        [...heard].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
      ).toContain(`add:${key}`);
      expect((yield* addActionOf(h, key, "accept"))?.["size"]).toEqual({ count: 3, known: true });
    }),
);

it.effect(
  "a paste's Download beside a change of its add's choices is refused whole, answering nothing under choices it didn't show",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [VA]);
      yield* (yield* h.probeOf(ids[0]!)).end(itemProbed("a"));
      yield* openQuestion(h, ids[0]!);
      const out = yield* h
        .tasks()
        .writeAdd(key, { accept: {}, choices: { kind: "audio" } }, undefined, h.session, false);
      expect([out.outcome, out.skipped]).toEqual([
        "refused",
        [{ code: "conflict", ids: [], path: ["patch", "accept"] }],
      ]);
      expect((yield* h.tasks().addRecord(key))!.spec.choices).not.toHaveProperty("kind");
      expect((yield* h.record(ids[0]!))["state"]["wait"]["_tag"]).toBe("looked_up");
    }),
);

it.effect(
  "a paste's Download before its playlist has listed asks a yes to an unknown size; given it, the playlist answers once its first page lists, as its row's Download would",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { key, ids } = yield* pasted(h, [linkOf("PL"), VA]);
      const [pl] = ids as [string, string];
      const c = yield* h.probeOf(pl);
      // Its probe found a list of 2,000, whose first page still lists; the
      // yes the Download got stands for the one its own Accept needs.
      const head = header("PL", { total: 2000 });
      yield* c.walk!.list({ site: SITE, id: "PL" }, head);
      const accept = yield* addActionOf(h, key, "accept");
      expect(accept?.["size"]).toEqual({ known: false, ask: true });
      const refused = yield* sendAdd(h, accept);
      expect([refused.outcome, refused.skipped]).toEqual([
        "refused",
        [
          {
            code: "size_unconfirmed",
            ids: [],
            path: ["patch", "accept"],
            params: { known: false },
          },
        ],
      ]);
      // The yes to the unknown size it showed stands at any count.
      expect((yield* sendAdd(h, accept, accept!["size"])).outcome).toBe("changed");
      // The page and a row past it: its question opens, answered at once,
      // before the probe ends.
      expect(yield* c.walk!.entries(titled(1, 3), "c1", [], 0)).toBe("enough");
      const entries = Effect.map(h.entryTasks(key, pl), (ts) =>
        linksOf(ts).filter((l) => l.startsWith("v")),
      );
      expect(yield* entries).toEqual(range(1, 3));
      // Its end lists on past the page, asking nothing again.
      yield* c.end(listed("PL", head));
      expect((yield* h.probeOf(pl)).walk?.cursor).toBe("c1");
      const r = yield* h.record(pl);
      expect([r["state"]["question"], r["needsPerson"]]).toEqual([undefined, false]);
      expect(yield* entries).toEqual(range(1, 3));
    }),
);

it.effect(
  "videos a paste's Download covered before their probes, across a restart, start without a question once probed, a video in a playlist as its video",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [VA, "http://fixture.test/item/b?list=L"]);
      const [va, vb] = ids as [string, string];
      // The second asks this video or the playlist before its probe.
      yield* openQuestion(h, vb);
      // Both links name their videos: the size is known, below the line.
      const accept = yield* addActionOf(h, key, "accept");
      expect(accept?.["size"]).toEqual({ count: 2, known: true });
      expect((yield* sendAdd(h, accept)).outcome).toBe("changed");
      yield* h.restart;
      for (const [id, v] of [
        [va, "a"],
        [vb, "b"],
      ] as const) {
        const c = yield* h.probeOf(id);
        // The video in a playlist is probed as its video, not walked.
        if (id === vb) expect(c.walk).toBeUndefined();
        yield* c.end(itemProbed(v));
        const r = yield* h.until(id, (x) => x["state"]["_tag"] === "active");
        expect(r["state"]["question"]).toBeUndefined();
      }
    }),
);

it.effect(
  "a paste's Download over two playlists of 600 asks a yes to 1,200 downloads: a yes to fewer, such as 1,100, asks again with 1,200, and the yes to 1,200 starts both",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { key, ids } = yield* pasted(h, [linkOf("PL"), linkOf("PM")]);
      for (const [id, list] of [
        [ids[0]!, "PL"],
        [ids[1]!, "PM"],
      ] as const) {
        const c = yield* h.probeOf(id);
        const head = header(list, { total: 600 });
        yield* walk(c, list, head, [titled(1, 3)]);
        yield* c.end(listed(list, head));
        yield* openQuestion(h, id);
      }
      const accept = yield* addActionOf(h, key, "accept");
      expect(accept?.["size"]).toMatchObject({ count: 1200, ask: true });
      for (const fewer of [undefined, { count: 1100, known: false, ask: true }])
        expect((yield* sendAdd(h, accept, fewer)).skipped).toEqual([
          {
            code: "size_unconfirmed",
            ids: [],
            path: ["patch", "accept"],
            params: { count: 1200, known: false },
          },
        ]);
      expect((yield* sendAdd(h, accept, accept!["size"])).outcome).toBe("changed");
      for (const id of ids) expect((yield* h.record(id))["state"]["_tag"]).toBe("active");
    }),
);

it.effect(
  "a link a paste's Download counted as one video that lists past 1,000 starts nothing, with no yes or with the yes to the size it showed: its own question asks the person's yes to the new size in Needs you, which the add's Download no longer covers; a yes to any size (`true`, as `--yes` sends) starts it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const entries = (key: string, id: string) =>
        Effect.map(h.entryTasks(key, id), (ts) => linksOf(ts).filter((l) => l.startsWith("v")));
      for (const [list, video, yes] of [
        ["PL", VA, undefined],
        ["PM", VB, "seen"],
        ["PN", "http://fixture.test/item/c", true],
      ] as const) {
        const { key, ids } = yield* pasted(h, [linkOf(list), video]);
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
  "a paste's Download's yes reaches each link only as far as it counted it: a link counted as one video beside a playlist of 1,100 that lists 1,050 asks again in Needs you, though the yes was to 1,101",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { key, ids } = yield* pasted(h, [linkOf("PL"), linkOf("PM")]);
      const [pl, pm] = ids as [string, string];
      const c = yield* h.probeOf(pl);
      const head = header("PL", { total: 1100 });
      yield* walk(c, "PL", head, [titled(1, 3)]);
      yield* c.end(listed("PL", head));
      yield* openQuestion(h, pl);
      // The second, not probed yet, names an item, as a site's page may.
      const accept = yield* addActionOf(h, key, "accept");
      expect(accept?.["size"]).toEqual({ count: 1101, known: false, ask: true });
      expect((yield* sendAdd(h, accept, accept!["size"])).outcome).toBe("changed");
      expect((yield* h.record(pl))["state"]["question"]).toBeUndefined();
      const d = yield* h.probeOf(pm);
      const more = header("PM", { total: 1050 });
      yield* walk(d, "PM", more, [titled(1, 3)]);
      yield* d.end(listed("PM", more));
      const q = yield* openQuestion(h, pm);
      expect(sizeOf(q, "accept")).toEqual({ count: 1050, known: false, ask: true });
      const r = yield* h.record(pm);
      expect([r["state"]["wait"]["_tag"], r["needsPerson"]]).toEqual(["question", true]);
      // The add's tasks are the first playlist's and its entries' alone.
      expect(linksOf(yield* h.entryTasks(key, pm))).toEqual(["PL", ...range(1, 3)]);
    }),
);

it.effect(
  "a playlist answered by hand keeps its answer through the paste's Download, which covers only the rest, a video answered only as this video included",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const both = "http://fixture.test/item/b?list=L";
      const { key, ids } = yield* pasted(h, [linkOf("PL"), VA, both]);
      const [pl, va, vb] = ids as [string, string, string];
      yield* send(h, answering(yield* openQuestion(h, vb), {}, { itemOrList: "item" }));
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* send(h, answering(yield* openQuestion(h, pl), { keep: [{ from: 2, to: 2 }] }));
      yield* (yield* h.probeOf(va)).end(itemProbed("a"));
      yield* openQuestion(h, va);
      const accept = yield* addActionOf(h, key, "accept");
      expect(accept?.["size"]).toEqual({ count: 2, known: true });
      const out = yield* sendAdd(h, accept);
      expect(out.changed).toEqual([va, vb]);
      expect(linksOf(yield* h.entryTasks(key, pl)).filter((l) => l.startsWith("v"))).toEqual([
        "v2",
      ]);
    }),
);

it.effect(
  "a paste's Add without starting answers its links and pauses its add, and one Resume starts them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { key, ids } = yield* pasted(h, [linkOf("PL"), VA]);
      const [pl, va] = ids as [string, string];
      const c = yield* h.probeOf(pl);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      yield* openQuestion(h, pl);
      yield* (yield* h.probeOf(va)).end(itemProbed("a"));
      yield* openQuestion(h, va);
      expect((yield* sendAdd(h, yield* addActionOf(h, key, "answer_paused"))).outcome).toBe(
        "changed",
      );
      expect((yield* h.tasks().addRecord(key))!.want).toBe("paused");
      const added = yield* h.entryTasks(key, pl);
      for (const id of [va, ...added.map((t) => t.id)]) {
        const r = yield* h.record(id);
        expect([r["state"]["question"], r["state"]["wait"]?.["by"]]).toEqual([undefined, "add"]);
      }
      yield* h.tasks().writeAdd(key, { want: "go" }, undefined, h.session, false);
      yield* h.until(va, (x) => x["state"]["_tag"] === "active");
      const entry = added.find((t) => t.id !== va)!;
      yield* h.until(entry.id, (x) => x["state"]["wait"]?.["by"] !== "add");
    }),
);

it.effect(
  "switching the profile a question's answer reads, the add's or the list task's own, makes the composed answer stale",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      const one = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(one.id);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, one.id);
      yield* h.tasks().writeAdd(one.key, { profile: "small" }, undefined, h.session, false);
      expect((yield* send(h, answering(q, {}))).skipped.map((x) => x.code)).toEqual([
        "changed_since",
      ]);

      // Two inputs, so the list's task has a layer, and a profile, of its own.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PM") },
            { _tag: "link", url: linkOf("PN") },
          ],
          choices: { entries: "ask" },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const pm = r.tasks[0]!.id;
      const m = yield* h.probeOf(pm);
      yield* walk(m, "PM", header("PM"), [titled(1, 2)]);
      yield* m.end(listed("PM", header("PM")));
      const qm = yield* openQuestion(h, pm);
      yield* h.write(pm, { profile: "small" });
      expect((yield* send(h, answering(qm, {}))).skipped.map((x) => x.code)).toEqual([
        "changed_since",
      ]);
    }),
);

it.effect(
  "List more lists past the page into the same question, deciding nothing and leaving its answer current, and a second List more while it lists asks a page past the first's; the answer then decides every listed entry, a list of entries stopping the list at what it kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL", { total: 250 });
      expect(yield* walk(c, "PL", pl, [titled(1, 150)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const first = yield* openQuestion(h, id);
      // Seeing more is a look beside the answer, never a slot of it.
      expect(first["answer"]["slots"].map((s: Rec) => s["need"])).not.toContain("more");
      expect(codesOf(first)).toEqual(expect.arrayContaining(["list_more", "list_all"]));
      expect(codesOf(first)).not.toContain("stop_listing");
      // List more holds a page more than is listed, in a slot of its own.
      const more = acting(first, "list_more");
      expect(more.patch).toEqual({ list: { to: 250 } });
      const slots = (first["actions"] as ReadonlyArray<Rec>).find(
        (x) => x["code"] === "list_more",
      )!["slots"];
      expect(slots).toEqual([{ at: ["batch", 0, "patch", "list", "to"], need: "to" }]);
      // A range past what is listed is refused until it is listed.
      expect(
        (yield* send(
          h,
          answering(first, {
            keep: [
              { from: 1, to: 2 },
              { from: 200, to: 200 },
            ],
          }),
        )).skipped.map((x) => x.code),
      ).toEqual(["pick_refused"]);
      yield* send(h, { ...more, patch: { list: { to: 200 } } });
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      // The rows the first listing gave past the page show at once, and the
      // walk lists on from its cursor while the question stays answerable.
      const listing = yield* openQuestion(h, id);
      // A second List more asks for a page past the first one's.
      expect(acting(listing, "list_more").patch).toEqual({ list: { to: 300 } });
      expect([(yield* listedOf(h, listing)).length, entriesPrompt(listing)["listing"]]).toEqual([
        150,
        true,
      ]);
      expect(codesOf(listing)).toContain("stop_listing");
      const next = yield* h.probeOf(id);
      expect(next.walk?.cursor).toBe("c1");
      // Listed to the position asked for and a row past it.
      expect(yield* walk(next, "PL", pl, [titled(151, 250)])).toEqual(["enough"]);
      yield* next.end(listed("PL", pl));
      const second = yield* openQuestion(h, id);
      const p = entriesPrompt(second);
      expect([
        p["listed"]["count"],
        (yield* listedOf(h, second)).length,
        p["more"],
        p["listing"],
      ]).toEqual([200, 200, true, undefined]);
      // Listing changed no revision: the answer read before it still lands.
      const landed = yield* send(
        h,
        answering(first, {
          keep: [
            { from: 1, to: 2 },
            { from: 200, to: 200 },
          ],
        }),
      );
      expect([landed.changed, landed.skipped]).toEqual([[id], []]);
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v200"]);
      // Stopped with more left: "kept the first 3 of 250", and Download the rest.
      expect(notice(r, "kept_first")?.["params"]).toEqual({
        count: 3,
        of: 250,
        entryWord: "items",
      });
      // A Retry walks again without asking about the list again.
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      expect(yield* walk(again, "PL", pl, [titled(1, 250)])).toEqual(["enough"]);
      yield* again.end(listed("PL", pl));
      // A question would hold its walk: done is the proof none was asked.
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(key, id)).length).toBe(3);
    }),
);

it.effect(
  "each list intent the question takes raises its count of listing requests, a List more that a Stop listing undid before any row of it listed included, though it asks for the same page again; a restart's question counts from 0",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(yield* walk(c, "PL", pl, [titled(1, 3)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const first = yield* openQuestion(h, id);
      expect(entriesPrompt(first)["looked"]).toBe(0);
      const more = acting(first, "list_more");
      yield* send(h, more);
      const taken = yield* openQuestion(h, id);
      expect(entriesPrompt(taken)["looked"]).toBe(1);
      const next = yield* h.probeOf(id);
      yield* send(h, acting(taken, "stop_listing"));
      expect(yield* walk(next, "PL", pl, [[]])).toEqual(["enough"]);
      yield* next.end(listed("PL", pl));
      const stopped = yield* openQuestion(h, id);
      const again = acting(stopped, "list_more");
      expect([again.patch, entriesPrompt(stopped)["looked"]]).toEqual([more.patch, 2]);
      yield* send(h, again);
      const resent = yield* openQuestion(h, id);
      expect(entriesPrompt(resent)["looked"]).toBe(3);
      yield* send(h, acting(resent, "list_all"));
      expect(entriesPrompt(yield* openQuestion(h, id))["looked"]).toBe(4);
      yield* h.probeOf(id);
      // A restart's new epoch lists its page afresh, with none of the old epoch's requests.
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      const restarted = yield* h.probeOf(id, undefined, 2);
      expect(yield* walk(restarted, "PL", pl, [titled(1, 3)])).toEqual(["enough"]);
      yield* restarted.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      expect([q["step"], entriesPrompt(q)["looked"]]).toEqual([`${id}.2.screen`, 0]);
    }),
);

// `reached`: the last position listed when Stop listing ends the List
// more's listing, 3 when none of it listed (the first page listed 3).
// oxlint-disable-next-line vitest/expect-expect -- oxlint can't see expects inside a curried it.effect.each
it.effect.each([
  ["after a row of it listed", 4],
  ["before any row of it listed", 3],
] as const)(
  "after Stop listing cuts a List more short %s, an answer's walk lists on from where it stopped only to a row past what is listed, then ends with Kept the first",
  ([, reached]) =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(yield* walk(c, "PL", pl, [titled(1, 3)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      yield* send(h, acting(yield* openQuestion(h, id), "list_more"));
      const next = yield* h.probeOf(id);
      if (reached > 3) expect(yield* walk(next, "PL", pl, [titled(4, reached)])).toEqual(["more"]);
      yield* send(h, acting(yield* openQuestion(h, id), "stop_listing"));
      expect(yield* walk(next, "PL", pl, [[]])).toEqual(["enough"]);
      yield* next.end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, id), { keep: [{ from: 1, to: 1 }] }));
      // No row past what is listed is known yet: whether more is left takes one.
      const past = yield* h.probeOf(id);
      expect(past.walk?.cursor).toBeDefined();
      expect(
        yield* walk(past, "PL", pl, [
          titled(reached + 1, reached + 1),
          titled(reached + 2, reached + 2),
        ]),
      ).toEqual(["enough"]);
      yield* past.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
      expect(notice(r, "kept_first")?.["params"]).toEqual({ count: 1, entryWord: "items" });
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
      // A List more stopped short of what it asked for: the next asks a
      // page past what is listed, not past what the stopped one asked.
      yield* send(h, acting(yield* openQuestion(h, id), "list_more"));
      const short = yield* h.probeOf(id);
      expect(yield* walk(short, "PL", pl, [items(12, 12)])).toEqual(["more"]);
      yield* send(h, acting(yield* openQuestion(h, id), "stop_listing"));
      expect(yield* walk(short, "PL", pl, [[]])).toEqual(["enough"]);
      yield* short.end(listed("PL", pl));
      expect(acting(yield* openQuestion(h, id), "list_more").patch).toEqual({ list: { to: 14 } });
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

it.effect(
  "dates the question's entry probes fill in count toward its date bound, which ends its listing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(8);
      const { id } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL", { newestFirst: true });
      const c = yield* h.probeOf(id);
      // Undated rows: the date filter needs each one's probe.
      expect(yield* walk(c, "PL", pl, [titled(1, 9)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const shown = yield* listedOf(h, q);
      expect([shown.length, entriesPrompt(q)["more"]]).toEqual([8, true]);
      for (const e of shown.slice(3)) {
        const n = String(e["position"]);
        yield* (yield* h.probeOf(id, e["id"])).end(itemProbed(`v${n}`, { date: "2025-01-01" }));
      }
      const bounded = yield* h.until(id, (x) => !entriesPrompt(x["state"]["question"])["more"]);
      expect(codesOf(bounded["state"]["question"])).not.toContain("list_more");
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
  "while a which-entries question is open its filters read live and decide nothing: a profile switch or an edit changes what the page would leave out, and the answer decides under the filters then in force, which hold for the rest of the walk",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("no-v2", { "filter.title": { excludes: ["v2"] } });
      yield* h.loadLimit(3);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(yield* walk(c, "PL", pl, [titled(1, 4)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const q0 = yield* openQuestion(h, id);
      expect(marks(yield* listedOf(h, q0))).toEqual([
        ["v1", null, true],
        ["v2", null, true],
        ["v3", null, true],
      ]);
      yield* h.tasks().writeAdd(key, { profile: "no-v2" }, undefined, h.session, false);
      expect(marks(yield* listedOf(h, yield* openQuestion(h, id)))).toEqual([
        ["v1", null, true],
        ["v2", "filter.title", false],
        ["v3", null, true],
      ]);
      // The add's own filter, above the profile's: it changes now, and
      // offers no Add the list again, since the walk decided nothing.
      const edit = yield* h
        .tasks()
        .writeAdd(
          key,
          { choices: { "filter.title": { excludes: ["v3"] } } },
          undefined,
          h.session,
          false,
        );
      expect([edit.skipped, (edit.notices ?? []).map((n) => n["code"])]).toEqual([[], []]);
      // So does the task's own.
      const own = yield* h.write(id, { choices: { "filter.title": { excludes: ["v3"] } } });
      expect([own.skipped, (own.notices ?? []).map((n) => n["code"])]).toEqual([[], []]);
      const q = yield* openQuestion(h, id);
      expect(marks(yield* listedOf(h, q))).toEqual([
        ["v1", null, true],
        ["v2", null, true],
        ["v3", "filter.title", false],
      ]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      yield* send(h, answering(q, { sizeOk: true }));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v4"]);
      const v3 = (yield* h.library.entriesOf({ site: SITE, id: "PL" })).find(
        (e) => e.leadsTo.id === "v3",
      )!;
      expect((yield* h.tasks().entryOf(key, v3.id))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "filter", params: { filter: "filter.title" } },
      });
      // From the answer on, the walk reads them fixed, as any walk does.
      const next = yield* h.probeOf(id);
      const later = yield* h.write(id, { choices: { "filter.title": { excludes: ["v5"] } } });
      expect(later.skipped).toContainEqual(
        expect.objectContaining({ code: "started", path: ["patch", "choices", "filter.title"] }),
      );
      yield* walk(next, "PL", pl, [titled(5, 5)]);
      yield* next.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v4", "v5"]);
    }),
);

it.effect(
  "a row the filters would leave out takes no share of a user-set how many: the page shows it beside that many rows they keep",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", howMany: 2, "filter.title": { excludes: ["v1"] } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(yield* walk(c, "PL", pl, [titled(1, 4)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      expect(marks(yield* listedOf(h, q))).toEqual([
        ["v1", "filter.title", false],
        ["v2", null, true],
        ["v3", null, true],
      ]);
      yield* send(h, answering(q, {}));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2", "v3"]);
    }),
);

it.effect(
  "a filter the site applies, changed while a which-entries question is open, lists the list again from its top: the question pending until its first page, the old listing and its rows' entry probes stopped, its rows replaced in the same epoch, and how far it was asked to list dropped while its count of the listing requests it took stays",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("short", { "filter.duration": { max: 120_000 } });
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(c.walk!.filters).toEqual([]);
      // v2's listing gives no title or length, which its entry probe fills in.
      const rows = [...titled(1, 1), ...items(2, 2), ...titled(3, 3)];
      expect(yield* walk(c, "PL", pl, [rows])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const q0 = yield* openQuestion(h, id);
      const v2 = (yield* listedOf(h, q0)).find((e) => e["leadsTo"]["id"] === "v2")!;
      const fill = yield* h.probeOf(id, v2["id"]);
      yield* send(h, acting(q0, "list_more"));
      const more = yield* h.probeOf(id);
      expect(more.walk!.cursor).toBe("c1");
      yield* h.tasks().writeAdd(key, { profile: "short" }, undefined, h.session, false);
      expect(h.stopped).toContain(stepId(more.step));
      expect(h.stopped).toContain(stepId(fill.step));
      const again = yield* h.probeOf(id);
      expect([again.walk!.filters, again.walk!.cursor]).toEqual([
        [{ field: "length", op: "at_most", value: 120_000 }],
        undefined,
      ]);
      expect((yield* h.record(id))["state"]["question"]["pending"]).toBe(true);
      expect(yield* walk(again, "PL", pl, [titled(5, 7)])).toEqual(["enough"]);
      yield* again.end(listed("PL", pl));
      // Its first page only: how far List more asked went with the old listing,
      // though the List more stays counted as taken.
      const q = yield* openQuestion(h, id);
      expect([q["step"], entriesPrompt(q)["looked"]]).toEqual([`${id}.1.screen`, 1]);
      expect(marks(yield* listedOf(h, q))).toEqual([
        ["v5", null, true],
        ["v6", null, true],
      ]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
    }),
);

it.effect(
  "a paused which-entries page still follows its choices: a profile switch marks at once what its filters would leave out, and one that changes a filter the site applies lists it again, pending until Resume lists its first page",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("no-v2", { "filter.title": { excludes: ["v2"] } });
      yield* h.profile("short", { "filter.duration": { max: 120_000 } });
      yield* h.loadLimit(3);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 4)]);
      yield* c.end(listed("PL", pl));
      yield* openQuestion(h, id);
      yield* h.write(id, { want: "paused" });
      yield* h.tasks().writeAdd(key, { profile: "no-v2" }, undefined, h.session, false);
      expect(marks(yield* listedOf(h, yield* openQuestion(h, id)))).toEqual([
        ["v1", null, true],
        ["v2", "filter.title", false],
        ["v3", null, true],
      ]);
      yield* h.tasks().writeAdd(key, { profile: "short" }, undefined, h.session, false);
      expect((yield* h.record(id))["state"]["question"]["pending"]).toBe(true);
      yield* h.write(id, { want: "go" });
      const again = yield* h.probeOf(id);
      expect([again.walk!.filters, again.walk!.cursor]).toEqual([
        [{ field: "length", op: "at_most", value: 120_000 }],
        undefined,
      ]);
    }),
);

it.effect(
  "a which-entries page reads its filters live until its own walk's answer: another list of the add answered first, as before a Retry of a page that failed, fixes nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("no-m2", { "filter.title": { excludes: ["m2"] } });
      yield* h.loadLimit(3);
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          choices: { entries: "ask" },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl, pm] = r.tasks.map((t) => t.id);
      const failure: Failed = {
        code: "engine_error",
        params: { engine: "fake", output: "it failed" },
      };
      yield* (yield* h.probeOf(pm!)).end({ _tag: "failed", failure });
      yield* h.until(pm!, (x) => x["state"]["_tag"] === "failed");
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [titled(1, 4)]);
      yield* c.end(listed("PL", header("PL")));
      yield* send(h, answering(yield* openQuestion(h, pl!), {}));
      yield* h.write(pm!, { retry: true });
      const m = yield* h.probeOf(pm!);
      const rows = items(1, 4, (n) => `m${n}`).map((x) => ({
        ...x,
        title: x.leadsTo.id,
        duration: 60_000,
      }));
      yield* walk(m, "PM", header("PM"), [rows]);
      yield* m.end(listed("PM", header("PM")));
      yield* openQuestion(h, pm!);
      yield* h.tasks().writeAdd(r.key, { profile: "no-m2" }, undefined, h.session, false);
      expect(marks(yield* listedOf(h, yield* openQuestion(h, pm!)))).toEqual([
        ["m1", null, true],
        ["m2", "filter.title", false],
        ["m3", null, true],
      ]);
    }),
);

it.effect(
  "once no question would ask which entries, as after an edit that stops asking, the walk reads its filters fixed: a later filter edit waits for a Retry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", howMany: 10 },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [titled(1, 4)]);
      yield* c.end(listed("PL", pl));
      yield* openQuestion(h, id);
      yield* h.tasks().writeAdd(key, { choices: { entries: null } }, undefined, h.session, false);
      yield* h.until(id, (x) => x["state"]["question"] === undefined);
      const later = yield* h.write(id, { choices: { "filter.title": { excludes: ["v5"] } } });
      expect(later.skipped).toContainEqual(
        expect.objectContaining({ code: "started", path: ["patch", "choices", "filter.title"] }),
      );
    }),
);

it.effect(
  "while a which-entries question is open, entry probes a filter needs run only within its fill-in bound, and a probed entry its filters would leave out shows why: List all lists past the bound unprobed, and the answer probes the entries it keeps",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "filter.date": { after: "2026-06-01" } },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      // No row's listing gives its date, which the date filter judges.
      expect(yield* walk(c, "PL", pl, [titled(1, 3)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const q0 = yield* openQuestion(h, id);
      const first = yield* listedOf(h, q0);
      const p1 = yield* h.probeOf(id, first[0]!["id"]);
      const p2 = yield* h.probeOf(id, first[1]!["id"]);
      yield* p1.end(itemProbed("v1", { date: "2026-07-01" }));
      yield* p2.end(itemProbed("v2", { date: "2025-01-01" }));
      yield* send(h, acting(yield* openQuestion(h, id), "list_all"));
      const all = yield* h.probeOf(id);
      yield* walk(all, "PL", pl, [titled(4, 5)]);
      yield* all.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const page = yield* listedOf(h, q);
      expect(marks(page)).toEqual([
        ["v1", null, true],
        ["v2", "filter.date", false],
        ["v3", null, true],
        ["v4", null, true],
        ["v5", null, true],
      ]);
      const past = new Set(page.slice(2).map((e) => e["id"]));
      expect((yield* h.started).filter((s) => past.has(s.step.on))).toEqual([]);
      yield* send(h, answering(q, {}));
      for (const e of page.slice(2)) yield* h.probeOf(id, e["id"]);
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
    }),
);

it.effect(
  "a channel whose tab filter keeps its Videos tab alone asks over its videos, the queue's pause holding none of it: its tabs pass straight through, and the videos page reads its filters live until its answer",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.tasks().writeGroupWant({ _tag: "queue" }, "paused", undefined, h.session, false);
      const { id, key } = yield* h.add(linkOf("CH"), { choices: { entries: "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }),
          listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const videos = (yield* h.library.entriesOf({ site: SITE, id: "CH" })).find(
        (e) => e.leadsTo.id === "CH-videos",
      )!;
      const vp = yield* h.probeOf(id, videos.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 2)]);
      yield* vp.end(listed("CH-videos", vh));
      const q = yield* openQuestion(h, id);
      expect(q["step"]).toBe(`${id}.1.screen.${videos.id}`);
      expect(marks(yield* listedOf(h, q))).toEqual([
        ["v1", null, true],
        ["v2", null, true],
      ]);
      const edit = yield* h.write(id, { choices: { "filter.title": { excludes: ["v2"] } } });
      expect(edit.skipped).toEqual([]);
      const live = yield* openQuestion(h, id);
      expect(marks(yield* listedOf(h, live))).toEqual([
        ["v1", null, true],
        ["v2", "filter.title", false],
      ]);
      yield* send(h, answering(live, {}));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1"]);
    }),
);

it.effect(
  "Interactive on a channel whose tab filter keeps its Videos tab alone asks over its videos",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("CH"), { choices: { "*": "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 1)]);
      yield* vp.end(listed("CH-videos", vh));
      expect((yield* openQuestion(h, id))["step"]).toBe(`${id}.1.screen.${videos!.id}`);
    }),
);

// A channel's tabs are listed by a site that counts no tab: once its Videos
// tab is listed to its end, its row and its prompt say how many that is.
it.effect(
  "a channel whose Videos tab, uncounted by its site, is listed to its end counts it in its row",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1");
      const { id } = yield* h.add(linkOf("CH"), { choices: { "*": "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 3)]);
      yield* vp.end(listed("CH-videos", vh));
      const q = yield* openQuestion(h, id);
      expect(entriesPrompt(q)["total"]).toBe(3);
      expect(entriesPrompt(q)["list"]["tab"]).toBe("videos");
      expect((yield* h.record(id))["summary"]["list"]).toEqual({
        total: 3,
        kind: "channel",
        entryWord: "items",
        // The video the library has, through the tab the channel holds.
        had: 1,
      });
    }),
);

it.effect(
  "counting a list's own entries leaves out those of the lists it holds, and counts nothing for a list of lists, whose entries are not items",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* deliveredBefore(h, "v1");
      const { id } = yield* h.add(linkOf("CH"), { choices: { "*": "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 3)]);
      const channel = { site: SITE, id: "CH" };
      expect(yield* h.library.hadIn(channel, "video", undefined)).toBe(1);
      expect(yield* h.library.hadIn(channel, "video", undefined, true)).toBe(0);
      expect(
        yield* h.library.hadIn({ site: SITE, id: "CH-videos" }, "video", undefined, true),
      ).toBe(1);
    }),
);

it.effect(
  "a channel's Videos tab not listed to its end, its site counting none, counts nothing in its row",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("CH"), { choices: { "*": "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      // One row past the load limit: the walk stops there, the list's end unreached.
      yield* walk(vp, "CH-videos", vh, [titled(1, 101)]);
      yield* vp.end(listed("CH-videos", vh));
      const q = yield* openQuestion(h, id);
      expect(entriesPrompt(q)["more"]).toBe(true);
      expect(entriesPrompt(q)["total"]).toBeUndefined();
      expect((yield* h.record(id))["summary"]["list"]).toEqual({
        kind: "channel",
        entryWord: "items",
      });
    }),
);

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
  "a channel whose one row besides those at a refused site is its Videos tab passes straight through to it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.refusing.add("refused.test");
      const { id } = yield* h.add(linkOf("CH"), { choices: { entries: "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }),
          {
            leadsTo: { site: "refused.test", id: "/r2" },
            isList: false,
            position: 2,
            link: "https://refused.test/r2",
          },
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" }, { isList: true });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 1)]);
      yield* vp.end(listed("CH-videos", vh));
      expect((yield* openQuestion(h, id))["step"]).toBe(`${id}.1.screen.${videos!.id}`);
    }),
);

it.effect(
  "a channel's tabs are fixed once its listing starts: an edit to the tab filter while its question asks which entries changes nothing, its other tabs staying turned away",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"), { choices: { entries: "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }),
          listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      const tabs = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const videos = tabs.find((e) => e.leadsTo.id === "CH-videos")!;
      const vp = yield* h.probeOf(id, videos.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 1)]);
      yield* vp.end(listed("CH-videos", vh));
      yield* openQuestion(h, id);
      const edit = yield* h.write(id, { choices: { "filter.tab": ["shorts"] } });
      expect(edit.skipped).toContainEqual(
        expect.objectContaining({ code: "started", path: ["patch", "choices", "filter.tab"] }),
      );
      const q = yield* openQuestion(h, id);
      expect(q["step"]).toBe(`${id}.1.screen.${videos.id}`);
      expect(marks(yield* listedOf(h, q))).toEqual([["v1", null, true]]);
      const shorts = tabs.find((e) => e.leadsTo.id === "CH-shorts")!;
      expect((yield* h.tasks().entryOf(key, shorts.id))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "filter", params: { filter: "filter.tab" } },
      });
    }),
);

it.effect(
  "how many asks a number with the page for context; the answer sets the list's how many, kept through a Retry after a cancel",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      expect(yield* walk(c, "PL", pl, [titled(1, 101)])).toEqual(["enough"]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const p = entriesPrompt(q);
      expect([p["howMany"], p["listed"]["count"]]).toEqual([true, 100]);
      // Its slot is `pick.howMany`, holding the load limit, which stands if left.
      expect(q["answer"]["call"]["batch"][0]["patch"]["pick"]).toEqual({ howMany: 100 });
      yield* send(h, answering(q, { howMany: 120 }));
      // The budget reaches past the page: the walk lists on for the rest.
      const next = yield* h.probeOf(id);
      expect(yield* walk(next, "PL", pl, [titled(102, 200)])).toEqual(["enough"]);
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      expect(yield* walk(again, "PL", pl, [titled(1, 200)])).toEqual(["enough"]);
      yield* again.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      // The answer set how many, which the Retry reads: no question again,
      // which would hold the walk from done.
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 120));
      expect(notice(r, "kept_first")?.["params"]).toEqual({ count: 120, entryWord: "items" });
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

it.effect(
  "the number a how-many answer gave stays the list's budget through a Retry after a failure on a later page: no new question, not the load limit",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { howMany: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 101)]);
      yield* c.end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, id), { howMany: 120 }));
      const next = yield* h.probeOf(id);
      yield* next.end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "the page failed" } },
      });
      yield* h.until(id, (x) => x["state"]["_tag"] === "failed");
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      expect(yield* walk(again, "PL", pl, [titled(1, 200)])).toEqual(["enough"]);
      yield* again.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 120));
      expect(notice(r, "kept_first")?.["params"]).toEqual({ count: 120, entryWord: "items" });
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
  "an ask about the list's items is asked once, judged over the library type's sample, and the page waits for it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { "quality.height": "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [items(1, 3)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      // No entries prompt, and nothing fills the page in: no picker shows it.
      expect((q["prompts"] as ReadonlyArray<Rec>).map((p) => p["choice"] ?? p["_tag"])).toEqual([
        "quality.height",
      ]);
      expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      yield* send(h, answering(q, {}, { "quality.height": 480 }));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const tasks = yield* h.entryTasks(key, id);
      expect(linksOf(tasks)).toEqual(range(1, 3));
      // Each entry's task reads the answer, from the add's layer.
      const r = yield* h.record(tasks[0]!.id);
      expect(r["resolved"]["quality.height"]).toMatchObject({ value: 480, layer: "add" });
      expect(r["state"]["question"]).toBeUndefined();
    }),
);

it.effect(
  "an asked filter leaves the rows it would decide shown, and its answer screens the page",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Its preselection, a profile's, would turn the longer two away.
      yield* h.profile("short", { "filter.duration": { max: 60_000 } });
      const { id, key } = yield* h.add(linkOf("PL"), {
        profile: "short",
        choices: { "filter.duration": "ask", entries: "ask" },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      const rows = titled(1, 3).map((r, i) => ({ ...r, duration: (i + 1) * 60_000 }));
      yield* walk(c, "PL", pl, [rows]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      expect((yield* listedOf(h, q)).length).toBe(3);
      expect((q["prompts"] as ReadonlyArray<Rec>)[0]!["choice"]).toBe("filter.duration");
      yield* send(h, answering(q, {}, { "filter.duration": { max: 120_000 } }));
      const again = yield* h.probeOf(id);
      expect([again.walk!.filters, again.walk!.cursor]).toEqual([
        [{ field: "length", op: "at_most", value: 120_000 }],
        undefined,
      ]);
      yield* walk(again, "PL", pl, [rows]);
      yield* again.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(r["state"]["question"]).toBeUndefined();
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2"]);
      const [, , third] = yield* h.library.entriesOf({ site: SITE, id: "PL" });
      expect((yield* h.tasks().entryOf(key, third!.id))!.decision).toMatchObject({
        _tag: "turned_away",
        reason: { code: "filter", params: { filter: "filter.duration" } },
      });
    }),
);

it.effect(
  "an answer that widens an asked filter the site applied lists the list again, so the entries its page never held are kept",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("two", { "filter.position": { max: 2 } });
      const { id, key } = yield* h.add(linkOf("PL"), {
        profile: "two",
        choices: { "filter.position": "ask", entries: "ask" },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(c.walk!.filters).toEqual([{ field: "position", op: "at_most", value: 2 }]);
      yield* c.walk!.list({ site: SITE, id: "PL" }, pl);
      yield* c.walk!.entries(titled(1, 2), "c1", ["position"], 0);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      expect((yield* listedOf(h, q)).length).toBe(2);
      yield* send(h, answering(q, {}, { "filter.position": { max: 4 } }));
      const again = yield* h.probeOf(id);
      expect([again.walk!.filters, again.walk!.cursor]).toEqual([
        [{ field: "position", op: "at_most", value: 4 }],
        undefined,
      ]);
      yield* again.walk!.list({ site: SITE, id: "PL" }, pl);
      yield* again.walk!.entries(titled(1, 4), "c1", ["position"], 0);
      yield* again.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 4));
    }),
);

it.effect(
  "a shown entry the listing leaves without title or length is filled in by a probe in the question lane, which makes no answer stale",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      // v2 lacks its title, v3 its length; v1 shows both.
      const [v1, v2, v3] = titled(1, 3);
      yield* walk(c, "PL", pl, [
        [v1!, { ...v2!, title: undefined }, { ...v3!, duration: undefined }] as never,
      ]);
      // The queue's pause holds no step of an open question.
      yield* h.tasks().writeGroupWant({ _tag: "queue" }, "paused", undefined, h.session, false);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const shown = yield* listedOf(h, q);
      expect(shown.map((e) => e["probing"])).toEqual([false, true, true]);
      const p2 = yield* h.probeOf(id, shown[1]!["id"]);
      const p3 = yield* h.probeOf(id, shown[2]!["id"]);
      expect(p2.link).toBe(linkOf("v2"));
      yield* p2.end(itemProbed("v2", { title: "Second" }));
      const filled = yield* h.until(id, (x) =>
        Effect.map(listedOf(h, x["state"]["question"]), (es) => es[1]!["probing"] === false),
      );
      expect((yield* listedOf(h, filled["state"]["question"]))[1]).toMatchObject({
        probing: false,
        title: "Second",
      });
      // The answer composed before it ended still applies, and stops v3's probe.
      expect(filled["revision"]).toBe(q["answer"]["call"]["batch"][0]["revision"]);
      const w = yield* send(h, answering(q, { keep: [shown[1]!["id"]] }));
      expect(w.changed).toEqual([id]);
      expect(h.stopped).toContain(stepId(p3.step));
      // v2's task takes its probe's offer: it asks the site nothing again.
      const [task] = yield* h.entryTasks(key, id);
      expect((yield* h.record(task!.id))["item"]).toEqual({ site: SITE, id: "v2" });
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
  "an answer that changes a site filter keeps the profile it gave a row the budget leaves waiting, for when Download the rest takes it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { howMany: "ask", "filter.position": "ask" },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      const [, , e3] = yield* listedOf(h, q);
      yield* send(
        h,
        answering(
          q,
          { howMany: 2, profiles: [{ entries: [e3!["id"]], profile: "small" }] },
          { "filter.position": { max: 3 } },
        ),
      );
      const again = yield* h.probeOf(id);
      yield* walk(again, "PL", pl, [titled(1, 3)]);
      yield* again.end(listed("PL", pl));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2"]);
      // Download the rest takes the row the budget left out, under the
      // profile the answer gave it.
      yield* h.write(id, { rest: { sizeOk: true } });
      const third = yield* h.probeOf(id);
      yield* walk(third, "PL", pl, [titled(1, 3)]);
      yield* third.end(listed("PL", pl));
      yield* h.until(id, (x) =>
        (x["notices"] as ReadonlyArray<Rec>).every((n) => n["code"] !== "kept_first"),
      );
      expect(yield* readsOf(h, key)).toEqual({
        PL: "add's",
        v1: "add's",
        v2: "add's",
        v3: "small",
      });
    }),
);

it.effect(
  "an answer given while paused that changes a site filter lists the list again at Resume, no entry having a task before, and then keeps the entries it picked",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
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
      const [e1, e2] = yield* listedOf(h, q);
      const p1 = yield* h.probeOf(id, e1!["id"]);
      const p2 = yield* h.probeOf(id, e2!["id"]);
      yield* h.write(id, { want: "paused" });
      yield* send(
        h,
        answering(
          (yield* h.record(id))["state"]["question"],
          { keep: [e1!["id"], e2!["id"]] },
          { "filter.position": { max: 3 } },
        ),
      );
      // Paused, the list isn't listed again: it waits for Resume, as a paused
      // page that must list again does, and the ends of the probes it stopped
      // make no task.
      yield* p1.end(itemProbed("v1", { date: "2026-07-01" }));
      yield* p2.end(itemProbed("v2", { date: "2026-07-02" }));
      expect(yield* h.entryTasks(key, id)).toEqual([]);
      expect(
        ((yield* h.record(id))["steps"] as ReadonlyArray<Rec>).map((x) => [x["kind"], x["state"]]),
      ).toEqual([["probe", "planned"]]);
      yield* h.write(id, { want: "go" });
      const again = yield* h.probeOf(id);
      expect(again.walk!.filters).toContainEqual({ field: "position", op: "at_most", value: 3 });
      yield* walk(again, "PL", pl, [titled(1, 3)]);
      yield* again.end(listed("PL", pl));
      const q1 = yield* h.probeOf(id, e1!["id"]);
      const q2 = yield* h.probeOf(id, e2!["id"]);
      yield* q1.end(itemProbed("v1", { date: "2026-07-01" }));
      yield* q2.end(itemProbed("v2", { date: "2026-07-02" }));
      yield* h.until(id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).every((st) => st["kind"] !== "entry_probe"),
      );
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2"]);
    }),
);

it.effect(
  "an entry the answer keeps whose probe ends after the list was paused, its end already on its way, is decided when it ends, its task copying the pause, whichever choice the question asks",
  () =>
    Effect.gen(function* () {
      for (const asks of ["entries", "howMany"] as const) {
        const h = yield* setup;
        const { id, key } = yield* h.add(linkOf("PL"), {
          choices: { [asks]: "ask", "filter.date": { after: "2026-06-01" } },
        });
        const c = yield* h.probeOf(id);
        const pl = header("PL");
        // The listing shows no dates: each entry is probed for the filter.
        yield* walk(c, "PL", pl, [titled(1, 2)]);
        yield* c.end(listed("PL", pl));
        const q = yield* openQuestion(h, id);
        const [e1, e2] = yield* listedOf(h, q);
        const p1 = yield* h.probeOf(id, e1!["id"]);
        const p2 = yield* h.probeOf(id, e2!["id"]);
        // Add without starting: the answer and the pause, the probes' ends already on their way.
        yield* h.write(id, { want: "paused" });
        yield* send(h, answering((yield* h.record(id))["state"]["question"], {}));
        expect(yield* h.entryTasks(key, id)).toEqual([]);
        yield* p1.end(itemProbed("v1", { date: "2026-07-01" }));
        yield* p2.end(itemProbed("v2", { date: "2026-07-02" }));
        yield* h.until(id, (x) =>
          (x["steps"] as ReadonlyArray<Rec>).every((st) => st["kind"] !== "entry_probe"),
        );
        // Every entry the answer covers has its task, held back with the list.
        const tasks = yield* h.entryTasks(key, id);
        expect(linksOf(tasks)).toEqual(["v1", "v2"]);
        expect(tasks.map((t) => t.want)).toEqual(["paused", "paused"]);
        // Resume lifts the pause they copied.
        yield* h.write(id, { want: "go" });
        expect((yield* h.entryTasks(key, id)).map((t) => t.want)).toEqual(["go", "go"]);
      }
    }),
);

it.effect(
  "a pause leaves running the entry probes of the rows an answer kept, or starts them after it, and they decide their entries, whichever pause holds the list; the entries' tasks hold back with the list's own",
  () =>
    Effect.gen(function* () {
      for (const pause of ["after the answer", "before the answer", "the queue's"] as const) {
        const h = yield* setup;
        const { id, key } = yield* h.add(linkOf("PL"), {
          choices: { entries: "ask", "filter.date": { after: "2026-06-01" } },
        });
        const c = yield* h.probeOf(id);
        const pl = header("PL");
        yield* walk(c, "PL", pl, [titled(1, 3)]);
        yield* c.end(listed("PL", pl));
        const q = yield* openQuestion(h, id);
        const [e1, e2, e3] = yield* listedOf(h, q);
        const p1 = yield* h.probeOf(id, e1!["id"]);
        const p2 = yield* h.probeOf(id, e2!["id"]);
        yield* h.probeOf(id, e3!["id"]);
        const hold =
          pause === "the queue's"
            ? h.tasks().writeGroupWant({ _tag: "queue" }, "paused", undefined, h.session, false)
            : h.write(id, { want: "paused" });
        if (pause === "before the answer") yield* hold;
        // Add without starting: the answer keeps the first two.
        yield* send(
          h,
          answering((yield* h.record(id))["state"]["question"], {
            keep: [e1!["id"], e2!["id"]],
          }),
        );
        if (pause !== "before the answer") yield* hold;
        if (pause !== "the queue's")
          yield* h.until(id, (x) => x["state"]["wait"]?.["_tag"] === "paused");
        // A pause that came first stopped every probe, which the answer's rows start again.
        const [k1, k2] =
          pause === "before the answer"
            ? [yield* h.probeOf(id, e1!["id"]), yield* h.probeOf(id, e2!["id"])]
            : [p1, p2];
        const stopped = (p: { readonly step: StepRef }) => h.stopped.includes(stepId(p.step));
        if (pause !== "before the answer")
          expect([stopped(p1), stopped(p2)]).toEqual([false, false]);
        yield* k1.end(itemProbed("v1", { date: "2026-07-01" }));
        yield* k2.end(itemProbed("v2", { date: "2026-07-02" }));
        yield* h.until(id, (x) =>
          (x["steps"] as ReadonlyArray<Rec>).every((st) => st["kind"] !== "entry_probe"),
        );
        const tasks = yield* h.entryTasks(key, id);
        expect(linksOf(tasks)).toEqual(["v1", "v2"]);
        if (pause !== "the queue's") expect(tasks.map((t) => t.want)).toEqual(["paused", "paused"]);
      }
    }),
);

it.effect(
  "an answer can give entries another profile, which their tasks read under the choices the answer changed, never under those it left at their preselection; edited to a profile that sets nothing, a task reads the changed ones and not its profile's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360, "quality.frameRate": 24 });
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { entries: "ask", "quality.height": "ask", "quality.frameRate": "ask" },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, id);
      yield* send(
        h,
        answering(
          q,
          { profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }] },
          { "quality.height": 720 },
        ),
      );
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [t1, t2] = yield* h.entryTasks(key, id);
      const r1 = yield* h.record(t1!.id);
      const r2 = yield* h.record(t2!.id);
      expect(r1["resolved"]["quality.height"]).toMatchObject({ value: 720, layer: "add" });
      // The height the answer changed holds over the entry's own profile;
      // the frame rate it left at its preselection follows that profile.
      expect(r2["resolved"]["quality.height"]).toMatchObject({ value: 720, layer: "add" });
      expect(r2["resolved"]["quality.frameRate"]).toMatchObject({ value: 24, layer: "profile" });
      expect(r2["spec"]["profile"]).toBe("small");
      // Edited to a profile that sets nothing, it reads the answer's change, and the shipped
      // frame rate in place of the profile's.
      yield* h.write(t2!.id, { profile: "plain" });
      const back = yield* h.record(t2!.id);
      expect(back["resolved"]["quality.height"]).toMatchObject({ value: 720, layer: "add" });
      expect(back["resolved"]["quality.frameRate"]).toMatchObject({ layer: "shipped" });
      expect(back["spec"]["profile"]).toBe("plain");
    }),
);

it.effect(
  "an answer landing in a list task's own layer gives entries another profile, which their tasks read under the choices that answer changed there",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      // Two inputs: PL's list task has a layer of its own for the answer.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          choices: { entries: "ask", "quality.height": "ask" },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl] = r.tasks.map((t) => t.id);
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, pl!);
      yield* send(
        h,
        answering(
          q,
          { profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }] },
          { "quality.height": 720 },
        ),
      );
      yield* h.until(pl!, (x) => x["state"]["_tag"] === "done");
      const [t1, t2] = (yield* h.entryTasks(r.key, pl!)).filter((t) => t.link !== linkOf("PM"));
      const r1 = yield* h.record(t1!.id);
      const r2 = yield* h.record(t2!.id);
      // The answer sits in the list task's layer, which its entry reads whole.
      expect(r1["resolved"]["quality.height"]).toMatchObject({ value: 720, layer: "list" });
      // The other reads the height the answer changed, over its profile's 360.
      expect(r2["resolved"]["quality.height"]).toMatchObject({ value: 720, layer: "list" });
    }),
);

it.effect(
  "an answer landing in a list task's own layer: its draft's Accept counts an entry it gives a profile under the choices the answer changed there, and the answer turns that entry away",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      // Two inputs: PL's list task has a layer of its own for the answer.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          choices: { entries: "ask" },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl] = r.tasks.map((t) => t.id);
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, pl!);
      const accept = yield* acceptOf(
        h,
        answering(
          q,
          { profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }] },
          { "filter.title": { excludes: ["v2"] } },
        ),
      );
      expect(accept?.["size"]).toEqual({ count: 2, known: true });
      expect((yield* send(h, itemOf(accept!))).skipped).toEqual([]);
      yield* h.until(pl!, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(r.key, pl!)).filter((l) => l !== "PM")).toEqual([
        "v1",
        "v3",
      ]);
    }),
);

it.effect(
  "a list's question offers Save as new of its composed answer; an entry's Save as new copies its list's answers, and its Update names the profile it reads",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      // Two inputs, so the answer lands in PL's list task's own layer; the
      // add's own frame rate is a choice for the entry to save.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          choices: { entries: "ask", "quality.height": "ask", "quality.frameRate": 30 },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl] = r.tasks.map((t) => t.id);
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      const q = yield* openQuestion(h, pl!);
      // The list's question offers Save as new of what its answer, as
      // composed, would write over the add's own 30 fps.
      const asked = (q["plan"]["planned"][0]["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "save_as_profile",
      );
      expect(asked?.["changes"]).toEqual([
        { choice: "quality.frameRate", before: { value: "any", source: "automatic" }, after: 30 },
      ]);
      expect(asked?.["call"]["batch"][0]["patch"]["copyOf"]).toEqual({
        task: pl,
        draft: q["answer"]["call"]["batch"][0]["patch"]["choices"],
      });
      yield* send(
        h,
        answering(
          q,
          { profiles: [{ entries: [{ from: 2, to: 2 }], profile: "small" }] },
          { "quality.height": 720 },
        ),
      );
      yield* h.until(pl!, (x) => x["state"]["_tag"] === "done");
      const [t1, t2] = (yield* h.entryTasks(r.key, pl!)).filter((t) => t.link !== linkOf("PM"));
      // The 720 its list's answer set is this download's own choice.
      expect(yield* h.tasks().copyOf({ task: t1!.id }, { to: "new" }, h.session)).toEqual({
        _tag: "layer",
        layer: { "quality.height": 720, "quality.frameRate": 30 },
      });
      const offersOf = (id: string) =>
        Effect.map(
          h.tasks().preview(
            {
              _tag: "edit",
              items: [
                { ref: { _tag: "task", id }, patch: {}, checked: { invalid: {}, notBuilt: [] } },
              ],
            },
            h.session,
          ),
          (p) => p.planned[0] as Rec,
        );
      // And its Save as new offers it as a row.
      const save = ((yield* offersOf(t1!.id))["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "save_as_profile",
      );
      expect(save?.["changes"]).toEqual([
        { choice: "quality.frameRate", before: { value: "any", source: "automatic" }, after: 30 },
        { choice: "quality.height", before: { value: 1080, source: "automatic" }, after: 720 },
      ]);
      // The entry the answer gave "small" offers to update "small".
      const planned = yield* offersOf(t2!.id);
      expect(planned["profile"]).toMatchObject({ key: "small" });
      const update = (planned["actions"] as ReadonlyArray<Rec>).find(
        (a) => a["code"] === "update_profile",
      );
      expect(update?.["call"]["batch"][0]["ref"]).toEqual({ _tag: "profile", key: "small" });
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
  "A choice Update ‹profile› saved from a task before it turned out a list stays saved on the layer its entries read",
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
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          profile: "p",
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl] = r.tasks.map((t) => t.id);
      yield* h.write(pl!, { choices: { "quality.height": 1080 } });
      const copy = yield* h.tasks().copyOf({ task: pl! }, { to: "profile", key: "p" }, h.session);
      if (copy._tag !== "layer") throw new Error(JSON.stringify(copy));
      yield* editP({ patch: { copyOf: { task: pl! } }, copied: copy.layer, saved: copy.saved });
      yield* editP({ patch: { choices: { "quality.height": 480 } } });
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [items(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      const [t1] = (yield* h.entryTasks(r.key, pl!)).filter((t) => t.link !== linkOf("PM"));
      yield* h.write(t1!.id, { want: "cancelled" });
      yield* h.until(t1!.id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(t1!.id, { retry: true });
      expect((yield* h.record(t1!.id))!["resolved"]["quality.height"]).toMatchObject({
        value: 480,
        layer: "profile",
      });
    }),
);

it.effect(
  "Discard, marked as deleting, removes the list's task and its add before any answer beyond item or list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const discards = (id: string, key: string, list: string) =>
        Effect.gen(function* () {
          const c = yield* h.probeOf(id);
          yield* walk(c, list, header(list), [titled(1, 3)]);
          yield* c.end(listed(list, header(list)));
          const q = yield* openQuestion(h, id);
          const discard = (q["actions"] as ReadonlyArray<Rec>).find(
            (x) => x["code"] === "discard",
          )!;
          expect(discard["deletes"]).toBe(true);
          const item = discard["call"]["batch"][0];
          yield* h.tasks().writeItem(item.ref, item.patch, item.revision, h.session, false);
          expect(yield* h.record(id)).toBeUndefined();
          expect(yield* h.sql`SELECT key FROM tasks_adds WHERE key = ${key}`).toEqual([]);
        });
      const plain = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      yield* discards(plain.id, plain.key, "PL");
      // Item or list decides only what the probe gets: no answer that keeps it.
      const both = yield* h.add("http://fixture.test/item/x?list=L", {
        choices: { entries: "ask", itemOrList: "ask" },
      });
      yield* send(h, answering(yield* openQuestion(h, both.id), {}, { itemOrList: "list" }));
      yield* discards(both.id, both.key, "L");
    }),
);

it.effect(
  "a channel whose tab filter keeps several tabs asks which tabs once its listing shows them, and each tab its answer keeps is taken whole past the load limit, asking nothing more",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { entries: "ask", "filter.tab": ["videos", "shorts"] },
      });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      // Listed part-way, its first tab alone doesn't pass straight through.
      yield* walk(c, "CH", ch, [
        [listRow("CH-videos", 1, { listKind: "tab", tab: "videos", title: "Videos" })],
        [listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts", title: "Shorts" })],
      ]);
      yield* c.end(listed("CH", ch));
      // The channel's own page shows its tabs.
      const tabs = yield* openQuestion(h, id);
      expect((yield* listedOf(h, tabs)).map((e: Rec) => e["isList"])).toEqual([true, true]);
      yield* send(h, answering(tabs, { sizeOk: true }));
      // Each tab is taken whole, past the load limit, with no question.
      const [videos, shorts] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 4)]);
      yield* vp.end(listed("CH-videos", vh));
      const sp = yield* h.probeOf(id, shorts!.id);
      const sh = header("CH-shorts", { kind: "tab", tab: "shorts" });
      yield* walk(sp, "CH-shorts", sh, [
        items(1, 2, (n) => `s${n}`).map((r) => ({ ...r, title: "s", duration: 1 })),
      ]);
      yield* sp.end(listed("CH-shorts", sh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id)).toSorted()).toEqual([
        "s1",
        "s2",
        "v1",
        "v2",
        "v3",
        "v4",
      ]);
    }),
);

it.effect("a user-set how many holds on a list below the one the add answered", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"), {
      choices: { entries: "ask", "filter.tab": ["videos", "shorts"], howMany: 3 },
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
    const q = yield* openQuestion(h, id);
    const [videosTab] = yield* listedOf(h, q);
    // A tab never listed may hold lists, so its size is unknown and asks the yes.
    yield* send(h, answering(q, { keep: [videosTab!["id"]], sizeOk: true }));
    const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    const vp = yield* h.probeOf(id, videos!.id);
    const vh = header("CH-videos", { kind: "tab", tab: "videos" });
    yield* walk(vp, "CH-videos", vh, [titled(1, 5)]);
    yield* vp.end(listed("CH-videos", vh));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v3"]);
  }),
);

it.effect(
  "on a tab that passed straight through, List more lists on from the tab's cursor, and the answer ends the walk's question: the rest of the tab is kept with no question",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("CH"), { choices: { entries: "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      const vp = yield* h.probeOf(id, videos!.id);
      expect(yield* walk(vp, "CH-videos", vh, [titled(1, 2), titled(3, 3)])).toEqual([
        "more",
        "enough",
      ]);
      yield* vp.end(listed("CH-videos", vh));
      const first = yield* openQuestion(h, id);
      expect((yield* listedOf(h, first)).map((e: Rec) => e["position"])).toEqual([1, 2]);
      yield* send(h, acting(first, "list_more"));
      const more = yield* h.probeOf(id, videos!.id);
      expect(more.walk?.cursor).toBe("c2");
      expect(yield* walk(more, "CH-videos", vh, [titled(4, 5), titled(6, 6)])).toEqual([
        "more",
        "enough",
      ]);
      yield* more.end(listed("CH-videos", vh));
      const second = yield* openQuestion(h, id);
      expect((yield* listedOf(h, second)).map((e: Rec) => e["position"])).toEqual([1, 2, 3, 4, 5]);
      yield* send(h, answering(second, { sizeOk: true }));
      const rest = yield* h.probeOf(id, videos!.id);
      expect(rest.walk?.cursor).toBe("c2");
      yield* walk(rest, "CH-videos", vh, [titled(7, 7)]);
      yield* rest.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 7));
    }),
);

it.effect(
  "a Retry asks nothing again of a channel whose tab passed straight through, but each tab it gained since asks over its own entries, in turn",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { entries: "ask", "filter.tab": ["videos", "shorts", "streams"] },
      });
      const ch = header("CH", { kind: "channel" });
      const videosRow = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[videosRow]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      const vp = yield* h.probeOf(id, videos!.id);
      yield* walk(vp, "CH-videos", vh, [titled(1, 1)]);
      yield* vp.end(listed("CH-videos", vh));
      yield* send(h, answering(yield* openQuestion(h, id), {}));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      // The channel, above the answered tab, holds no question while it lists.
      expect((yield* h.record(id))["state"]["question"]).toBeUndefined();
      yield* walk(again, "CH", ch, [
        [
          videosRow,
          listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" }),
          listRow("CH-live", 3, { listKind: "tab", tab: "streams" }),
        ],
      ]);
      yield* again.end(listed("CH", ch));
      const gained = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const shorts = gained.find((e) => e.leadsTo.id === "CH-shorts")!;
      const live = gained.find((e) => e.leadsTo.id === "CH-live")!;
      const sp = yield* h.probeOf(id, shorts.id);
      const sh = header("CH-shorts", { kind: "tab", tab: "shorts" });
      yield* walk(sp, "CH-shorts", sh, [
        items(1, 2, (n) => `s${n}`).map((r) => ({ ...r, title: "s", duration: 1 })),
      ]);
      yield* sp.end(listed("CH-shorts", sh));
      const sq = yield* openQuestion(h, id);
      expect(sq["step"]).toBe(`${id}.2.screen.${shorts.id}`);
      yield* send(h, answering(sq, { keep: [{ from: 2, to: 2 }] }));
      const lp = yield* h.probeOf(id, live.id);
      const lh = header("CH-live", { kind: "tab", tab: "streams" });
      yield* walk(lp, "CH-live", lh, [
        items(1, 2, (n) => `l${n}`).map((r) => ({ ...r, title: "l", duration: 1 })),
      ]);
      yield* lp.end(listed("CH-live", lh));
      const lq = yield* openQuestion(h, id);
      expect(lq["step"]).toBe(`${id}.2.screen.${live.id}`);
      yield* send(h, answering(lq, { keep: [{ from: 1, to: 1 }] }));
      // The Videos tab, listed to its end before, is listed again from its top.
      const vAgain = yield* h.probeOf(id, videos!.id);
      yield* walk(vAgain, "CH-videos", vh, [titled(1, 1)]);
      yield* vAgain.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id)).toSorted()).toEqual(["l1", "s2", "v1"]);
    }),
);

it.effect(
  "a Retry of a walk whose tab was answered reads its choices fixed from its start, even while a tab it found beside that one asks: a filter edit there waits for the next Retry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { entries: "ask", "filter.tab": ["videos", "shorts"] },
      });
      const ch = header("CH", { kind: "channel" });
      const videosRow = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      const shortsRow = listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[videosRow]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      const vp = yield* h.probeOf(id, videos!.id);
      yield* walk(vp, "CH-videos", vh, [titled(1, 1)]);
      yield* vp.end(listed("CH-videos", vh));
      yield* send(h, answering(yield* openQuestion(h, id), {}));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      // A Retry finds a Shorts tab, which asks; cancelled while it does,
      // the next Retry carries that tab over still asking, beside the
      // answered one.
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      yield* walk(again, "CH", ch, [[videosRow, shortsRow]]);
      yield* again.end(listed("CH", ch));
      const shorts = (yield* h.library.entriesOf({ site: SITE, id: "CH" })).find(
        (e) => e.leadsTo.id === "CH-shorts",
      )!;
      const sh = header("CH-shorts", { kind: "tab", tab: "shorts" });
      const shortsPage = [
        items(1, 2, (n) => `s${n}`).map((r) => ({ ...r, title: r.leadsTo.id, duration: 1 })),
      ];
      const sp = yield* h.probeOf(id, shorts.id);
      yield* walk(sp, "CH-shorts", sh, shortsPage);
      yield* sp.end(listed("CH-shorts", sh));
      yield* openQuestion(h, id);
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(id, { retry: true });
      const third = yield* h.probeOf(id);
      const edit = yield* h.write(id, { choices: { "filter.title": { excludes: ["s2"] } } });
      expect(edit.skipped).toContainEqual(
        expect.objectContaining({ code: "started", path: ["patch", "choices", "filter.title"] }),
      );
      yield* walk(third, "CH", ch, [[videosRow, shortsRow]]);
      yield* third.end(listed("CH", ch));
      const sp3 = yield* h.probeOf(id, shorts.id);
      yield* walk(sp3, "CH-shorts", sh, shortsPage);
      yield* sp3.end(listed("CH-shorts", sh));
      const sq = yield* openQuestion(h, id);
      expect(sq["step"]).toBe(`${id}.3.screen.${shorts.id}`);
      expect(marks(yield* listedOf(h, sq))).toEqual([
        ["s1", null, true],
        ["s2", null, true],
      ]);
      yield* send(h, answering(sq, {}));
      expect(linksOf(yield* h.entryTasks(key, id)).toSorted()).toEqual(["s1", "s2", "v1"]);
    }),
);

it.effect(
  "a how-many answer about a channel's tabs ends the walk's question and keeps up to its number of every list the walk keeps: each tab, and each list in those tabs, past the load limit; Download the rest of one tab lifts that tab's count alone",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(1);
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { howMany: "ask", "filter.tab": ["videos", "playlists"] },
      });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [
        [
          listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }),
          listRow("CH-playlists", 2, { listKind: "tab", tab: "playlists" }),
        ],
      ]);
      yield* c.end(listed("CH", ch));
      yield* send(h, answering(yield* openQuestion(h, id), { howMany: 2, sizeOk: true }));
      // The channel lists on, past its page of one, and has no more tabs.
      const more = yield* h.probeOf(id);
      yield* more.end(listed("CH", ch));
      const [videos, playlists] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 3)]);
      yield* vp.end(listed("CH-videos", vh));
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2"]);
      // Download the rest of the videos tab lifts its count alone.
      yield* h.write(id, { rest: { entry: videos!.id, sizeOk: true } });
      const rest = yield* h.probeOf(id, videos!.id);
      yield* walk(rest, "CH-videos", vh, [titled(4, 4)]);
      yield* rest.end(listed("CH-videos", vh));
      // The playlists tab holds three playlists, two levels below the
      // answer, and keeps two of them, as many of each.
      const pp = yield* h.probeOf(id, playlists!.id);
      const ph = header("CH-playlists", { kind: "tab", tab: "playlists" });
      yield* walk(pp, "CH-playlists", ph, [[listRow("PL", 1), listRow("PM", 2), listRow("PN", 3)]]);
      yield* pp.end(listed("CH-playlists", ph));
      const [pl, pm] = yield* h.library.entriesOf({ site: SITE, id: "CH-playlists" });
      const lp = yield* h.probeOf(id, pl!.id);
      yield* walk(lp, "PL", header("PL"), [items(1, 3, (n) => `p${n}`)]);
      yield* lp.end(listed("PL", header("PL")));
      const mp = yield* h.probeOf(id, pm!.id);
      yield* walk(mp, "PM", header("PM"), [items(1, 3, (n) => `m${n}`)]);
      yield* mp.end(listed("PM", header("PM")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id)).toSorted()).toEqual([
        "m1",
        "m2",
        "p1",
        "p2",
        "v1",
        "v2",
        "v3",
        "v4",
      ]);
    }),
);

it.effect(
  "a how-many answer left as prefilled over a one-tab channel whose question asks its tab filter keeps that many of the tab's videos, not the tab whole; a Retry, and a tab gained since, keep as many, asking nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { howMany: "ask", "filter.tab": "ask" },
      });
      const ch = header("CH", { kind: "channel" });
      const videosRow = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[videosRow]]);
      yield* c.end(listed("CH", ch));
      const q = yield* openQuestion(h, id);
      expect(q["step"]).toBe(`${id}.1.screen`);
      // The count stays as prefilled, the load limit.
      yield* send(h, answering(q, { sizeOk: true }, { "filter.tab": ["videos", "shorts"] }));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      const vp = yield* h.probeOf(id, videos!.id);
      yield* walk(vp, "CH-videos", vh, [titled(1, 3)]);
      yield* vp.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2"]);
      // The number answered stands, not the load limit, which changes.
      yield* h.loadLimit(3);
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id, undefined, 2);
      yield* walk(again, "CH", ch, [
        [videosRow, listRow("CH-shorts", 2, { listKind: "tab", tab: "shorts" })],
      ]);
      yield* again.end(listed("CH", ch));
      const tabs = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const shorts = tabs.find((e) => e.leadsTo.id === "CH-shorts")!;
      const sp = yield* h.probeOf(id, shorts.id);
      const sh = header("CH-shorts", { kind: "tab", tab: "shorts" });
      yield* walk(sp, "CH-shorts", sh, [items(1, 4, (n) => `s${n}`)]);
      yield* sp.end(listed("CH-shorts", sh));
      expect(linksOf(yield* h.entryTasks(key, id)).toSorted()).toEqual(["s1", "s2", "v1", "v2"]);
      // A question would hold the walk: done is the proof none was asked.
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    }),
);

it.effect(
  "an older database keeps a how-many answer's old meaning: a count for the answered list alone, each list below it taken whole, and no question again",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(1);
      const { id, key } = yield* h.add(linkOf("CH"), {
        choices: { howMany: "ask", "filter.tab": ["videos"] },
      });
      const ch = header("CH", { kind: "channel" });
      const tab = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[tab, listRow("CH-more", 2, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      yield* openQuestion(h, id);
      yield* h.write(id, { want: "cancelled" });
      yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
      // The row an answer of 1 about the channel wrote while a how-many answer
      // counted the answered list alone, the how-many choice left asked.
      yield* h.sql`INSERT INTO tasks_budgets (add_key, list_site, list_id, budget, closed, asked)
        VALUES (${key}, ${SITE}, 'CH', 1, 0, 1)`;
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id, undefined, 2);
      yield* walk(again, "CH", ch, [
        [tab, listRow("CH-more", 2, { listKind: "tab", tab: "videos" })],
      ]);
      yield* again.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(1, 3)]);
      yield* vp.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v1", "v2", "v3"]);
    }),
);

it.effect(
  "a nested list neither lists nor asks while its parent's question is open, a List more included; after the parent's answer the tab is listed and taken whole, asking nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("CH"), { choices: { entries: "ask" } });
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      const tab = { ...listRow("CH-videos", 1, { listKind: "tab", tab: "videos" }), title: "T" };
      yield* walk(c, "CH", ch, [[tab, ...titled(2, 3)]]);
      yield* c.end(listed("CH", ch));
      const first = yield* openQuestion(h, id);
      expect((yield* listedOf(h, first)).map((e: Rec) => e["position"])).toEqual([1, 2]);
      yield* send(h, acting(first, "list_more"));
      // The page grows, and nothing lists the tab while the parent asks.
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" }, { isList: true });
      const next = yield* h.probeOf(id);
      yield* next.end(listed("CH", ch));
      const second = yield* openQuestion(h, id);
      expect(second["step"]).toBe(`${id}.1.screen`);
      expect((yield* listedOf(h, second)).map((e: Rec) => e["position"])).toEqual([1, 2, 3]);
      expect((yield* h.started).filter((x) => x.step.on === videos!.id)).toEqual([]);
      yield* send(h, answering(second, { sizeOk: true }));
      // Only now the tab is listed, and taken whole.
      const vp = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* walk(vp, "CH-videos", vh, [titled(11, 12)]);
      yield* vp.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2", "v3", "v11", "v12"]);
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

it.effect("a task's own profile is refused on an add's only task", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.profile("small", { "quality.height": 360 });
    const { id } = yield* h.add(linkOf("v1"));
    const w = yield* h.write(id, { profile: "small" });
    expect(w.skipped.map((s) => s.code)).toEqual(["not_settable"]);
  }),
);

it.effect("a which-entries page shows no more than the list's how many, a List more included", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.loadLimit(2);
    const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask", howMany: 4 } });
    const c = yield* h.probeOf(id);
    yield* walk(c, "PL", header("PL"), [titled(1, 5)]);
    yield* c.end(listed("PL", header("PL")));
    const first = yield* openQuestion(h, id);
    expect((yield* listedOf(h, first)).map((e: Rec) => e["position"])).toEqual([1, 2]);
    yield* send(h, { ...acting(first, "list_more"), patch: { list: { to: 10 } } });
    const second = yield* openQuestion(h, id);
    expect((yield* listedOf(h, second)).map((e: Rec) => e["position"])).toEqual([1, 2, 3, 4]);
  }),
);

it.effect("a profile an answer gives a nested list reaches that list's entries", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    yield* h.profile("small", { "quality.height": 360 });
    const { id, key } = yield* h.add(linkOf("CH"), {
      choices: { entries: "ask", "filter.tab": ["videos", "shorts"] },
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
    const tabs = yield* openQuestion(h, id);
    yield* send(
      h,
      answering(tabs, {
        keep: [{ from: 1, to: 1 }],
        sizeOk: true,
        profiles: [{ entries: [{ from: 1, to: 1 }], profile: "small" }],
      }),
    );
    const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    const vp = yield* h.probeOf(id, videos!.id);
    const vh = header("CH-videos", { kind: "tab", tab: "videos" });
    yield* walk(vp, "CH-videos", vh, [titled(1, 1)]);
    yield* vp.end(listed("CH-videos", vh));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const [task] = yield* h.entryTasks(key, id);
    const r = yield* h.record(task!.id);
    expect(r["resolved"]["quality.height"]).toMatchObject({ value: 360, layer: "profile" });
  }),
);

it.effect(
  "the list task's own pause stops its page filling, where the queue's would not: the question stays pending",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      yield* h.write(id, { want: "paused" });
      expect(yield* walk(c, "PL", header("PL"), [titled(1, 3)])).toEqual(["enough"]);
      const q = (yield* h.record(id))["state"]["question"];
      expect([q["pending"], q["prompts"]]).toEqual([true, []]);
    }),
);

it.effect(
  "Add it again on an entry of a list inside a list carries every list task's layer above it, outermost first, at the pin its entry's task read",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // Two inputs: PL's list task has a layer of its own.
      const r = yield* h.tasks().add(
        {
          inputs: [
            { _tag: "link", url: linkOf("PL") },
            { _tag: "link", url: linkOf("PM") },
          ],
          choices: { "quality.height": 1080 },
        } as never,
        h.session,
      );
      if (r._tag !== "created") throw new Error(JSON.stringify(r));
      const [pl, pm] = r.tasks.map((t) => t.id);
      const m = yield* h.probeOf(pm!);
      yield* walk(m, "PM", header("PM"), [[]]);
      yield* m.end(listed("PM", header("PM")));
      yield* h.until(pm!, (x) => x["state"]["_tag"] === "done");
      yield* h.write(pl!, { choices: { "quality.height": 720, "extras.thumbnail": true } });
      const c = yield* h.probeOf(pl!);
      yield* walk(c, "PL", header("PL"), [items(1, 1, () => "sub")]);
      yield* c.end(listed("PL", header("PL")));
      // `sub`'s task finds a list, with a layer of its own; s1's task is
      // removed without a result, which offers Add it again.
      const sub = (yield* h.entryTasks(r.key, pl!)).find((t) => t.link === linkOf("sub"))!;
      // It also sets a choice PL's layer sets: the inner list's wins.
      yield* h.write(sub.id, {
        choices: { "filter.title": { excludes: ["trailer"] }, "extras.thumbnail": false },
      });
      const p = yield* h.probeOf(sub.id);
      yield* walk(p, "sub", header("sub"), [[{ ...items(1, 1, () => "s1")[0]!, title: "s1" }]]);
      yield* p.end(listed("sub", header("sub")));
      yield* h.until(sub.id, (x) => x["state"]["_tag"] === "done");
      const [s1] = yield* h.library.entriesOf({ site: SITE, id: "sub" });
      const s1Task = (yield* h.entryTasks(r.key, pl!)).find((t) => t.link === linkOf("s1"))!;
      yield* h.write(s1Task.id, { remove: true });
      // The user's defaults edited since: the versions `sub`'s task read stay.
      const read = (yield* h.record(sub.id))["versions"]["pin"];
      const edited = yield* h.settings.write(
        [{ ref: { _tag: "defaults" }, patch: { choices: { "quality.height": 480 } } }],
        { dryRun: false, who: h.session, at: 2_000_000 },
      );
      if (edited._tag !== "done") throw new Error(JSON.stringify(edited));
      expect(yield* h.settings.currentPin).not.toBe(read);
      const again = (yield* h.tasks().entryOf(r.key, s1!.id))!.actions[0]!["call"] as Rec;
      expect(again["pin"]).toBe(read);
      expect(again["choices"]).toEqual({
        "quality.height": 720,
        "extras.thumbnail": false,
        "filter.title": { excludes: ["trailer"] },
      });
    }),
);

// ---- Pausing, cancelling and holds across a walk's steps; the budget under
// `reversed`; what Library records from a walk.  Expected values from the
// notes (Tasks, "One pause rule" and "Ending early"; Lists; Waits) and
// Library's numbering comment.

it.effect(
  "pausing a list's task stops a nested list's walk; Resume lists it on from its cursor",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "CH", ch, [[listRow("CH-videos", 1, { listKind: "tab", tab: "videos" })]]);
      yield* c.end(listed("CH", ch));
      const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
      const tab = yield* h.probeOf(id, videos!.id);
      const vh = header("CH-videos", { kind: "tab", tab: "videos" });
      yield* tab.walk!.list({ site: SITE, id: "CH-videos" }, vh);
      yield* tab.walk!.entries(items(1, 3), "c1", [], 0);
      yield* h.write(id, { want: "paused" });
      expect(h.stopped).toContain(stepId(tab.step));
      yield* h.write(id, { want: "go" });
      const resumed = yield* h.probeOf(id, videos!.id);
      expect(resumed.walk?.cursor).toBe("c1");
      yield* walk(resumed, "CH-videos", vh, [items(4, 5)]);
      yield* resumed.end(listed("CH-videos", vh));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 5));
    }),
);

// A list task with `n` entries whose listing shows no date, so each waits
// for its entry probe (filter.date), and their probes taken.
const probing = (h: Effect.Success<typeof setup>, n: number, link = "PL") =>
  Effect.gen(function* () {
    const { id, key } = yield* h.add(linkOf(link), {
      choices: { "filter.date": { after: "2026-06-01" } },
    });
    const c = yield* h.probeOf(id);
    yield* walk(c, link, header(link), [items(1, n)]);
    yield* c.end(listed(link, header(link)));
    const es = yield* h.library.entriesOf({ site: SITE, id: link });
    const probes = yield* Effect.forEach(es, (e) => h.probeOf(id, e.id));
    return { id, key, es, probes };
  });

it.effect(
  "pausing a list's task stops its entry probes; Resume runs them again, and their outcomes land",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key, es, probes } = yield* probing(h, 3);
      yield* h.write(id, { want: "paused" });
      expect(h.stopped).toEqual(expect.arrayContaining(probes.map((p) => stepId(p.step))));
      yield* h.write(id, { want: "go" });
      const again = yield* Effect.forEach(es, (e) => h.probeOf(id, e.id));
      for (const [i, p] of again.entries())
        yield* p.end(itemProbed(`v${i + 1}`, { date: "2026-07-01" }));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 3));
    }),
);

it.effect("cancelling a list's task stops its entry probes, and no outcome lands after", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key, probes } = yield* probing(h, 2);
    yield* h.write(id, { want: "cancelled" });
    yield* h.until(id, (x) => x["state"]["_tag"] === "cancelled");
    expect(h.stopped).toEqual(expect.arrayContaining(probes.map((p) => stepId(p.step))));
    // A probe that answers anyway decides nothing.  A write to the task
    // takes its lock after the landings, which wait on the same lock.
    for (const [i, p] of probes.entries())
      yield* p.end(itemProbed(`v${i + 1}`, { date: "2026-07-01" }));
    yield* h.write(id, { want: "cancelled" });
    expect(yield* h.entryTasks(key, id)).toEqual([]);
    expect((yield* h.record(id))["state"]["_tag"]).toBe("cancelled");
  }),
);

it.effect(
  "under `reversed` with how many, waiting rows count toward the budget: it keeps the first howMany, taking their turns last first",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: { order: "reversed", howMany: 3 },
      });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      expect(yield* walk(c, "PL", pl, [items(1, 2), items(3, 6)])).toEqual(["more", "enough"]);
      yield* c.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(r, "kept_first")?.["params"]).toMatchObject({ count: 3 });
      const turns = yield* h.sql<{ input: string; turn_order: number }>`
        SELECT input, turn_order FROM tasks_tasks WHERE add_key = ${key} AND id <> ${id}
        ORDER BY turn_order`;
      expect(turns.map((t) => (JSON.parse(t.input) as { url: string }).url)).toEqual(
        ["v3", "v2", "v1"].map(linkOf),
      );
    }),
);

it.effect("an entry probe's date, title and length are recorded on its library entry", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, es, probes } = yield* probing(h, 1);
    const done = itemProbed("v1", { date: "2026-07-01", title: "Episode one" }) as {
      readonly value: Probed;
    };
    yield* probes[0]!.end({
      _tag: "done",
      value: { ...done.value, offer: { ...done.value.offer, duration: 61_000 } },
    });
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    const e = (yield* h.library.entriesOf({ site: SITE, id: "PL" })).find(
      (x) => x.id === es[0]!.id,
    )!;
    expect(e.numbers.date?.day).toBe("2026-07-01");
    expect(e.title).toBe("Episode one");
    expect(e.duration).toBe(61_000);
  }),
);

it.effect(
  "a listing whose first row is past the list's top, or that a position range at the site cut, numbers its places from its rows' positions",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const places = (list: string, applied: ReadonlyArray<string>) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf(list));
          const c = yield* h.probeOf(id);
          yield* c.walk!.list({ site: SITE, id: list }, header(list));
          yield* c.walk!.entries(items(11, 13), "c1", applied as never, 0);
          yield* c.end(listed(list, header(list)));
          yield* h.until(id, (x) => x["state"]["_tag"] === "done");
          return (yield* h.library.entriesOf({ site: SITE, id: list })).map((e) => e.numbers.place);
        });
      // Its first row is item 11, as when a site lists on from a cursor.
      expect(yield* places("PL", [])).toEqual([11, 12, 13]);
      // The site applied a position range (items 11 to 13).
      expect(yield* places("PR", ["position"])).toEqual([11, 12, 13]);
    }),
);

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

it.effect(
  "Retry of the task for a list's own parts probes its link as an item, walking and adding nothing",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id, key } = yield* h.add(linkOf("post"));
      const post = header("post", { kind: "gallery" });
      const c = yield* h.probeOf(id);
      yield* walk(c, "post", post, [items(1, 1)]);
      const own = itemProbed("post") as { readonly value: Probed };
      yield* c.end({
        _tag: "done",
        value: { ...own.value, offer: { ...own.value.offer, list: post } },
      });
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const self = (yield* h.entryTasks(key, id)).find((t) => t.link === linkOf("post"))!;
      yield* h.write(self.id, { want: "cancelled" });
      yield* h.until(self.id, (x) => x["state"]["_tag"] === "cancelled");
      yield* h.write(self.id, { retry: true });
      const p = yield* h.probeOf(self.id);
      expect([p.link, p.walk]).toEqual([linkOf("post"), undefined]);
      // Sites answers the list's link with its list, as it did the list's task.
      yield* p.end({
        _tag: "done",
        value: { ...own.value, offer: { ...own.value.offer, list: post } },
      });
      yield* h.until(self.id, (x) =>
        (x["steps"] as ReadonlyArray<Rec>).some(
          (st) => st["kind"] === "probe" && st["state"] === "done",
        ),
      );
      expect((yield* h.started).filter((x) => x.step.task === id)).toEqual([]);
      expect(linksOf(yield* h.entryTasks(key, id)).sort()).toEqual(["post", "v1"]);
      expect((yield* h.record(id))["state"]["_tag"]).toBe("done");
    }),
);

it.effect("a nested list's entries stay under the key its entry named, at each walk", () =>
  Effect.gen(function* () {
    const h = yield* setup;
    const { id, key } = yield* h.add(linkOf("CH"));
    const ch = header("CH", { kind: "channel" });
    const row = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
    const c = yield* h.probeOf(id);
    yield* walk(c, "CH", ch, [[row]]);
    yield* c.end(listed("CH", ch));
    const [videos] = yield* h.library.entriesOf({ site: SITE, id: "CH" });
    // The tab's own header names it otherwise, as a handle does.
    const named = header("handle-videos", { kind: "tab", tab: "videos" });
    const tab = yield* h.probeOf(id, videos!.id);
    yield* walk(tab, "handle-videos", named, [items(1, 2)]);
    yield* tab.end(listed("handle-videos", named));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    yield* h.write(id, { retry: true });
    const again = yield* h.probeOf(id);
    yield* walk(again, "CH", ch, [[row]]);
    yield* again.end(listed("CH", ch));
    const tab2 = yield* h.probeOf(id, videos!.id);
    yield* walk(tab2, "handle-videos", named, [items(1, 3)]);
    yield* tab2.end(listed("handle-videos", named));
    yield* h.until(id, (x) => x["state"]["_tag"] === "done");
    expect(
      (yield* h.library.entriesOf({ site: SITE, id: "CH-videos" })).map((e) => e.leadsTo.id),
    ).toEqual(range(1, 3));
    expect(yield* h.library.entriesOf({ site: SITE, id: "handle-videos" })).toEqual([]);
    expect(linksOf(yield* h.entryTasks(key, id))).toEqual(range(1, 3));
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

// A channel's own rows are its tabs and pages, never its videos, so the
// notice counting those that lead nowhere calls them items, even on a site
// whose lists hold videos.  A Retry, which lists the channel again from its
// top, counts them afresh, never on top of the last count.
it.effect(
  "a channel's own rows that lead to no page Arroxy downloads are counted as items on a site whose lists hold videos, and a Retry counts them afresh",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const link = "http://fixture.test/list/CH";
      const key = { site: "fixture", id: "/list/CH" };
      const ch: ListHeader = { link, kind: "channel", newestFirst: false };
      const end = listed("CH", ch) as Extract<SiteEnded<Probed>, { _tag: "done" }>;
      const done: SiteEnded<Probed> = { ...end, value: { ...end.value, item: key } };
      const { id } = yield* h.add(link);
      const counted = (r: Rec) =>
        (r["notices"] as ReadonlyArray<Rec>)
          .filter((n) => n["code"] === "entries_unrecognized")
          .map((n) => n["params"]);
      const listOnce = Effect.gen(function* () {
        const c = yield* h.probeOf(id);
        yield* c.walk!.list(key, ch);
        yield* c.walk!.entries([], "c1", [], 2);
        yield* c.end(done);
        return yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      });
      expect(counted(yield* listOnce)).toEqual([{ count: 2, entryWord: "items" }]);
      yield* h.write(id, { retry: true });
      expect(counted(yield* listOnce)).toEqual([{ count: 2, entryWord: "items" }]);
    }),
);

// A list's entries at a site the manifest refuses are left
// undecided before any screen or probe: no task, no share of the budget, a
// notice that counts them; a Retry once the site is lifted takes them.
it.effect(
  "entries at a refused site take no task and no budget, a notice counts them at each walk, and a Retry once the site is lifted takes them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      h.refusing.add("refused.test");
      const { id, key } = yield* h.add(linkOf("PL"));
      // An album, whose entries the notice names as its site's tracks.
      const pl = header("PL", { kind: "album" });
      const refused = (n: number): WalkRow => ({
        leadsTo: { site: "refused.test", id: `/r${n}` },
        isList: false,
        position: n,
        link: `https://refused.test/r${n}`,
      });
      const rows = [refused(1), ...items(2, 3), refused(4), ...items(5, 5)];
      const c = yield* h.probeOf(id);
      // In two batches, so the count grows: one notice, at the count now.
      yield* walk(c, "PL", pl, [rows.slice(0, 3), rows.slice(3)]);
      yield* c.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(
        (r["notices"] as ReadonlyArray<Rec>)
          .filter((n) => n["code"] === "sites_refused")
          .map((n) => n["params"]),
      ).toEqual([{ count: 2, entryWord: "tracks" }]);
      expect(notice(r, "kept_first")).toBeUndefined();
      const links = (ts: ReadonlyArray<{ readonly link: string }>) => ts.map((t) => t.link);
      expect(links(yield* h.entryTasks(key, id))).toEqual([2, 3, 5].map((n) => linkOf(`v${n}`)));
      // Still refused, a Retry's walk counts them again.
      yield* h.write(id, { retry: true });
      const second = yield* h.probeOf(id);
      yield* walk(second, "PL", pl, [rows]);
      yield* second.end(listed("PL", pl));
      const still = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(still, "sites_refused")?.["params"]).toEqual({
        count: 2,
        entryWord: "tracks",
      });
      // Lifted, with room in the budget: the Retry's walk takes them, and
      // the notice is gone.
      h.refusing.delete("refused.test");
      yield* h.loadLimit(100);
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id);
      yield* walk(again, "PL", pl, [rows]);
      yield* again.end(listed("PL", pl));
      const done = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(notice(done, "sites_refused")).toBeUndefined();
      expect(links(yield* h.entryTasks(key, id)).toSorted()).toEqual(
        [
          ...[2, 3, 5].map((n) => linkOf(`v${n}`)),
          "https://refused.test/r1",
          "https://refused.test/r4",
        ].toSorted(),
      );
    }),
);

// lists.ts, the walk's rules: the notice counts refused entries per list.
it.effect(
  "a nested list's entries at a refused site get a notice of their own, naming that list",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.refusing.add("refused.test");
      const refused = (n: number): WalkRow => ({
        leadsTo: { site: "refused.test", id: `/r${n}` },
        isList: false,
        position: n,
        link: `https://refused.test/r${n}`,
      });
      const { id } = yield* h.add(linkOf("CH"));
      const ch = header("CH", { kind: "channel" });
      const c = yield* h.probeOf(id);
      const tabRow = listRow("CH-videos", 1, { listKind: "tab", tab: "videos" });
      yield* walk(c, "CH", ch, [[tabRow, refused(2)]]);
      yield* c.end(listed("CH", ch));
      const videos = (yield* h.library.entriesOf({ site: SITE, id: "CH" })).find(
        (e) => e.leadsTo.id === "CH-videos",
      )!;
      const tab = yield* h.probeOf(id, videos.id);
      // A nested list of its own word, which its notice names.
      const nested = header("CH-videos", { kind: "album" });
      yield* walk(tab, "CH-videos", nested, [[...items(1, 1), refused(2), refused(3)]]);
      yield* tab.end(listed("CH-videos", nested));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(
        (r["notices"] as ReadonlyArray<Rec>)
          .filter((n) => n["code"] === "sites_refused")
          .map((n) => n["params"]),
      ).toEqual([
        { count: 1, entryWord: "items" },
        { count: 2, entryWord: "tracks", entry: videos.id },
      ]);
    }),
);

it.effect(
  "which entries: the question shows no entry at a refused site, and a notice counts them",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      h.refusing.add("refused.test");
      const { id } = yield* h.add(linkOf("PL"), { choices: { entries: "ask" } });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      const refused: WalkRow = {
        leadsTo: { site: "refused.test", id: "/r3" },
        isList: false,
        position: 3,
        link: "https://refused.test/r3",
        title: "Three",
        duration: 60_000,
      };
      yield* walk(c, "PL", pl, [[...titled(1, 2), refused, ...titled(4, 4)]]);
      yield* c.end(listed("PL", pl));
      const q = yield* openQuestion(h, id);
      expect((yield* listedOf(h, q)).map((e: Rec) => e["position"])).toEqual([1, 2, 4]);
      expect(notice(yield* h.record(id), "sites_refused")?.["params"]).toEqual({
        count: 1,
        entryWord: "items",
      });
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

// A row screened before its site was refused, as one waiting under
// `order: reversed` until its list is listed, is set aside at the walk's
// next settle, before it would be kept.
it.effect(
  "a waiting entry whose site is refused before it is decided is set aside and counted, its place in the budget going on",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(2);
      const { id, key } = yield* h.add(linkOf("PL"), { choices: { order: "reversed" } });
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      const late: WalkRow = {
        leadsTo: { site: "late.test", id: "/l1" },
        isList: false,
        position: 1,
        link: "https://late.test/l1",
      };
      // It waits, counted toward the budget of two, until the list is
      // listed to its budget; its site is refused meanwhile.
      yield* walk(c, "PL", pl, [[late]]);
      h.refusing.add("late.test");
      expect(yield* c.walk!.entries(items(2, 3), "c2", [], 0)).toBe("more");
      yield* c.end(listed("PL", pl));
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(linksOf(yield* h.entryTasks(key, id))).toEqual(["v2", "v3"]);
      expect(notice(r, "sites_refused")?.["params"]).toEqual({ count: 1, entryWord: "items" });
      expect(notice(r, "kept_first")).toBeUndefined();
    }),
);

it.effect(
  "a list's task reports a choice as changing now while an unended task under it would take it, at a Retry once none would, and its edit names the tasks that keep theirs",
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
      const pl = header("PL");
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", pl, [items(1, 2)]);
      const editable = (x: Rec, k: string) => x["resolved"][k]?.["editable"]?.["code"];
      // While it walks, the entries it added haven't fetched.
      expect(editable(yield* h.record(id), "quality.height")).toBe("changes_now");
      yield* c.end(listed("PL", pl));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const entries = (yield* h.entryTasks(r.key, id)).filter((t) => t.link !== linkOf("other"));
      for (const e of entries) expect((yield* h.record(e.id))["state"]["_tag"]).toBe("queued");
      // Its walk ended, but its entries' tasks have yet to fetch or deliver.
      const done = yield* h.record(id);
      expect(editable(done, "quality.height")).toBe("changes_now");
      expect(editable(done, "folder")).toBe("changes_now");
      const w = yield* h.write(id, { choices: { "quality.height": 480 } });
      expect(w.changed).toEqual([id]);
      expect(w.skipped).toEqual([]);
      expect((w.notices ?? []).map((n: Rec) => n["code"])).not.toContain("change_not_made");
      for (const e of entries)
        expect((yield* h.record(e.id))["resolved"]["quality.height"]).toMatchObject({
          value: 480,
          layer: "list",
          editable: { code: "changes_now" },
        });
      // The walk's choices are read again only at a Retry, and no entry's
      // task reads one.
      const wf = yield* h.write(id, { choices: { "filter.title": { excludes: ["x"] } } });
      expect(wf.skipped).toEqual([]);
      expect(editable(yield* h.record(id), "filter.title")).toBe("at_retry");
      const [first, second] = entries;
      // One entry has started its fetch, held: the other still takes the
      // change, and the report names only the one that keeps its value.
      yield* (yield* h.probeOf(first!.id)).end(itemProbed("v1"));
      const heard = h.hub.current();
      yield* h.until(first!.id, () => h.fetches.some((f) => f.step.task === first!.id));
      // The list's task, which says what its entries take, goes out again.
      const events = yield* Stream.runCollect(
        Stream.take((yield* h.hub.since(heard))!, h.hub.current() - heard),
      ).pipe(Effect.scoped);
      expect(
        [...events].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
      ).toContain(`task:${id}`);
      expect(editable(yield* h.record(id), "quality.height")).toBe("changes_now");
      const w2 = yield* h.write(id, { choices: { "quality.height": 360 } });
      expect(w2.skipped).toMatchObject([
        { code: "started", ids: [first!.id], path: ["patch", "choices", "quality.height"] },
      ]);
      expect((w2.notices ?? []).map((n: Rec) => n["code"])).not.toContain("change_not_made");
      // Once the other one has started too, nothing under it takes it.
      yield* (yield* h.probeOf(second!.id)).end(itemProbed("v2"));
      yield* h.until(second!.id, () => h.fetches.some((f) => f.step.task === second!.id));
      expect(editable(yield* h.record(id), "quality.height")).toBe("at_retry");
      // A fetch held in a cooldown before its first byte fixes nothing: its
      // entry takes the change again, and the list's record says so.
      const before = h.hub.current();
      yield* h.fetches
        .find((f) => f.step.task === first!.id)!
        .end({
          _tag: "hold",
          hold: {
            code: "cooldown",
            params: { site: SITE },
            since: 0,
            keys: [`cooldown:${SITE}`],
            startNow: false,
            tryNow: false,
          },
        });
      yield* h.until(
        id,
        (x) => x["resolved"]["quality.height"]?.["editable"]?.["code"] === "changes_now",
      );
      const later = yield* Stream.runCollect(
        Stream.take((yield* h.hub.since(before))!, h.hub.current() - before),
      ).pipe(Effect.scoped);
      expect(
        [...later].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
      ).toContain(`task:${id}`);
    }),
);

it.effect(
  "a list's task says a choice only a list's task reads changes now while one under it would take it, and a walk choice at a Retry once its walk screened a row, no item's task reading either",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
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
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 2, (n) => (n === 1 ? "sub" : "v2"))]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const editable = (x: Rec, k: string) => x["resolved"][k]?.["editable"]?.["code"];
      yield* h.write(id, { choices: { "filter.title": { excludes: ["x"] } } });
      // Both entries are unstarted items as far as anyone knows: no task
      // under it reads a walk's choices.
      expect(editable(yield* h.record(id), "filter.title")).toBe("at_retry");
      // One of them finds a list: its walk reads the filter, and it has
      // not walked yet.
      const sub = (yield* h.entryTasks(r.key, id)).find((t) => t.link === linkOf("sub"))!;
      const p = yield* h.probeOf(sub.id);
      yield* p.walk!.list({ site: SITE, id: "sub" }, header("sub"));
      // Its listing screened no row yet, so its walk read nothing and takes
      // the filter now; its own files are the one choice only a list's task
      // reads and none has started.
      const r2 = yield* h.record(id);
      expect([editable(r2, "filter.title"), editable(r2, "extras.listFiles")]).toEqual([
        "changes_now",
        "changes_now",
      ]);
      // An edit above it reaches it, and its walk reads that.
      yield* h.write(id, { choices: { "filter.title": { excludes: ["y"] } } });
      expect((yield* h.record(sub.id))["resolved"]["filter.title"]["value"]).toEqual({
        excludes: ["y"],
      });
      // Its first row screened, its walk reads the filter from then on.
      yield* p.walk!.entries([items(1, 1)[0]!], "c1", [], 0);
      expect(editable(yield* h.record(id), "filter.title")).toBe("at_retry");
      const w = yield* h.write(id, { choices: { "extras.listFiles": true } });
      expect(w.skipped).toEqual([]);
    }),
);

it.effect(
  "a list's task is not taken from by an entry whose own layer sets the choice, nor reports it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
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
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [items(1, 1)]);
      yield* c.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      const [entry] = (yield* h.entryTasks(r.key, id)).filter((t) => t.link !== linkOf("other"));
      const editable = (x: Rec, k: string) => x["resolved"][k]?.["editable"]?.["code"];
      expect(editable(yield* h.record(id), "quality.height")).toBe("changes_now");
      yield* h.write(entry!.id, { choices: { "quality.height": 240 } });
      // The only task under it sets the height itself: nothing takes it.
      expect(editable(yield* h.record(id), "quality.height")).toBe("at_retry");
      const w = yield* h.write(id, { choices: { "quality.height": 480 } });
      expect(w.skipped).toEqual([]);
      expect((yield* h.record(entry!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 240,
        layer: "task",
      });
    }),
);

it.effect(
  "an ended list's task applies its walk choices at a Retry whether it was answered or failed, cancelled or done, and keeps none fixed unanswered",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const choices = { howMany: 5, order: "reversed" };
      const editable = (x: Rec, k: string) => x["resolved"][k]?.["editable"]?.["code"];
      // Done and unanswered: its question was never asked.
      const a = yield* h.add(linkOf("PL"), { choices });
      const ca = yield* h.probeOf(a.id);
      yield* walk(ca, "PL", header("PL"), [items(1, 1)]);
      yield* ca.end(listed("PL", header("PL")));
      const done = yield* h.until(a.id, (x) => x["state"]["_tag"] === "done");
      expect([editable(done, "howMany"), editable(done, "order")]).toEqual([
        "at_retry",
        "at_retry",
      ]);
      // Failed at its probe, with no entries to take anything.
      const f = yield* h.add(linkOf("PM"), { choices });
      yield* (yield* h.probeOf(f.id)).end({
        _tag: "failed",
        failure: { code: "engine_error", params: { engine: "fake", output: "it failed" } },
      });
      const failed = yield* h.until(f.id, (x) => x["state"]["_tag"] === "failed");
      expect([editable(failed, "howMany"), editable(failed, "quality.height")]).toEqual([
        "at_retry",
        "at_retry",
      ]);
      // Cancelled with its question open, so it added no entry.
      const k = yield* h.add(linkOf("PN"), { choices: { ...choices, entries: "ask" } });
      const ck = yield* h.probeOf(k.id);
      yield* walk(ck, "PN", header("PN"), [items(1, 1)]);
      yield* ck.end(listed("PN", header("PN")));
      yield* openQuestion(h, k.id);
      yield* h.write(k.id, { want: "cancelled" });
      const cancelled = yield* h.until(k.id, (x) => x["state"]["_tag"] === "cancelled");
      expect([editable(cancelled, "howMany"), editable(cancelled, "quality.height")]).toEqual([
        "at_retry",
        "at_retry",
      ]);
    }),
);

it.effect(
  "an unended show's task past its probe, with its list files pending, says a choice changes now while its entry's task would take it, and at a Retry once none would",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "shows");
      const { id, key } = yield* h.add(linkOf("SH"), { choices: { libraryType: "shows", folder } });
      const c = yield* h.probeOf(id);
      const sh = header("SH", { kind: "show", title: "The Show" });
      yield* walk(c, "SH", sh, [items(1, 1)]);
      yield* c.end(listed("SH", sh));
      // Its NFO's step is under way.
      yield* h.until(id, () => h.made.length > 0);
      const [entry] = yield* h.entryTasks(key, id);
      const editable = (x: Rec, k: string) => x["resolved"][k]?.["editable"];
      let r = yield* h.record(id);
      expect(r["state"]["_tag"]).toBe("active");
      expect(editable(r, "folder")).toMatchObject({ code: "changes_now" });
      expect(editable(r, "quality.height")).toMatchObject({ code: "changes_now" });
      // No entry's task left to take it, and its probe ended: a choice only
      // an entry's task reads waits for a Retry.
      yield* h.write(entry!.id, { want: "cancelled" });
      yield* h.until(entry!.id, (x) => x["state"]["_tag"] === "cancelled");
      r = yield* h.record(id);
      expect(editable(r, "quality.height")).toMatchObject({ code: "at_retry" });
    }),
);

it.effect(
  "a done list's record reads the layers of one task under it, however many it holds that none has started",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const cost = (list: string, n: number) =>
        Effect.gen(function* () {
          const r = yield* h.tasks().add(
            {
              inputs: [
                { _tag: "link", url: linkOf(list) },
                { _tag: "link", url: linkOf(`${list}x`) },
              ],
            } as never,
            h.session,
          );
          if (r._tag !== "created") throw new Error("not created");
          const id = r.tasks[0]!.id;
          const c = yield* h.probeOf(id);
          yield* walk(c, list, header(list), [items(1, n, (i) => `${list}${i}`)]);
          yield* c.end(listed(list, header(list)));
          yield* h.until(id, (x) => x["state"]["_tag"] === "done");
          const before = h.layerReads.n;
          yield* h.record(id).pipe(Effect.provideService(CountsHere, true));
          return h.layerReads.n - before;
        });
      // The one record reads what a task under it reads from the list's
      // layer, and stops at the first that takes every choice.
      const few = yield* cost("PA", 2);
      expect(few).toBeGreaterThan(0);
      expect(yield* cost("PB", 20)).toBe(few);
    }),
);

it.effect(
  "an interactive list's task, its question open and no entry's task yet, says a choice changes now, since its answer adds the tasks that read it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const { id } = yield* h.add(linkOf("PL"), { choices: { "*": "ask" } });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
      yield* c.end(listed("PL", header("PL")));
      yield* openQuestion(h, id);
      const r = yield* h.record(id);
      expect(r["resolved"]["quality.height"]["editable"]).toMatchObject({ code: "changes_now" });
    }),
);

it("a list's task that is ended takes a walk choice now while a list's task under it has not walked, unless its answer fixed it", () => {
  const ctx = (answered: boolean, takes: ReadonlyArray<string>) =>
    ({
      steps: {},
      files: false,
      list: { answered, files: false, walked: false, takes: new Set(takes) },
    }) as never;
  expect(editabilityOf("done", "filter.title", ctx(false, ["filter.title"]))).toMatchObject({
    code: "changes_now",
  });
  expect(editabilityOf("done", "filter.title", ctx(false, []))).toMatchObject({
    code: "at_retry",
  });
  expect(editabilityOf("done", "entries", ctx(true, ["entries"]))).toMatchObject({
    code: "fixed",
    params: { why: "started" },
  });
});

// ARCHITECTURE.md, Tasks, "Whether a choice can still change is one rule".
it.effect(
  "an answered list's task keeps which entries, how many and the order fixed at a Retry, applies its other walk choices at one, and its entries take the rest now",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      // One input: the list's task's choices live on its add's layer.
      const { id, key } = yield* h.add(linkOf("PL"), {
        choices: {
          entries: "ask",
          howMany: 5,
          order: "reversed",
          "filter.title": { excludes: ["x"] },
        },
      });
      const c = yield* h.probeOf(id);
      const pl = header("PL");
      yield* walk(c, "PL", pl, [titled(1, 3)]);
      yield* c.end(listed("PL", pl));
      yield* send(h, answering(yield* openQuestion(h, id), {}));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect((yield* h.entryTasks(key, id)).length).toBe(3);
      const r = yield* h.record(id);
      const editable = (k: string) => r["resolved"][k]?.["editable"];
      for (const k of ["entries", "howMany", "order"])
        expect(editable(k)).toMatchObject({ code: "fixed", params: { why: "started" } });
      expect(editable("filter.title")).toMatchObject({ code: "at_retry" });
      expect(editable("quality.height")).toMatchObject({ code: "changes_now" });
    }),
);

it.effect(
  "a list's item record names the list's own folder for the library type and folder choice it was placed under, where its own files went",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "shows");
      const { id } = yield* h.add(linkOf("SH"), { choices: { libraryType: "shows", folder } });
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
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      // Where its NFO landed on disk: in the show's own folder.
      const nfos = (fs.readdirSync(folder, { recursive: true }) as Array<string>).filter(
        (f) => path.basename(f) === "tvshow.nfo",
      );
      expect(nfos).toHaveLength(1);
      const own = path.dirname(path.join(folder, nfos[0]!));
      expect(own).not.toBe(folder);
      const sho = strict(yield* h.tasks().entries.itemRecord({ site: SITE, id: "SH" }));
      expect(sho["list"]["folders"]).toEqual([{ libraryType: "shows", folder: own }]);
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

it.effect(
  "a show's task whose NFO was not made owns no files: with no entry's task to take the folder, it applies at a Retry",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      const folder = path.join(h.dir, "shows");
      const { id, key } = yield* h.add(linkOf("SH"), { choices: { libraryType: "shows", folder } });
      const c = yield* h.probeOf(id);
      const sh = header("SH", { kind: "show", title: "The Show" });
      yield* walk(c, "SH", sh, [items(1, 1)]);
      yield* c.end(listed("SH", sh));
      yield* h.until(id, () => h.made.length > 0);
      yield* h.made
        .find((m) => m.input.output === "list_nfo")!
        .end({
          _tag: "hold",
          hold: {
            code: "cooldown",
            params: { site: SITE },
            since: 0,
            keys: [`cooldown:${SITE}`],
            startNow: false,
            tryNow: false,
          },
        } as never);
      const r = yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(r["outputs"].map((o: Rec) => [o["part"], o["state"]])).toEqual([["nfo", "not_made"]]);
      const [entry] = yield* h.entryTasks(key, id);
      yield* h.write(entry!.id, { want: "cancelled" });
      yield* h.until(entry!.id, (x) => x["state"]["_tag"] === "cancelled");
      expect((yield* h.record(id))["resolved"]["folder"]["editable"]).toMatchObject({
        code: "at_retry",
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
  "an answer's profile for all of them is its kept entries' own: in a paste of two lists, the other list's task and entries and the add keep reading the add's profile",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("big", { "quality.height": 1080 });
      const { key, pl, pm } = yield* pasteOfTwo(h, { profile: "big" });
      yield* send(h, answering(yield* openQuestion(h, pl), { profile: "small" }));
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      const q = yield* openQuestion(h, pm);
      yield* send(h, answering(q, {}));
      yield* h.until(pm, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, key)).toEqual({
        PL: "add's",
        PM: "add's",
        a1: "small",
        a2: "small",
        a3: "small",
        b1: "add's",
        b2: "add's",
      });
      expect((yield* h.tasks().addRecord(key))?.["spec"]["profile"]).toBe("big");
    }),
);

it.effect(
  "an answer's profile for all of them is one that sets nothing, which the entries read in place of the add's profile, for all of them or for a row's: a row's profile wins over it, that one too",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      // The add's profile sets a height the plain one doesn't, so the user's defaults show apart from it.
      yield* h.profile("big", { "quality.height": 480 });
      const defaults = yield* pasteOfTwo(h, { profile: "big" });
      yield* send(h, answering(yield* openQuestion(h, defaults.pl), { profile: "plain" }));
      yield* h.until(defaults.pl, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, defaults.key)).toMatchObject({
        a1: "plain",
        a2: "plain",
        a3: "plain",
      });
      // A task's record says its own profile, and no profile of its own as nothing.
      const [a1] = (yield* h.entryTasks(defaults.key, defaults.pl)).filter((t) =>
        t.link.endsWith("/a1"),
      );
      expect((yield* h.record(a1!.id))["spec"]["profile"]).toBe("plain");
      expect((yield* h.record(a1!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "shipped",
      });
      // The list's other link, on the add's profile, still reads its 480.
      expect((yield* h.record(defaults.pm))["resolved"]["quality.height"]).toMatchObject({
        value: 480,
        layer: "profile",
      });
      expect((yield* h.record(defaults.pm))["spec"]["profile"]).toBeUndefined();

      // A row for the plain profile with no profile for all of them: the rest read the add's.
      const rowOnly = yield* pasteOfTwo(h, { profile: "big" });
      yield* send(
        h,
        answering(yield* openQuestion(h, rowOnly.pl), {
          profiles: [{ entries: [{ from: 2, to: 2 }], profile: "plain" }],
        }),
      );
      yield* h.until(rowOnly.pl, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, rowOnly.key)).toMatchObject({
        a1: "add's",
        a2: "plain",
        a3: "add's",
      });

      // A row wins over the profile for all of them.
      const both = yield* pasteOfTwo(h);
      yield* send(
        h,
        answering(yield* openQuestion(h, both.pl), {
          profile: "small",
          profiles: [
            { entries: [{ from: 2, to: 2 }], profile: "big" },
            { entries: [{ from: 3, to: 3 }], profile: "plain" },
          ],
        }),
      );
      yield* h.until(both.pl, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, both.key)).toMatchObject({ a1: "small", a2: "big", a3: "plain" });
    }),
);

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
  "an answer's profile for all of them changes only its own kept entries: when the list is walked again, as a subscription's check does, the add's profile stays, the entries it made keep theirs, and an entry the list gained reads the pick",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("big", { "quality.height": 1080 });
      const { id, key } = yield* h.add(linkOf("PL"), {
        profile: "big",
        choices: { entries: "ask" },
      });
      const c = yield* h.probeOf(id);
      yield* walk(c, "PL", header("PL"), [titled(1, 2)]);
      yield* c.end(listed("PL", header("PL")));
      yield* send(h, answering(yield* openQuestion(h, id), { profile: "small" }));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      yield* h.write(id, { retry: true });
      const again = yield* h.probeOf(id, undefined, 2);
      // The list gained v3 since.
      yield* walk(again, "PL", header("PL"), [titled(1, 3)]);
      yield* again.end(listed("PL", header("PL")));
      yield* h.until(id, (x) => x["state"]["_tag"] === "done");
      expect(yield* readsOf(h, key)).toEqual({
        PL: "add's",
        v1: "small",
        v2: "small",
        v3: "small",
      });
      expect((yield* h.tasks().addRecord(key))?.["spec"]["profile"]).toBe("big");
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

// A look-up is Interactive too, so a paste's Download of a playlist whose
// draft set a folder sends this Accept.
it.effect(
  'an Interactive list\'s answer asks no more of a choice the add set beside its `"*": "ask"`, such as its folder, left by an Accept or changed: the rows past the page ask nothing, and every entry takes the answer\'s folder',
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      for (const [answer, folder] of [
        [(q: Rec) => acting(q, "accept"), "/srv/mine"],
        [(q: Rec) => answering(q, {}, { folder: "/srv/other" }), "/srv/other"],
      ] as const) {
        const { id, key } = yield* h.add(linkOf("PL"), {
          choices: { "*": "ask", folder: "/srv/mine" },
        });
        const pl = header("PL", { total: 5 });
        const c = yield* h.probeOf(id);
        yield* walk(c, "PL", pl, [titled(1, 5)]);
        yield* c.end(listed("PL", pl));
        const q = yield* openQuestion(h, id);
        expect(
          (q["prompts"] as ReadonlyArray<Rec>).find((p) => p["choice"] === "folder")?.[
            "preselected"
          ],
        ).toBe("/srv/mine");
        yield* send(h, answer(q));
        // The walk lists on past the page, as the answer keeps every entry.
        const more = yield* h.probeOf(id);
        yield* walk(more, "PL", pl, [titled(1, 5)]);
        yield* more.end(listed("PL", pl));
        const after = yield* h.until(
          id,
          (x) =>
            x["state"]["_tag"] === "done" ||
            (x["state"]["question"] !== undefined &&
              x["state"]["question"]["pending"] === undefined),
        );
        expect(after["state"]["question"]?.["prompts"]).toBeUndefined();
        const entries = yield* h.entryTasks(key, id);
        expect(linksOf(entries)).toEqual(["v1", "v2", "v3", "v4", "v5"]);
        expect((yield* h.record(entries[4]!.id))["resolved"]["folder"]).toMatchObject({
          value: folder,
        });
      }
    }),
);

it.effect(
  "a draft answer's plan judges and counts every shown entry by the profile for all of them, as it does a row's: a profile that keeps what the add's leaves out keeps it, one that leaves out what the add's keeps leaves it out",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.loadLimit(3);
      yield* h.profile("no-v2", { "filter.title": { excludes: ["v2"] } });
      yield* h.profile("plain", { "quality.height": 360 });
      const open = (profile: string) =>
        Effect.gen(function* () {
          const { id } = yield* h.add(linkOf("PL"), { profile, choices: { entries: "ask" } });
          const c = yield* h.probeOf(id);
          yield* walk(c, "PL", header("PL"), [titled(1, 3)]);
          yield* c.end(listed("PL", header("PL")));
          return yield* openQuestion(h, id);
        });
      const verdicts = (s: Rec | undefined) =>
        ((s?.["entries"] ?? []) as ReadonlyArray<Rec>).map((e) => [
          (e["out"] as Rec | undefined)?.["code"],
        ]);
      const picky = yield* open("no-v2");
      const keeps = yield* screenedOf(h, answering(picky, { profile: "plain" }));
      expect(keeps?.["byProfile"]).toEqual([{ count: 3, known: true }]);
      expect(verdicts(keeps)).toEqual([[undefined], [undefined], [undefined]]);
      expect(keeps?.["preselected"]).toHaveLength(3);
      const plain = yield* open("plain");
      const leaves = yield* screenedOf(h, answering(plain, { profile: "no-v2" }));
      expect(leaves?.["byProfile"]).toEqual([{ count: 2, known: true }]);
      expect(verdicts(leaves)).toEqual([[undefined], ["filter"], [undefined]]);
      // A row's profile is a group after the rest, which is the first and names none.
      const row = yield* screenedOf(
        h,
        answering(picky, {
          profile: "plain",
          profiles: [{ entries: [{ from: 3, to: 3 }], profile: "plain" }],
        }),
      );
      expect(row?.["byProfile"]).toEqual([
        { count: 2, known: true },
        { profile: "plain", count: 1, known: true },
      ]);
      // A removed profile counts and judges nothing.
      const gone = yield* screenedOf(h, answering(plain, { profile: "no-such-profile" }));
      expect(gone?.["byProfile"]).toEqual([{ known: false, gone: true }]);
      expect((yield* send(h, answering(plain, { profile: "no-such-profile" }))).skipped).toEqual([
        expect.objectContaining({ code: "not_found" }),
      ]);
    }),
);

it.effect(
  "an answer's profile for all of them, one that sets nothing included, is a task's own that a later switch of its add's profile doesn't move",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("big", { "quality.height": 1080 });
      const { key, pl } = yield* pasteOfTwo(h, { profile: "big" });
      yield* send(h, answering(yield* openQuestion(h, pl), { profile: "small" }));
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      const [a1] = (yield* h.entryTasks(key, pl)).filter((t) => t.link.includes("/a"));
      expect((yield* h.record(a1!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 360,
        layer: "profile",
      });
      // The add on another profile: the entries keep theirs.
      yield* h.tasks().writeAdd(key, { profile: "builtin.720p" }, undefined, h.session, false);
      expect(yield* readsOf(h, key)).toMatchObject({ a1: "small", a2: "small" });
      expect((yield* h.record(a1!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 360,
        layer: "profile",
      });

      // A profile that sets nothing, answered under an add on a profile that sets a height: the same.
      const nulled = yield* pasteOfTwo(h, { profile: "small" });
      yield* send(h, answering(yield* openQuestion(h, nulled.pl), { profile: "plain" }));
      yield* h.until(nulled.pl, (x) => x["state"]["_tag"] === "done");
      yield* h
        .tasks()
        .writeAdd(nulled.key, { profile: "builtin.720p" }, undefined, h.session, false);
      expect(yield* readsOf(h, nulled.key)).toMatchObject({
        a1: "plain",
        a2: "plain",
        a3: "plain",
      });
      const [n1] = (yield* h.entryTasks(nulled.key, nulled.pl)).filter((t) =>
        t.link.endsWith("/a1"),
      );
      expect((yield* h.record(n1!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "shipped",
      });
    }),
);

// The height each of the tasks resolves, which says which profile it reads.
const heightsOf = (h: Effect.Success<typeof setup>, ids: ReadonlyArray<string>) =>
  Effect.forEach(ids, (id) =>
    Effect.map(h.record(id), (r) => r["resolved"]["quality.height"].value as number),
  );
// The tasks whose records changed since `since`, as `type:key`.
const heardSince = (h: Effect.Success<typeof setup>, since: number) =>
  Effect.map(
    Effect.flatMap(h.hub.since(since), (s) =>
      Stream.runCollect(Stream.take(s!, h.hub.current() - since)),
    ).pipe(Effect.scoped),
    (events) => [...events].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
  );
const actionCodes = (rec: Rec) => (rec["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
// A paste of two lists on `profile`, each answered as it asks, the entries of PL (a1, a2, a3) and
// PM (b1, b2) made.
const pasteAnswered = (h: Effect.Success<typeof setup>, add: Obj, pick: Obj = {}) =>
  Effect.gen(function* () {
    const { key, pl, pm } = yield* pasteOfTwo(h, add);
    yield* send(h, answering(yield* openQuestion(h, pl), pick));
    yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
    return { key, pl, pm };
  });

it.effect(
  "an entry's task reads the profile its list's task reads, never a copy of it: one made under a list with a profile of its own follows it, a profile given to the list later reaches the entries already made, their watchers hear, and the list's Follow hands them to its add's",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("mid", { "quality.height": 480 });
      yield* h.profile("big", { "quality.height": 1080 });
      const { key, pl, pm } = yield* pasteOfTwo(h, { profile: "big" });
      // The list has a profile of its own before its entries are made.
      yield* h.write(pl, { profile: "small" });
      yield* send(h, answering(yield* openQuestion(h, pl), {}));
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      const ids = (yield* h.entryTasks(key, pl))
        .filter((t) => t.link.includes("/a"))
        .map((t) => t.id);
      expect(ids).toHaveLength(3);
      expect(yield* heightsOf(h, ids)).toEqual([360, 360, 360]);
      // They hold no profile of their own, so none offers Follow.
      expect(yield* readsOf(h, key)).toMatchObject({ a1: "add's", a2: "add's", a3: "add's" });
      for (const id of ids)
        expect(actionCodes(yield* h.record(id))).not.toContain("follow_profile");

      const before = h.hub.current();
      yield* h.write(pl, { profile: "mid" });
      expect(yield* heightsOf(h, ids)).toEqual([480, 480, 480]);
      const heard = yield* heardSince(h, before);
      for (const id of ids) expect(heard).toContain(`task:${id}`);
      // The paste's other list is not reached.
      expect(heard).not.toContain(`task:${pm}`);

      yield* h.write(pl, { inheritProfile: true });
      expect(yield* heightsOf(h, ids)).toEqual([1080, 1080, 1080]);
    }),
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
  "an entry given a profile of its own by its list's answer, under an add on a profile that sets nothing, offers Follow it, which hands the entry back",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("mid", { "quality.height": 480 });
      const { key, pl } = yield* pasteAnswered(h, {}, { profile: "mid" });
      const a1 = (yield* h.entryTasks(key, pl)).find((t) => t.link.includes("/a1"))!.id;
      expect((yield* heightsOf(h, [a1]))[0]).toBe(480);
      const follow = (yield* h.record(a1))["actions"].find(
        (a: Rec) => a["code"] === "follow_profile",
      );
      expect(follow).toMatchObject({ params: { profile: "plain" } });
      expect((yield* send(h, itemOf(follow))).skipped).toEqual([]);
      expect((yield* h.record(a1))["spec"]["profile"]).toBeUndefined();
      expect((yield* heightsOf(h, [a1]))[0]).not.toBe(480);
    }),
);

it.effect(
  "an add's profile switch moves the entries that read the add's profile and leaves those that follow their list's, and a list's task removed leaves its entries on the profile they read through it",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("big", { "quality.height": 1080 });
      const { key, pl, pm } = yield* pasteOfTwo(h, { profile: "big" });
      yield* h.write(pl, { profile: "small" });
      for (const list of [pl, pm]) {
        yield* send(h, answering(yield* openQuestion(h, list), {}));
        yield* h.until(list, (x) => x["state"]["_tag"] === "done");
      }
      const idsOf = (list: string, of: string) =>
        Effect.map(h.entryTasks(key, list), (ts) =>
          ts.filter((t) => t.link.includes(of)).map((t) => t.id),
        );
      const a = yield* idsOf(pl, "/a");
      const b = yield* idsOf(pm, "/b");
      expect([...(yield* heightsOf(h, a)), ...(yield* heightsOf(h, b))]).toEqual([
        360, 360, 360, 1080, 1080,
      ]);

      yield* h.tasks().writeAdd(key, { profile: "builtin.720p" }, undefined, h.session, false);
      expect([...(yield* heightsOf(h, a)), ...(yield* heightsOf(h, b))]).toEqual([
        360, 360, 360, 720, 720,
      ]);

      // The list's task goes; its entries still read the profile it gave them.
      yield* h.write(pl, { remove: true });
      expect(yield* heightsOf(h, a)).toEqual([360, 360, 360]);
      expect((yield* h.record(a[0]!))["spec"]["profile"]).toBe("small");
    }),
);

it.effect(
  "a task given a profile of its own reads its add's again on Follow, which names it, alone or over a set, so a later change to the add's profile reaches it; and a task with none of its own is unchanged",
  () =>
    Effect.gen(function* () {
      const h = yield* setup;
      yield* h.profile("small", { "quality.height": 360 });
      yield* h.profile("big", { "quality.height": 1080 });
      const { key, pl } = yield* pasteOfTwo(h, { profile: "big" });
      yield* send(h, answering(yield* openQuestion(h, pl), { profile: "small" }));
      yield* h.until(pl, (x) => x["state"]["_tag"] === "done");
      const [a1, a2] = (yield* h.entryTasks(key, pl)).filter((t) => t.link.includes("/a"));
      expect(yield* readsOf(h, key)).toMatchObject({ a1: "small", a2: "small" });

      // The record offers it to a task with a profile of its own, as an action whose call it is.
      const actionsOf = (rec: Rec) => (rec["actions"] as ReadonlyArray<Rec>).map((a) => a["code"]);
      expect(actionsOf(yield* h.record(a1!.id))).toContain("follow_profile");
      expect(actionsOf(yield* h.record(pl))).not.toContain("follow_profile");

      // Alone it hands the task back to its add's profile, a2 keeping its own,
      // and watchers hear the task's record change.
      const follow = (yield* h.record(a1!.id))["actions"].find(
        (a: Rec) => a["code"] === "follow_profile",
      );
      // It names where it goes back to: the profile its add reads.
      expect(follow).toMatchObject({ params: { profile: "big" } });
      const heard = h.hub.current();
      expect((yield* send(h, itemOf(follow))).skipped).toEqual([]);
      const heardOf = (since: number) =>
        Effect.map(
          Effect.flatMap(h.hub.since(since), (s) =>
            Stream.runCollect(Stream.take(s!, h.hub.current() - since)),
          ).pipe(Effect.scoped),
          (events) =>
            [...events].map((e) => ("change" in e ? `${e.change.type}:${e.change.key}` : "")),
        );
      expect(yield* heardOf(heard)).toContain(`task:${a1!.id}`);
      expect(actionsOf(yield* h.record(a1!.id))).not.toContain("follow_profile");
      expect(yield* readsOf(h, key)).toMatchObject({ a1: "add's", a2: "small" });
      expect((yield* h.record(a1!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 1080,
        layer: "profile",
      });
      // The add's profile changes later: a1 follows it, a2 does not.
      yield* h.tasks().writeAdd(key, { profile: "builtin.720p" }, undefined, h.session, false);
      expect((yield* h.record(a1!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 720,
        layer: "profile",
      });
      expect((yield* h.record(a2!.id))["resolved"]["quality.height"]).toMatchObject({
        value: 360,
        layer: "profile",
      });

      // A profile written to a task is heard too.
      const before = h.hub.current();
      yield* h.write(a1!.id, { profile: "big" });
      expect(yield* heardOf(before)).toContain(`task:${a1!.id}`);
      yield* h.write(a1!.id, { inheritProfile: true });

      // Again, with none of its own, it changes nothing.
      expect(yield* h.write(a1!.id, { inheritProfile: true })).toMatchObject({
        changed: [],
        skipped: [],
      });

      // Over a set it hands back the tasks with one of their own only: a2, chosen with a1.
      const { actions } = yield* h.tasks().setActions({ ids: [a1!.id, a2!.id] });
      const set = actions.find((x: Rec) => x["code"] === "inherit_profile");
      expect(set).toMatchObject({ reach: { count: 1 } });
      expect((yield* send(h, itemOf(set!))).skipped).toEqual([]);
      expect(yield* readsOf(h, key)).toMatchObject({ a1: "add's", a2: "add's" });
    }),
);
