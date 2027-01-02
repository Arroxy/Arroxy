// Torrents as the daemon starts them: the one place that knows both what torrents
// ask for (`places.ts`, `program.ts`, `torrents.ts`) and where the core has it, in
// Host and Settings.  None of it is made while the area `torrents` is off.

import { NodeFileSystem } from "@effect/platform-node";
import * as path from "node:path";
import {
  Cause,
  Clock,
  Effect,
  Latch,
  Layer,
  Queue,
  RcRef,
  Schedule,
  Scope,
  Semaphore,
  Stream,
  SubscriptionRef,
} from "effect";
import type { SqlClient } from "effect/sql";
import type { torrentSettings } from "@arroxy/contract/torrents";
import { SwarmFailed, type SwarmProgram, type SwarmSettings, type Way } from "@arroxy/engine/swarm";
import { LIMITS } from "@arroxy/engine/torrentFile";
import { aria2Swarm } from "@arroxy/engine-aria2/swarm";
import type { Host } from "../host.ts";
import { makeAgents, readBody } from "../http.ts";
import type { Hub } from "../hub.ts";
import type { OwnedRecords } from "../owned.ts";
import { type Settings, shippedSettings, unsetSlots } from "../settings.ts";
import { SpawnScope } from "../spawner.ts";
import { now } from "../time.ts";
import type { FetchTorrent } from "./given.ts";
import { makePlaces, type Places } from "./places.ts";
import { makeProgram } from "./program.ts";
import { dropRemoved, makeCategories } from "./categories.ts";
import { makeCategoryRecords } from "./category-records.ts";
import { makeTorrentLog } from "./log.ts";
import { makeTorrentRecords, ruleOf, stateOf } from "./records.ts";
import { makeTorrents, type Torrents, type TorrentSettings } from "./torrents.ts";

/**
 * The first version of the program that holds libtorrent 2.1.3, which mends how
 * 2.1.1 reads and writes files and how it keeps to one connection: Arroxy's own
 * build, as no release of aria2-next has it yet (scripts/tools/pins.json).
 */
export const FIRST_SAFE: string | undefined = "3.1.5-2";
// Its release, and Arroxy's own build of it where it has a number too: `3.1.6-2`.
const numbers = (version: string) =>
  /^(\d+)\.(\d+)\.(\d+)(?:-(\d+))?$/
    .exec(version)
    ?.slice(1)
    .map((n) => Number(n ?? 0));
/** Whether `version` is `first` or later, a preview never; any is where none is named. */
export const isSafe = (version: string, first: string | undefined = FIRST_SAFE): boolean => {
  if (first === undefined) return true;
  const [a, b] = [numbers(version), numbers(first)];
  if (a === undefined || b === undefined) return false;
  const at = a.findIndex((n, i) => n !== b[i]);
  return at === -1 || a[at]! > b[at]!;
};

/**
 * Why torrents have no way out as things are set.  `proxy_kind`: the proxy isn't
 * SOCKS5, and past any other something would go around it.  `proxy_and_connection`:
 * a proxy is reached over any connection, so the two don't go together.
 * `unread`: what the person picked, or which proxy this computer uses, can't be read
 * now.
 */
export type NoWay = "proxy_kind" | "proxy_and_connection" | "unread";
type Value<K extends keyof typeof torrentSettings> = (typeof torrentSettings)[K] extends {
  readonly strict: { readonly Type: infer T };
}
  ? T
  : (typeof torrentSettings)[K] extends { readonly Type: infer T }
    ? T
    : never;
/** The way out, by what the person picked and the route everything else takes. */
export const wayOf = (
  connection: Value<"torrents.connection">,
  proxy: Value<"torrents.proxy">,
  route: { readonly _tag: "direct" } | { readonly _tag: "proxy"; readonly url: string },
): Way | NoWay => {
  const tied = connection._tag === "one_connection";
  if (proxy === "none" || route._tag === "direct")
    return tied ? { _tag: "only", connection: connection.name } : { _tag: "any" };
  if (route.url === "") return "unread";
  if (!/^socks5h?:\/\//i.test(route.url)) return "proxy_kind";
  return tied ? "proxy_and_connection" : { _tag: "socks5", url: route.url };
};
// One no rule of a computer's proxy names: torrents reach whoever there is.
const ANYWHERE = "https://torrents.invalid";

// In bytes a second: less than this hardly moves.
const SLOW = 10_000;
const TOOL = "aria2-next";
// How long a site has to give a whole torrent file.
const FETCH = "45 seconds";
// Beside what other apps download, as a download with no place of its own.
const USUAL_FOLDER = "downloads/Torrents";
// How often the way out is looked at while the program is open: nobody tells of a
// proxy this computer begins to use.
const LOOK_EVERY = "15 seconds";

export interface TorrentsStarted {
  readonly torrents: Torrents;
  /** As clients read and write them. */
  readonly records: OwnedRecords;
  readonly categories: OwnedRecords;
  /** How many torrents the setting `torrents.sharing` ends the sharing of as it becomes this; null: as Arroxy ships it. */
  readonly sharingEnds: (value: unknown) => Effect.Effect<number, unknown>;
  /** For what this kind of client gives. */
  readonly fetch: (client: string) => FetchTorrent;
  /** Why there is no way out now, if there is none. */
  readonly noWay: Effect.Effect<NoWay | undefined>;
  /**
   * Which download now (`running`), and how many with those that wait to or have their
   * files moved or read through, and those soon tried again by themselves; `awake`: the computer stays awake for any of them,
   * as the person set it.
   */
  readonly goesOn: () => {
    readonly running: ReadonlyArray<string>;
    readonly downloading: number;
    readonly awake: boolean;
  };
  /** A setting changed. */
  readonly settingsChanged: Effect.Effect<void>;
  /** The route did, or this computer's proxy. */
  readonly routeChanged: Effect.Effect<void>;
  /** A newer program was set up, or the one it waited for. */
  readonly toolReplaced: Effect.Effect<void>;
}

interface Core {
  readonly sql: SqlClient.SqlClient;
  readonly host: Host;
  readonly platform: NodeJS.Platform;
}
/** Where torrents' files lie, which the Library asks before there are torrents. */
export const torrentPlaces = ({ sql, host, platform }: Core): Places =>
  makePlaces({
    sql,
    files: host.files,
    trash: host.trash,
    follow: host.follow,
    barred: (at) => Effect.map(host.barred(at), (bar) => bar !== undefined),
    leaves: (id) =>
      Effect.map(
        sql<{ v1: string | null; v2: string | null }>`SELECT v1, v2 FROM torrents WHERE id = ${id}`,
        ([row]) =>
          row === undefined
            ? []
            : aria2Swarm.leaves({
                ...(row.v1 === null ? {} : { v1: row.v1 }),
                ...(row.v2 === null ? {} : { v2: row.v2 }),
              }),
      ),
    markDownloaded: (file) => Effect.asVoid(host.markDownloaded([file], "")),
    platform,
  });

/** They live as long as the scope, whose end each torrent's last bytes are written in. */
export const startTorrents = (
  core: Core & {
    readonly places: Places;
    readonly settings: Settings;
    readonly hub: Hub;
    readonly dataFolder: string;
    readonly app: { readonly name: string; readonly version: string };
    // Others, in a test.
    readonly program?: SwarmProgram;
    readonly firstSafe?: string;
  },
): Effect.Effect<TorrentsStarted, unknown, Scope.Scope> =>
  Effect.gen(function* () {
    const { sql, host, places, settings, hub, app, program: swarm = aria2Swarm } = core;
    const folder = path.join(core.dataFolder, "torrents");

    // ---- What the person set, read anew at each change.

    const valueOf = <K extends keyof typeof torrentSettings>(key: K) =>
      Effect.map(
        settings.read(key),
        (r) => (r.value ?? shippedSettings[key]) as Value<K> | undefined,
      );
    const picked = <K extends keyof typeof torrentSettings>(key: K) =>
      Effect.map(valueOf(key), (v) => v as Value<K>);
    const readTorrentSettings = Effect.gen(function* () {
      const sharing = yield* settings.read("slots.upload");
      return {
        downloading: yield* picked("torrents.downloading"),
        sharing: typeof sharing.value === "number" ? sharing.value : unsetSlots("upload"),
        slow: (yield* picked("torrents.slow_apart")) ? SLOW : 0,
        rule: ruleOf(yield* picked("torrents.sharing")),
        spare: yield* picked("torrents.spare"),
        dht: yield* picked("torrents.dht"),
        peerExchange: yield* picked("torrents.peer_exchange"),
        connections: yield* picked("torrents.connections_each"),
        uploads: yield* picked("torrents.uploads_each"),
      } satisfies TorrentSettings;
    });
    const readSwarmSettings = Effect.gen(function* () {
      const port = yield* settings.read("incoming_port");
      const down = yield* valueOf("torrents.down");
      const up = yield* valueOf("torrents.up");
      const address = yield* valueOf("torrents.told_address");
      const toldPort = yield* valueOf("torrents.told_port");
      return {
        port: (port.value ?? shippedSettings["incoming_port"]) as number,
        askRouter: yield* picked("torrents.ask_router"),
        transport: yield* picked("torrents.transport"),
        encryption: yield* picked("torrents.encryption"),
        anonymous: yield* picked("torrents.anonymous"),
        dht: yield* picked("torrents.dht"),
        peerExchange: yield* picked("torrents.peer_exchange"),
        homeNetwork: yield* picked("torrents.home_network"),
        connections: yield* picked("torrents.connections"),
        uploads: yield* picked("torrents.uploads"),
        ...(down === undefined ? {} : { down }),
        ...(up === undefined ? {} : { up }),
        countOverhead: yield* picked("torrents.count_overhead"),
        blocked: yield* picked("torrents.blocked"),
        blockTrackers: yield* picked("torrents.block_trackers"),
        ...(address === undefined && toldPort === undefined
          ? {}
          : {
              told: {
                ...(address === undefined ? {} : { address }),
                ...(toldPort === undefined ? {} : { port: toldPort }),
              },
            }),
      } satisfies SwarmSettings;
    });
    let ofTorrents = yield* readTorrentSettings;
    let ofSwarm: SwarmSettings = yield* readSwarmSettings;
    // Their part of the one limit for everything, while any downloads.
    let part: number | undefined;
    const withPart = (): SwarmSettings =>
      part === undefined ? ofSwarm : { ...ofSwarm, down: Math.min(part, ofSwarm.down ?? part) };
    const live = yield* SubscriptionRef.make<SwarmSettings>(ofSwarm);
    const tell = Effect.suspend(() => {
      const next = withPart();
      return JSON.stringify(next) === JSON.stringify(SubscriptionRef.getUnsafe(live))
        ? Effect.void
        : SubscriptionRef.set(live, next);
    });

    // ---- The way out.

    const wayNow: Effect.Effect<Way | NoWay> = Effect.gen(function* () {
      const proxy = yield* picked("torrents.proxy");
      return wayOf(
        yield* picked("torrents.connection"),
        proxy,
        proxy === "none" ? { _tag: "direct" } : yield* settings.routeTo(ANYWHERE),
      );
    }).pipe(Effect.catchCause(() => Effect.succeed("unread" as const)));
    // What the program that is open, or is being opened, was given: the one thing a
    // change is held against, since what was read before or after may differ.
    let opened: { readonly way: string; version?: string } | undefined;
    const looks = yield* Queue.sliding<void>(1);
    const look = Effect.asVoid(Queue.offer(looks, undefined));

    // ---- The program.

    // In the program's own scope, as is `tool`.
    const way = Effect.gen(function* () {
      const w = yield* wayNow;
      if (typeof w === "string") return yield* new SwarmFailed({ why: "way", raw: w });
      const mine = { way: JSON.stringify(w) };
      opened = mine;
      // What changed since it was read.
      yield* look;
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          if (opened === mine) opened = undefined;
        }),
      );
      yield* Effect.forkScoped(Effect.forever(Effect.andThen(Effect.sleep(LOOK_EVERY), look)));
      return w;
    });
    const moved = yield* Latch.make(false);
    // While it is being set up a torrent waits for it, which is no failure.  Setting it
    // up ends, one way or the other.
    const tool = Effect.gen(function* () {
      for (;;) {
        yield* moved.close;
        const r = yield* host.ensureTool(TOOL, yield* now, undefined, { outsideSteps: true });
        if (r._tag === "ready") {
          if (!isSafe(r.ref.version, core.firstSafe))
            return yield* new SwarmFailed({ why: "tool", raw: "too old" });
          yield* host.inUse([r.ref]);
          if (opened !== undefined) opened.version = r.ref.version;
          return r.ref;
        }
        const code = r._tag === "failed" ? r.failure.code : r.hold.code;
        if (code !== "tool_setup") return yield* new SwarmFailed({ why: "tool", raw: code });
        yield* Effect.timeoutOption(moved.await, "30 seconds");
      }
    });
    const program = yield* makeProgram({
      program: swarm,
      tool,
      folder,
      way,
      settings: {
        get: SubscriptionRef.get(live),
        changes: SubscriptionRef.changes(live),
      },
      app,
    }).pipe(
      Effect.provide(Layer.merge(host.spawner, NodeFileSystem.layer)),
      Effect.provideService(SpawnScope, "torrents"),
    );

    // ---- The one speed limit.

    // Made below: one may begin to download before that is over.
    let torrents: Torrents | undefined;
    // Torrents are one more that downloads, whichever of them do, and say together
    // what they use.
    const sharer = yield* RcRef.make({
      acquire: Effect.gen(function* () {
        const share = yield* Effect.acquireRelease(host.joinShares, (s) => s.leave);
        yield* Effect.addFinalizer(() =>
          Effect.suspend(() => {
            part = undefined;
            return tell;
          }),
        );
        const take = (rate: number | undefined) =>
          Effect.suspend(() => {
            part = rate;
            return tell;
          });
        yield* take(yield* share.rate.get);
        yield* Effect.forkScoped(Stream.runForEach(share.rate.changes, take));
        let at = yield* Clock.currentTimeMillis;
        yield* Effect.forkScoped(
          Effect.repeat(
            Effect.gen(function* () {
              const then = at;
              at = yield* Clock.currentTimeMillis;
              const bytes = Math.round(
                ((torrents?.speed().down ?? 0) * Math.max(0, at - then)) / 1000,
              );
              // Always more to fetch, so more is taken where there is more.
              yield* share.used({ bytes, waited: true });
            }),
            Schedule.spaced("1 second"),
          ),
        );
      }),
    });

    // What the queue's record says of them, told as it changes.
    const turns = yield* Queue.sliding<void>(1);
    let awake = { downloading: true, sharing: false };
    const readAwake = Effect.gen(function* () {
      awake = {
        downloading: yield* picked("torrents.awake_downloading"),
        sharing: yield* picked("torrents.awake_sharing"),
      };
    });
    yield* readAwake;
    const goesOn = () => {
      const c = torrents?.counts() ?? { downloading: [], waiting: 0, due: 0, sharing: 0, busy: 0 };
      return {
        running: c.downloading,
        downloading: c.downloading.length + c.waiting + c.due + c.busy,
        awake:
          (awake.downloading && c.downloading.length + c.busy > 0) ||
          (awake.sharing && c.sharing > 0),
      };
    };

    yield* dropRemoved(sql);
    const log = yield* makeTorrentLog({
      sql,
      now,
      stands: (id) =>
        Effect.suspend(() => torrents?.get(id) ?? Effect.succeed(undefined)).pipe(
          Effect.map((t) => {
            if (t === undefined || t.glance) return undefined;
            const { state, needs } = stateOf(t, torrents!.now(id));
            return { state, ...(needs === undefined ? {} : { need: needs.code }) };
          }),
        ),
    });
    const made = yield* makeTorrents({
      sql,
      places,
      program,
      forget: (id) => Effect.provide(swarm.forget(folder, id), NodeFileSystem.layer),
      settings: Effect.sync(() => ofTorrents),
      waitsForTerms: host.waitsForTerms,
      room: (at, need, largest) =>
        Effect.gen(function* () {
          const s = yield* host.folderState(at, yield* now, need, largest);
          switch (s._tag) {
            case "ready":
              return {
                _tag: "ready",
                volume: s.volume,
                ...(s.free === undefined ? {} : { free: s.free }),
              };
            case "hold":
              return { _tag: "held", state: s.state };
            case "failed":
              return { _tag: "failed", path: s.path };
          }
        }),
      barred: (at) => Effect.map(host.barred(at), (bar) => bar !== undefined),
      // Strangers sent them, and no page has a link to them.
      markDownloaded: (files) => Effect.asVoid(host.markDownloaded(files, "")),
      fetching: RcRef.get(sharer),
      told: (id, progress) =>
        Effect.andThen(
          hub.publish({ type: "torrent", key: id, ...(progress === true ? { progress } : {}) }),
          progress === true
            ? Effect.void
            : Effect.andThen(log.changed(id), Effect.asVoid(Queue.offer(turns, undefined))),
        ),
    });

    torrents = made;
    const categories = makeCategories({
      sql,
      torrents: made,
      barred: (at) => Effect.map(host.barred(at), (bar) => bar !== undefined),
      real: (at) => Effect.orElseSucceed(host.files.realpath(at), () => at),
      told: (id) => hub.publish({ type: "torrent_category", key: id }),
    });
    let said = JSON.stringify(goesOn());
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.gen(function* () {
          yield* Queue.take(turns);
          // A change is told before what runs has followed it.
          yield* Effect.sleep("300 millis");
          const next = JSON.stringify(goesOn());
          if (next === said) return;
          said = next;
          yield* hub.publish({ type: "queue", key: "" });
        }),
      ),
    );

    // What the person set, taken up; `missed` while that couldn't be read.
    let missed = false;
    const settling = Semaphore.makeUnsafe(1);
    const takeUp = Effect.gen(function* () {
      missed = true;
      ofTorrents = yield* readTorrentSettings;
      ofSwarm = yield* readSwarmSettings;
      yield* readAwake;
      missed = false;
      yield* Queue.offer(turns, undefined);
      yield* tell;
      yield* made.settingsChanged;
    }).pipe(settling.withPermits(1));
    // Ends what goes another way than it should now, or by a program a newer one has
    // replaced: it may run for months, and a newer one mends what the older had.  One
    // at a time, beside whoever changed something, since each torrent is ended well.
    // `opened` is cleared by the program's own end, so what couldn't be ended is tried
    // again at the next look.
    let seen = JSON.stringify(yield* wayNow);
    const followed = Effect.gen(function* () {
      const next = JSON.stringify(yield* wayNow);
      // Those that had no way out needn't wait for their next try.
      const moves = opened === undefined ? next !== seen : opened.way !== next;
      seen = next;
      if (moves) yield* made.wayChanged;
      else if (opened?.version !== undefined) {
        const newest = yield* host.versionSetUp(TOOL);
        if (newest !== undefined && opened?.version !== undefined && newest !== opened.version)
          yield* made.wayChanged;
      }
      // One that can't be read still holds up no way that is picked meanwhile.
      if (missed) yield* Effect.ignoreCause(takeUp, { log: true });
    });
    yield* Effect.forkScoped(
      Effect.forever(
        Effect.andThen(
          Queue.take(looks),
          // Nothing else would follow a change once this had ended.
          Effect.catchCause(followed, (cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.failCause(cause)
              : Effect.gen(function* () {
                  yield* Effect.logWarning("torrents couldn't follow a change yet", cause);
                  yield* Effect.raceFirst(Effect.sleep("5 seconds"), Queue.take(looks));
                  yield* look;
                }),
          ),
        ),
      ),
    );
    // A torrent file is fetched as any page is, whatever way torrents go.
    const agents = yield* Effect.acquireRelease(
      Effect.sync(() =>
        makeAgents((url) => Effect.orElseSucceed(settings.routeTo(url), () => undefined)),
      ),
      (a) => a.close,
    );
    const fetch =
      (client: string): FetchTorrent =>
      (url) =>
        Effect.flatMap(now, (at): ReturnType<FetchTorrent> =>
          host.waitsForTerms(client, at)
            ? Effect.succeed("terms" as const)
            : Effect.flatMap(agents.request(url), (res) => readBody(res, LIMITS.bytes)).pipe(
                Effect.timeout(FETCH),
                Effect.orElseSucceed(() => "nothing" as const),
              ),
        );
    return {
      torrents: made,
      fetch,
      records: makeTorrentRecords({
        torrents: made,
        folder: Effect.flatMap(valueOf("torrents.folder"), (f) => host.folderAt(f ?? USUAL_FOLDER)),
        folderAt: host.folderAt,
        createNew: host.files.createNew,
        open: host.open,
        log: log.of,
        isAway: (at) =>
          Effect.map(
            Effect.flatMap(now, (t) => host.folderState(at, t, 0, 0)),
            (s) => s._tag === "hold" && s.state === "offline",
          ),
        barred: (at) => Effect.map(host.barred(at), (bar) => bar !== undefined),
        categories,
        categoryMoves: picked("torrents.category_moves"),
        added: Effect.all({
          paused: picked("torrents.add_paused"),
          front: picked("torrents.add_front"),
          superSeed: picked("torrents.add_super_seed"),
        }),
        termsUnread: (client) => Effect.map(now, (at) => host.waitsForTerms(client, at)),
      }),
      categories: makeCategoryRecords({
        categories,
        ending: made.ending,
        folderAt: host.folderAt,
      }),
      sharingEnds: (value) => {
        const next = ruleOf(
          (value ?? shippedSettings["torrents.sharing"]) as Value<"torrents.sharing">,
        );
        return made.ending((t) => t.rule ?? t.category?.rule ?? next);
      },
      goesOn,
      noWay: Effect.map(wayNow, (w) => (typeof w === "string" ? w : undefined)),
      // The way first, and by itself: nothing that goes wrong after may keep the old one.
      settingsChanged: Effect.andThen(look, Effect.ignoreCause(takeUp, { log: true })),
      routeChanged: look,
      toolReplaced: Effect.all([moved.open, look, made.wake], { discard: true }),
    };
  });
