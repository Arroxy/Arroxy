// The daemon: one per data folder, which owns its lock, says where it
// listens in the discovery file, serves the handshake in every state and,
// once its database is open, the contract.  It never exits by itself:
// `stop`, SIGTERM or SIGINT drain it (ARCHITECTURE.md, Daemon, "Lifetime").

import * as os from "node:os";
import * as path from "node:path";
import * as net from "node:net";
import { type Duplex, duplexPair } from "node:stream";
import { NodeSocket } from "@effect/platform-node";
import {
  Cause,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Latch,
  Logger,
  Option,
  Schedule,
  type Schema,
  Scope,
  Stream,
  Queue,
} from "effect";
import { NetAddress } from "effect/net";
import { RpcServer } from "effect/rpc";
import { SocketServer } from "effect/socket";
import { CONTRACT_VERSION, Contract, serialization } from "@arroxy/contract/calls";
import {
  APP_VERSION,
  DAEMON_EXIT,
  RENDERER_ORIGIN,
  startSeconds,
} from "@arroxy/contract/handshake";
import { encodeFrame, randomToken } from "@arroxy/contract/proof";
import { offInRelease, partsOff } from "@arroxy/contract/areas";
import { failureOf, type Failure, reasonOf } from "./boot.ts";
import { dataFolderFiles as files } from "./files.ts";
import { openDatabase } from "./db.ts";
import { randomId } from "./ids.ts";
import { makeDispatcher } from "./dispatcher.ts";
import { isRefusal, makeFront, type Front } from "./front.ts";
import { makeFullDisk } from "./full-disk.ts";
import { english } from "./english.ts";
import { notices, refusals } from "@arroxy/contract/codes";
import { type DaemonState, handshake } from "./handshake.ts";
import {
  homes,
  type HostMachine,
  type HostOptions,
  makeHost,
  mountsKey,
  placesOffered,
  onShare,
} from "./host.ts";
import { itemKeyOf, makeHub } from "./hub.ts";
import { exploreWasOff, findOldArroxy, oldArroxyQuestion, oldStyle } from "./old-arroxy.ts";
import { oldDownloads } from "./old-downloads.ts";
import { makeOldFiles } from "./old-files.ts";
import { makeParts, type Parts } from "./parts.ts";
import { itemOfTag, makeOwnFolders, type OwnFolders } from "./own-folders.ts";
import { makeFolderCourses } from "./folder-courses.ts";
import { makeOwnPictures } from "./own-pictures.ts";
import { makePictureCache } from "./picture-cache.ts";
import { oldLook } from "./old-look.ts";
import { goBackSteps } from "./go-back.ts";
import { serversOf } from "./servers.ts";
import { ownFolders } from "./start-places.ts";
import type { NotesData } from "./release-notes.ts";
import { madeByArroxy, makeLibrary, mayHaveMadeProgramIn, OWN_SITE } from "./library.ts";
import { inRuns, lengthOf, LONGEST, TOO_LARGE } from "./messages.ts";
import { isLoopbackHost, listenLoopback, type Loopback } from "./loopback.ts";
import { makePlayback } from "./playback.ts";
import { captionFetcher, makePlaying, type Playing } from "./playing.ts";
import { endpointFor, removeDiscovery, removeEndpoint, writeDiscovery } from "./process.ts";
import { checkout, isUserDataFolder } from "@arroxy/os/dataFolder";
import {
  appFolder,
  appMenuUnsupported,
  browsersUnsupported,
  type Install,
  loginUnsupported,
  thisInstall,
} from "@arroxy/os/installKind";
import { thisFlatpak } from "@arroxy/os/flatpak";
import { runsTranslated } from "@arroxy/os/translated";
import { inertOpener } from "@arroxy/os/opening";
import { isFull, takeLock } from "@arroxy/os/lock";
import { readOsRegion } from "@arroxy/os/region";
import { makeErase } from "./erase.ts";
import { TERMS_VARIABLE, UNDERSTOOD } from "./terms.ts";
import { makeSettings } from "./settings.ts";
import { makeSizedLog } from "./sizedLog.ts";
import { makeVotes } from "./votes.ts";
import { readBuiltIn, toolKey } from "./tools.ts";
import { makeMedia, type Media } from "./media.ts";
import { oldSignIns } from "./old-sign-ins.ts";
import { makeSignIns, siteOfSignInKey } from "./signins.ts";
import { makeSpending } from "./spending.ts";
import {
  browserLook,
  browserReader,
  makeSites,
  siteKeysOf,
  profileSiteOfWord,
  siteRules,
  type Sites,
} from "./sites.ts";
import { makeStampClock } from "./clock.ts";
import { makeLog } from "./log.ts";
import { machineEnv, makeTasks, type Session, unansweredHolds } from "./tasks.ts";
import { now, rfc3339 } from "./time.ts";
import { cachedComputerProxy } from "./computerProxy.ts";
import { type ExtensionOffer, extensionOffer, lookForBrowsers } from "./extensionOffer.ts";
import { inAccountHome, readSystemProxy, type SystemProxy } from "@arroxy/os/systemProxy";
import { installChannel } from "./reports.ts";
import type { Bot } from "./telegram.ts";
import { installUpdateFile, makeUpdateCheck } from "./update.ts";
import type { Dispatcher } from "./dispatcher.ts";

// One JSON line per lifecycle event, for whatever runs the daemon, and
// nothing else on stdout: its log lines go elsewhere (`logged`).  Each names
// the daemon's process, since every start on a folder adds to one log, and its
// time, so a log shows where a slow start or stop spent it.  A
// reader that went away never takes the daemon with it.
process.stdout.on("error", () => {});
const log = (event: string, fields: object = {}) =>
  Effect.map(now, (at) =>
    process.stdout.write(
      `${JSON.stringify({ event, ...fields, at: rfc3339(at), pid: process.pid })}\n`,
    ),
  );

// How many connections still proving themselves each listener holds at once;
// one more is closed.  Counted apart, so however many wait on the loopback
// WebSocket, the private socket lets the CLI, the MCP adapter and the shell in.
const MAX_PROVING = 16;

// How long a stop waits for its sessions to be told.
const TELL = "1 second";
// How long a stop waits for each log's last lines to be written.
const WRITE_OUT = "1 second";

// What the hello reports and the session gate reads (handshake.ts): only
// a ready daemon holds a core to serve sessions with.
type State =
  | Exclude<DaemonState, { readonly code: "ready" }>
  | { readonly code: "ready"; readonly front: Front; readonly device: string };

// One connection's rpc server, on the socket the handshake handed over.
// Its packing of replies is part of the contract version (rpc.test.ts pins
// its bytes).
export type RpcFront = Pick<Front, "call" | "watch">;
// effect/rpc sends a stream's next message only once the client acked the
// last, so a watch is fed through a queue of this many events: each message
// carries all the watch made while the last one waited, however the front's
// stream chunks them, and a burst of N events costs ceil(N / WATCH_BATCH)
// round trips rather than N, more only where the events are too large for one
// message (messages.ts).  It also bounds what a stalled client holds in the
// daemon.
const WATCH_BATCH = 256;

/**
 * The watches open on every session, for a stop to wait on.  A watch
 * whose stream ended is open until its client acked the last message it was
 * sent, since effect/rpc ends it only at the ack it waits on after each one.
 */
export const makeWatches = () => {
  let open = 0;
  const none = Latch.makeUnsafe(true);
  return {
    // Marks a watch open for the scope it is served in.
    serving: Effect.acquireRelease(
      Effect.sync(() => {
        if (open++ === 0) none.closeUnsafe();
      }),
      () =>
        Effect.sync(() => {
          if (--open === 0) none.openUnsafe();
        }),
    ),
    // Waits until no watch is open.
    ended: none.await,
  };
};
export type Watches = ReturnType<typeof makeWatches>;

export const serveRpc = (conn: Duplex, front: RpcFront, session: Session, watches: Watches) => {
  const socketServer = SocketServer.SocketServer.of({
    address: NetAddress.unixPathAddress("session"),
    run: (handler) =>
      Effect.gen(function* () {
        const socket = yield* NodeSocket.fromDuplex(Effect.succeed(conn));
        yield* handler(socket);
        return yield* Effect.never;
      }).pipe(Effect.scoped) as never,
  });
  type Answer = Schema.Json;
  type Refused = { readonly [k: string]: Schema.Json };
  const writes: ReadonlySet<string> = new Set(["add", "edit", "remove"]);
  // A write the full disk refused is a refusal a person can act on.  A read may
  // meet one too, for its temporary files, and fails as before, since a client
  // ends a watch that is refused and starts one that failed again.  Any other
  // failure that names no refusal is the core's bug, such as a database
  // read that fails: it can't cross the wire as the call's error, which only
  // JSON crosses, so the daemon logs it whole and the call ends in a defect
  // that says why in a line, its deepest cause's, since the outer ones say only
  // that a statement failed (no stack, which holds the daemon's paths), which
  // the server answers to that call alone.
  const unmapped = (what: string, cause: Cause.Cause<unknown>) => {
    let e = Cause.squash(cause);
    while (e instanceof Error && e.cause instanceof Error) e = e.cause;
    const why = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
    return Effect.andThen(
      Effect.logError(`call_failed: ${what}`, cause),
      writes.has(what) && isFull(e)
        ? Effect.fail({ _tag: "disk_full", message: english(refusals.disk_full) })
        : Effect.die(new Error(why)),
    );
  };
  const named = (cause: Cause.Cause<unknown>) => {
    const error = Cause.findErrorOption(cause);
    return (error._tag === "Some" && isRefusal(error.value)) || Cause.hasInterruptsOnly(cause);
  };
  const handlers = Contract.toLayer({
    call: ({ method, payload }) =>
      (front.call(method, payload, session) as Effect.Effect<Answer, Refused>).pipe(
        // An answer with no pages, such as a plan of thousands of links, may
        // still pass what a client can read: only its own call fails.  A
        // write is done by then, so it says so.
        Effect.tap((answer) =>
          lengthOf(answer) <= LONGEST
            ? Effect.void
            : Effect.die(
                new Error(
                  writes.has(method) &&
                    (payload as { readonly dryRun?: unknown } | null)?.dryRun !== true
                    ? "This was carried out, but the report of it is too large to send"
                    : TOO_LARGE,
                ),
              ),
        ),
        Effect.tapError((refusal) =>
          lengthOf(refusal) <= LONGEST
            ? Effect.void
            : Effect.die(new Error("This was refused, for more reasons than can be sent")),
        ),
        Effect.catchCause((cause) =>
          named(cause) ? Effect.failCause(cause) : unmapped(method, cause),
        ),
      ),
    watch: ({ payload }) =>
      Stream.unwrap(
        Effect.as(
          watches.serving,
          (front.watch(payload, session) as Stream.Stream<Answer, Refused>).pipe(
            Stream.catchCause((cause) =>
              named(cause) ? Stream.failCause(cause) : Stream.fromEffect(unmapped("watch", cause)),
            ),
            Stream.buffer({ capacity: WATCH_BATCH }),
            Stream.mapArray((events) => inRuns(events as [Answer, ...Array<Answer>])),
            Stream.flattenArray,
          ),
        ),
      ),
  });
  return RpcServer.make(Contract, { disableFatalDefects: true }).pipe(
    Effect.provide(handlers),
    Effect.provide(RpcServer.layerProtocolSocketServer),
    Effect.provide(serialization),
    Effect.provideService(SocketServer.SocketServer, socketServer),
  );
};

// Where the manifest this build ships comes from: a folder holding
// `manifest.json`, its detached signature `manifest.json.sig` and the public key
// `manifest.pub` (PEM); the list names the hosts newer lists come from.
// A release build carries its own; the dev config and tests pass
// theirs.  Without one the daemon has no tools, and only Arroxy's own
// downloaders run.
export interface ToolsSource {
  readonly folder: string;
}

// `machine`: a mount table, or folders where drives mount beside the
// OS's own, that a test sets in place of what the OS says, the install's
// `app-update.yml` (update.ts) in place of the one beside the runtime, and
// which package the install is in place of this process's, where usage
// reports go, which the daemon's flags name, and old Arroxy's folders,
// where a database this start creates imports its settings from, and
// `script`, the file the daemon runs from, which it checks is still there
// when a client meets it; none checks nothing.
export const runDaemon = (
  dataFolder: string,
  toolsSource?: ToolsSource,
  machine: Pick<
    HostOptions,
    "mounts" | "mountParents" | "reports" | "feedback" | "region" | "proxyApps"
  > & {
    readonly appUpdate?: string;
    readonly install?: Install;
    // Whether that install's Mac bundle carries a Developer ID signature, in
    // place of `codesign`'s answer, as `--install` says for a dev core.
    readonly signed?: boolean;
    // For a test's daemon: `false` looks for none of the user's own
    // tools, a search looks only where it says (Host's `search`).
    readonly toolSearch?: HostMachine["search"];
    // A test's daemon: this computer's proxy, in place of what the OS says.
    readonly systemProxy?: () => Promise<SystemProxy>;
    // A dev or test core: Arroxy's fixture site is one of its sites
    // (`siteRules`), as the black-box suite and the dev scenarios run it.
    readonly fixtureSite?: boolean;
    // A test's daemon: the bytes free on the data folder's disk, in place of
    // what the OS says.
    readonly diskRoom?: Effect.Effect<number>;
    // A dev or test core: every area on, as the dev scenarios and the
    // suites run it, where a user's core turns `offInRelease` off
    // (areas.ts).
    readonly allAreas?: boolean;
    readonly oldArroxy?: ReadonlyArray<string>;
    // A test core on which Start at login applies, as it does for a user's
    // packaged app on their own data folder, which a checkout's core and a
    // test's data folder never are.
    readonly loginApplies?: boolean;
    // A test core of an installed app whose browser extension is in the
    // stores, beside these browsers: no store's page and no browser of the
    // machine's is then looked at.
    readonly extension?: NonNullable<ExtensionOffer>;
    // A test core's release notes in place of the ones the build ships.
    readonly notes?: NotesData;
    // What whoever runs this core as a server may set to say, once and for every
    // client, that they have read what Arroxy is for (`TERMS_VARIABLE`).
    readonly terms?: string;
    readonly script?: string;
    // What speaks in the person's Telegram chat, a client the core starts
    // itself (telegram.ts), so whoever starts the core brings it.
    readonly bot?: Bot;
    // Whether the core's own log lines go to a file of their own (`logged`).
    readonly ownLog?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    // A start that fails before it listens says why and exits.
    const failed = (f: Failure, cause?: unknown) =>
      Effect.as(
        log("failed", {
          reason: reasonOf(f),
          ...(cause === undefined ? {} : { error: String(cause) }),
        }),
        DAEMON_EXIT.bootFailed,
      );
    // Every step before listening works in the data folder.
    const refused = (cause: unknown, database = path.join(dataFolder, "arroxy.db")) =>
      failed(failureOf([cause], dataFolder, database, true), cause);
    // Before the folder is made or the lock taken, whose file locks a share
    // may not keep.
    const {
      appUpdate,
      install: given,
      signed,
      toolSearch,
      systemProxy = inAccountHome() ? readSystemProxy : undefined,
      fixtureSite,
      diskRoom,
      allAreas,
      oldArroxy,
      loginApplies,
      extension: extensionGiven,
      terms: termsSaid,
      script,
      bot,
      ownLog: _ownLog,
      ...osMounts
    } = machine;
    const areasOff = allAreas === true ? [] : offInRelease;
    const offParts = partsOff(areasOff);
    // Which package the install is, which says how it updates and,
    // unless the daemon's flags say, how it came, for usage reports.
    const install = given ?? thisInstall();
    // Why the app beside this core can't apply Start at login, as the app
    // works it out itself; none for a built core no package holds,
    // such as a server's, which can't tell whether an app runs beside it.
    const packaged = checkout === undefined;
    // A built core no package holds can't tell whether a login can start
    // an app beside it, so first start never asks.
    const unknown = loginApplies !== true && packaged && install.kind === "none";
    const unsupported =
      loginApplies === true || unknown
        ? undefined
        : loginUnsupported({ packaged, ownDataFolder: isUserDataFolder(dataFolder), install });
    const login =
      unsupported !== undefined
        ? { loginUnsupported: unsupported }
        : unknown
          ? { loginUnknown: true as const }
          : {};
    // Why the app beside this core adds no app-menu entry of its own.
    const appMenu = appMenuUnsupported({
      ownDataFolder: isUserDataFolder(dataFolder),
      install,
    });
    const browsers = browsersUnsupported({
      packaged: packaged || extensionGiven !== undefined,
      serverCore: unknown,
      ownDataFolder: isUserDataFolder(dataFolder) || extensionGiven !== undefined,
      install,
    });
    // Inside the Flatpak, what its sandbox shares, which a browser read
    // needs.
    const flatpak = install.kind === "flatpak" ? thisFlatpak(process.env, os.homedir()) : undefined;
    const channel = installChannel(osMounts.reports?.channel, install);
    const reports =
      osMounts.reports === undefined
        ? undefined
        : { ...osMounts.reports, ...(channel === undefined ? {} : { channel }) };
    if (yield* onShare(dataFolder, osMounts.mounts))
      return yield* failed({ code: "network_filesystem", params: { path: dataFolder } });
    // Only this user may read the data folder: it holds the token and the sign-ins.
    const made = yield* Effect.result(
      Effect.gen(function* () {
        yield* files.mkdir(dataFolder, 0o700);
        if (process.platform === "win32") return true;
        const st = yield* files.stat(dataFolder);
        if (st === undefined) return yield* Effect.fail(new Error(`${dataFolder} isn't there`));
        if (st.uid !== process.getuid?.()) return false;
        if ((st.mode & 0o077) !== 0) yield* files.chmod(dataFolder, 0o700);
        return true;
      }),
    );
    if (made._tag === "Failure") return yield* refused(made.failure);
    if (!made.success)
      return yield* failed(
        { code: "data_folder_unwritable", params: { path: dataFolder } },
        "it belongs to another user",
      );
    const lock = takeLock(dataFolder);
    if (lock._tag === "taken") {
      yield* log("lock_held", { dataFolder });
      return DAEMON_EXIT.lockHeld;
    }
    if (lock._tag === "failed") return yield* refused(lock.cause, path.join(dataFolder, "lock.db"));
    // Said at once, as the discovery file comes only once it listens: the
    // app that started this process knows it holds the folder, so its
    // Force stop can end a start that hangs from here.
    yield* log("lock_taken");
    // The build's own manifest, once the lock says this daemon is the one
    // to start: a broken install fails before the daemon listens, which the
    // app shows, and never hides a daemon already running.
    const read =
      toolsSource === undefined ? undefined : yield* Effect.result(readBuiltIn(toolsSource.folder));
    if (read?._tag === "Failure")
      return yield* failed(
        { code: "install_broken", params: { path: toolsSource!.folder } },
        read.failure,
      );
    const builtIn = read?.success;
    // How this install updates, known before the first hello (update.ts).
    const update = yield* makeUpdateCheck({
      file: appUpdate ?? installUpdateFile(),
      install,
      ...(signed === undefined ? {} : { signed: () => Effect.succeed(signed) }),
      version: APP_VERSION,
      folder: path.join(dataFolder, "update"),
      // Windows', where alone a portable is.
      downloads: Effect.map(homes(process.platform, false), (h) => h.downloads),
    });
    const startId = randomToken()
      .replace(/[^A-Za-z0-9]/g, "")
      .slice(0, 24);
    const token = randomToken();
    const startedAt = yield* now;
    // The discovery file's start time (discovery.ts, `pidStartedAt`).
    const pidStartedAt = String(Math.floor(performance.timeOrigin));
    const placed = yield* Effect.result(Effect.tap(endpointFor(startId), (e) => removeEndpoint(e)));
    if (placed._tag === "Failure") return yield* refused(placed.failure);
    const endpoint = placed.success;

    // Starting, then migrating, then ready or failed, and stopping, which
    // no state leaves, once a stop comes in any of them.
    let state: State = { code: "starting" };
    const become = (next: State) => {
      if (state.code !== "stopping") state = next;
    };
    const stop = yield* Deferred.make<void>();
    // Set once a look finds this daemon's own files gone, after which every
    // client finds it stopping (ARCHITECTURE.md, Daemon, "A daemon whose
    // own files are gone is stale too").
    let orphaned = false;
    // One look at a time, shared by every connection meanwhile.  A file it
    // can't read, or can't read within a second, as on a drive that stopped
    // answering, is no proof it is gone.
    let looking: Promise<void> | undefined;
    const lookAtScript = () =>
      script === undefined || orphaned
        ? Promise.resolve()
        : (looking ??= runPromise(
            Effect.timeoutOption(
              Effect.orElseSucceed(files.exists(script), () => true),
              "1 second",
            ),
          ).then((here) => {
            looking = undefined;
            if (Option.getOrElse(here, () => true) || orphaned) return;
            orphaned = true;
            runFork(Deferred.succeed(stop, undefined));
          }));
    const seen = (): State => (orphaned ? { code: "stopping" } : state);
    const context = yield* Effect.context<never>();
    const runFork = Effect.runForkWith(context);
    const runPromise = Effect.runPromiseWith(context);
    for (const signal of ["SIGTERM", "SIGINT"] as const)
      process.once(signal, () => runFork(Deferred.succeed(stop, undefined)));
    const sessions = new Set<Fiber.Fiber<unknown, unknown>>();
    const watches = makeWatches();
    // Read before the first connection, which no start of the OS's should wait on.
    const handshakeMs = startSeconds(runsTranslated()) * 1000;

    // Answers a session's calls on `conn` until either side closes it, and then
    // ends what it had going.
    const serveSession = (
      conn: Duplex,
      front: Front,
      session: Session & { readonly id: string },
    ) => {
      const fiber = runFork(serveRpc(conn, front, session, watches));
      sessions.add(fiber);
      // Before `gone` below can run, so a session is never left counted.
      const served = runPromise(Effect.exit(front.sessionServed(session)));
      // Either way the client is gone: a WebSocket's stream closes only
      // once both its sides finished.
      const gone = () => {
        if (!sessions.delete(fiber)) return;
        runFork(
          // What it plays ends at once, not after a long write of its that can't be
          // interrupted, and again after them all, for a play among them.
          Effect.sync(() => playback.endSession(session.id)).pipe(
            Effect.andThen(Fiber.interrupt(fiber)),
            Effect.andThen(playing?.endSession(session.id) ?? Effect.void),
            // And the files it plays from the disk (file-play.ts).
            Effect.andThen(Effect.sync(() => playback.endSession(session.id))),
            Effect.andThen(Effect.promise(() => served)),
            Effect.andThen(front.sessionClosed(session)),
          ),
        );
      };
      conn.once("end", gone);
      conn.once("close", gone);
    };

    // One listener's connection: the handshake, then a session or a stop.
    // `places`: that listener's connections still proving themselves, or
    // refused and not closed yet, which hold what they sent.
    const serve = (places: { proving: number }) => (conn: Duplex) => {
      // A client that hangs up mid-write is that connection's end, never the daemon's.
      conn.on("error", () => conn.destroy());
      if (places.proving >= MAX_PROVING) return void conn.destroy();
      places.proving++;
      // So no client holds a connection open without proving itself, one that
      // was refused and never hangs up included.
      const timer = setTimeout(() => conn.destroy(), handshakeMs);
      let held = true;
      const leave = () => {
        if (!held) return;
        held = false;
        clearTimeout(timer);
        places.proving--;
      };
      conn.once("close", leave);
      void lookAtScript()
        .then(() =>
          handshake(conn, {
            versions: { app: APP_VERSION, contract: CONTRACT_VERSION },
            daemon: { startId, pid: process.pid, startedAt: rfc3339(startedAt) },
            token,
            state: seen,
            update: update.current,
            updateAnswer: update.answer,
            ...(loopback === undefined ? {} : { loopback: loopback.port }),
          }),
        )
        .then(
          (o) => {
            // `handshake` ended the connection, which leaves once it closed.
            if (o._tag === "closed") return;
            leave();
            if (o._tag === "stop") runFork(Deferred.succeed(stop, undefined));
            if (o._tag !== "session") return;
            // The state the handshake read may have moved on to stopping since.
            const current = seen();
            if (current.code !== "ready")
              return void conn.end(
                encodeFrame({
                  _tag: "refused",
                  code: "not_ready",
                  message: `Not ready: ${current.code}`,
                  params: { state: current.code },
                }),
              );
            const session = {
              device: current.device,
              client: o.client,
              id: randomId("s"),
              ...(o.agent === undefined ? {} : { agent: o.agent }),
            };
            // Answered once its opening is written (ARCHITECTURE.md, Daemon,
            // "A session is answered once its opening is written"), or once a
            // handshake's time passes while another program holds the
            // database, the write going on: a client waits no longer.
            const opening = runFork(
              current.front
                .sessionOpened(session, o.language, o.shown)
                .pipe(
                  Effect.catchCause((c) =>
                    log("session_opening_failed", { error: Cause.pretty(c) }),
                  ),
                ),
            );
            void runPromise(Effect.timeoutOption(Fiber.await(opening), handshakeMs)).then(() => {
              if (conn.destroyed) return;
              // The daemon may have begun to stop meanwhile.
              const now = seen();
              if (now.code !== "ready")
                return void conn.end(
                  encodeFrame({
                    _tag: "refused",
                    code: "not_ready",
                    message: `Not ready: ${now.code}`,
                    params: { state: now.code },
                  }),
                );
              conn.write(encodeFrame({ _tag: "session", device: current.device }));
              serveSession(conn, current.front, session);
            });
          },
          () => conn.destroy(),
        );
    };
    const server = net.createServer(serve({ proving: 0 }));
    // The loopback WebSocket a browser reaches the daemon on (loopback.ts).
    let loopback: Loopback | undefined;
    let playing: Playing | undefined;
    // Playback is served beside the WebSocket, to the same loopback names
    // (ARCHITECTURE.md, Security); a request with no origin is served, as
    // a video element's is.
    const playback = makePlayback({
      allowedHost: (host) => loopback !== undefined && isLoopbackHost(host, loopback.port),
      origin: RENDERER_ORIGIN,
    });
    const closeListeners = () => {
      server.close();
      loopback?.close();
    };
    const listened = yield* Effect.exit(
      Effect.callback<void, unknown>((resume) => {
        server.once("error", (e) => resume(Effect.fail(e)));
        server.listen(endpoint, () => resume(Effect.void));
      }).pipe(
        Effect.andThen(
          Effect.tap(
            listenLoopback(
              serve({ proving: 0 }),
              (e) => runFork(log("loopback_error", { error: String(e) })),
              (req, res) => playback.handle(req, res),
            ),
            (l) => Effect.sync(() => void (loopback = l)),
          ),
        ),
        Effect.andThen(process.platform === "win32" ? Effect.void : files.chmod(endpoint, 0o600)),
        // Only once it listens, so a client that reads the file can
        // connect (see docs/adr/0003-frozen-handshake-one-contract-number.md).
        Effect.andThen(
          writeDiscovery(dataFolder, {
            format: 1,
            endpoint,
            pid: process.pid,
            pidStartedAt,
            startId,
            token,
          }),
        ),
      ),
    );
    if (Exit.isFailure(listened)) {
      closeListeners();
      yield* Effect.orDie(removeDiscovery(dataFolder, startId));
      return yield* refused(Cause.squash(listened.cause));
    }
    yield* log("listening", { endpoint, loopback: loopback?.port, startId });

    // The core, in a scope the drain closes: every running step stops with it.
    const core = yield* Scope.make();
    // Stops what the core's steps run, once tasks may have started any.
    let drain: Effect.Effect<void> = Effect.void;
    // Ends the Telegram bot, a client of this process's own.
    let endBot: Effect.Effect<void> = Effect.void;
    const start = Effect.gen(function* () {
      const hub = yield* makeHub;
      let dispatcher: Dispatcher | undefined;
      let personFolders: OwnFolders | undefined;
      // Made below, once all they stand on is.
      let parts: Parts | undefined;
      const fullDisk = makeFullDisk({
        folder: dataFolder,
        now,
        room: diskRoom === undefined ? files.room : () => diskRoom,
        diskOf: (p) => Effect.map(files.stat(p), (s) => s?.dev),
        waiting: () =>
          dispatcher
            ?.holdsOf("folder_full")
            .flatMap((h) => ("path" in h.params ? [String(h.params.path)] : [])) ?? [],
        changed: hub.publish({ type: "queue", key: "" }),
        over: Effect.suspend(() => (dispatcher === undefined ? Effect.void : tasks.diskHasRoom)),
      });
      const opened = yield* openDatabase(
        dataFolder,
        startedAt,
        (from, to) => Effect.sync(() => become({ code: "migrating", params: { from, to } })),
        {
          ...(oldArroxy === undefined
            ? {}
            : {
                onCreate: findOldArroxy({
                  places: oldArroxy,
                  platform: process.platform,
                  homes: homes(process.platform, install.kind === "flatpak"),
                  files,
                  at: startedAt,
                }),
              }),
          // The record says whether the database is held; in memory.
          heldChanged: hub.publish({ type: "queue", key: "" }),
          asRelease: offParts.areas.has("speech"),
          refusedFull: fullDisk.refused,
        },
      ).pipe(Scope.provide(core));
      if (opened._tag === "failed") return opened.failure;
      yield* Effect.forkIn(fullDisk.watch, core);
      const sql = opened.sql;
      let sites: Sites | undefined;
      let media: Media | undefined;
      const stamp = makeStampClock(sql);
      const rules = siteRules({ fixture: fixtureSite === true });
      const activity = yield* makeLog(files, dataFolder, rules.ruled).pipe(Scope.provide(core));
      // The route changed without a write of its setting, as when this
      // computer's proxy does: Host's own downloads, Tasks and Sites go on
      // it.  Set once they are made, below; nothing is held on a route
      // before then.
      let routeChanged: Effect.Effect<void> = Effect.void;
      // A tool's own file is checked by Host, made just below; Sign-ins,
      // made after Tasks, offers the browser profiles, and no setting's
      // record is read before then.
      // Votes go through Host's feedback address, made below; a vote for a
      // language moves what every device's record offers.
      const votes = makeVotes({
        feedback: () => host.feedback,
        hub,
        devicesChanged: Effect.suspend(() => settings.votesChanged),
      });
      // Host is made below; the stores are read only once a record asks.
      const offerFrom = (look: ReturnType<typeof lookForBrowsers>) =>
        extensionGiven === undefined
          ? // One run from source, which no browser can reach, looks at none of
            // the browsers of whoever works on it.
            checkout === undefined
            ? extensionOffer(install, () => host.extensionStores(), look)
            : Effect.undefined
          : Effect.succeed(extensionGiven);
      const look = lookForBrowsers(flatpak);
      const extension = offerFrom(look);
      // Only the look is a minute old, so a store taken out is gone at once.
      const extensionLately = offerFrom(yield* Effect.cachedWithTTL(look, "1 minute"));
      const settings = makeSettings(sql, hub, {
        off: () => offParts,
        // A dev or test core, under a home of its own, follows no proxy of
        // the computer's.
        ...(systemProxy === undefined
          ? {}
          : { computerProxy: (changed) => cachedComputerProxy(systemProxy, now, changed) }),
        routeChanged: Effect.suspend(() => routeChanged),
        ownToolCheck: (tool, file) => host.ownToolProblem(tool, file),
        ownPath: (file) => host.ownPath(file),
        toolChoices: (tool) => host.toolChoices(tool),
        toolStands: (tool, file) => host.toolStands(tool, file),
        routeAnswers: (route, origin) => host.routeAnswers(route, origin),
        // `~/…` as the File source reads it (below).
        statFile: (file) =>
          Effect.suspend(() => Effect.flatMap(host.folderAt(file), (at) => host.files.stat(at))),
        offered: (key, revision) => Effect.suspend(() => signIns.offered(key, revision)),
        ...login,
        ...(appMenu === undefined ? {} : { appMenuUnsupported: appMenu }),
        ...(browsers === undefined ? {} : { browsersUnsupported: browsers }),
        extension,
        extensionLately,
        usageReportsOnByDefault: () => host.reportsOnByDefault(),
        // Host is made below; read only once a device's record or write asks.
        firstStartFacts: () => Effect.suspend(() => host.firstStartFacts),
        votes,
        // Tasks is made below; read only for a device's record.
        usualProfile: (device, since) => Effect.suspend(() => tasks.usualProfile(device, since)),
        firstStartDone: () => Effect.suspend(() => host.firstStartDone),
        // Sites is made below; a key set before it exists ends no allowance.
        otherSitesChanged: Effect.suspend(() => sites?.otherSitesChanged ?? Effect.void),
        siteKeyChanged: (site) =>
          Effect.suspend(() => (sites === undefined ? Effect.void : sites.siteKeyChanged(site))),
        // Made below; read only once a write or a record names a site.
        sites: {
          of: (word) => profileSiteOfWord(rules, word),
          hostsOf: (site) => rules.hostsOf(site),
          searchKeys: () => rules.searches.map((s) => s.key),
        },
      });
      const newer = yield* Latch.make(false);
      const wake = (key: string) =>
        Effect.andThen(
          key.startsWith(toolKey(""))
            ? Effect.andThen(
                newer.open,
                Effect.suspend(
                  () =>
                    sites?.toolReplaced(
                      key.slice(toolKey("").length) as Parameters<Sites["toolReplaced"]>[0],
                    ) ?? Effect.void,
                ),
              )
            : Effect.void,
          Effect.andThen(
            // Files that waited for FFmpeg to be read, and folders on a drive that came or went.
            personFolders === undefined || (key !== toolKey("ffmpeg") && key !== mountsKey)
              ? Effect.void
              : Effect.asVoid(
                  Effect.forkIn(
                    Effect.ignoreCause(
                      key === mountsKey ? personFolders.drivesMoved : personFolders.goOn,
                      { log: true },
                    ),
                    core,
                  ),
                ),
            dispatcher === undefined ? Effect.void : dispatcher.wake(key),
          ),
        );
      // Any setting the start itself writes is written here, before Host is
      // made: Host keeps the settings it is made with until a client changes
      // one, so it would act on the values from before a later write.
      //
      // The answer whoever runs the server gave beforehand, written as any
      // client's is, once.
      if (termsSaid === UNDERSTOOD)
        yield* settings
          .write([{ ref: { _tag: "setting", key: "terms" }, patch: { value: UNDERSTOOD } }], {
            dryRun: false,
            who: { device: yield* settings.thisDevice, client: "core" },
            at: yield* now,
          })
          .pipe(Effect.orDie);
      const host = makeHost(
        wake,
        {
          sql,
          // A build that ships no tools list has no tools, and still updates.
          ...(toolsSource === undefined || builtIn === undefined
            ? {}
            : {
                tools: { folder: path.join(dataFolder, "tools"), ...builtIn },
              }),
          routeTo: settings.routeTo,
          routeFacts: settings.routeFacts,
          unanswered: Effect.sync(
            () => dispatcher !== undefined && dispatcher.heldFor(unansweredHolds).length > 0,
          ),
          onRouteOffers: Effect.suspend(() =>
            dispatcher === undefined ? Effect.void : tasks.routeOffersChanged,
          ),
          update,
          wanted: (tool) => Effect.sync(() => dispatcher?.waitsOn(`tool:${tool}`) === true),
          stamp,
          heldSince: opened.heldSince,
          fullDisk: fullDisk.now,
          ...(toolSearch === undefined ? {} : { search: toolSearch }),
          onChange: hub.publish({ type: "queue", key: "" }),
          // Each step held on the tool shows its setup's progress.  Before
          // the dispatcher exists (made after Tasks), no step is held, and
          // no task is watched.
          onProgress: (tool) =>
            Effect.suspend(() =>
              dispatcher === undefined
                ? Effect.void
                : Effect.forEach(dispatcher.heldOn(`tool:${tool}`), tasks.onProgress, {
                    discard: true,
                  }),
            ),
          onFound: Effect.suspend(() =>
            dispatcher === undefined ? Effect.void : tasks.foundChanged,
          ),
          made: (file) => madeByArroxy(sql, file),
          madeProgramIn: (folder) => mayHaveMadeProgramIn(sql, folder),
          // Before Sites exists, there is nothing running to stop.
          onRefused: Effect.suspend(() =>
            sites === undefined ? Effect.void : sites.refusalsChanged,
          ),
          // The setting's record shows what it ships as.
          onReportsDefault: hub.publish({ type: "setting", key: "usage_reports" }),
          // So that the offer comes, or goes, in a window that is open.
          onExtensionStores: hub.publish({ type: "setting", key: "browser_extension" }),
          tell: activity.tell,
        },
        {
          sql,
          settings: yield* settings.host,
          sandboxed: install.kind === "flatpak",
          own: ownFolders({
            data: dataFolder,
            usersData: isUserDataFolder(dataFolder),
            tools: path.join(dataFolder, "tools"),
            app: appFolder(install),
            usual: Object.values(yield* homes(process.platform, install.kind === "flatpak")),
          }),
          // A dev or test core, under a home of its own, looks for none of
          // the computer's proxy apps, as it follows no proxy of its.
          ...(systemProxy === undefined ? { proxyApps: Effect.succeed([]) } : {}),
          ...osMounts,
          // A dev or test core starts no program on the computer that runs it:
          // Open there is judged by the same rules and starts nothing.
          ...(fixtureSite === true ? { opener: inertOpener } : {}),
          ...(reports === undefined ? {} : { reports }),
          changed: settings.changed,
          off: areasOff,
          // Where the OS says the computer is, which decides whether usage
          // reports ask first; a test names its own.
          region: osMounts.region ?? (() => readOsRegion()),
          waiting: Effect.sync(
            () =>
              dispatcher?.waitsOn(mountsKey) === true || personFolders?.waitsForDrive() === true,
          ),
          dispatcher: () => dispatcher,
          // Old Arroxy's folder, found as the database was built, is in
          // Host's record, so the question needs no flag of its own.
          oldArroxy: oldArroxyQuestion({
            sql,
            settings,
            platform: process.platform,
            homes: homes(process.platform, install.kind === "flatpak"),
            files,
          }),
          // Library, Tasks, Sign-ins and Sites are made below; nothing looks
          // or brings before.  The folder in Host's record outlives the flag,
          // so without it a dev core on a copy of real data leaves the real
          // folder alone.
          ...(oldArroxy === undefined
            ? {}
            : {
                oldData: {
                  downloads: oldDownloads({
                    sql,
                    files,
                    library: { recordEarlier: (r) => library.recordEarlier(r) },
                    tasks: { addEarlier: (rows) => tasks.addEarlier(rows) },
                    noteThumbnails: (pictured) =>
                      Effect.suspend(() => sites!.noteOldThumbnails(pictured)),
                    recognize: (link) => rules.recognize(link),
                  }),
                  signIns: oldSignIns({
                    signIns: () => signIns,
                    turnedOff: (place) => exploreWasOff(files, place),
                    stands: (site) => Effect.suspend(() => sites!.signInStands(site)),
                  }),
                },
              }),
          ...(oldArroxy === undefined
            ? {}
            : { oldLook: oldLook(settings, (place) => oldStyle(files, place)) }),
          firstStart: { questions: settings.coreQuestions, answer: settings.answerFirstStart },
        },
      );
      // Slots and the speed limit, now and on every change of a setting.
      const hostSettings = Effect.flatMap(settings.host.pipe(Effect.orDie), host.useSettings);
      const reaped = yield* host.start.pipe(Scope.provide(core));
      const watching = yield* Effect.forkIn(host.watch, core);
      yield* log("reaped", { leftovers: reaped.killed, forgotten: reaped.forgotten });
      // A server has no window: whoever runs it reads the note here.
      for (const n of yield* host.termsTold("log"))
        yield* log(n.code, { says: english(notices.terms_note, n.params) });
      if (termsSaid !== undefined && termsSaid !== UNDERSTOOD)
        yield* log("terms_ignored", { said: termsSaid, takes: `${TERMS_VARIABLE}=${UNDERSTOOD}` });
      const library = makeLibrary(
        sql,
        {
          ...host,
          // Media is made below, before Library's checks start.
          keyOf: (file) =>
            media === undefined
              ? Effect.succeed(undefined)
              : media.keyOf(file, (link) => {
                  const r = rules.recognize(link);
                  return r._tag === "link" ? r.item : undefined;
                }),
          // The person's folders are made below, before any task goes on.
          lookAgain: (item, dry) =>
            personFolders === undefined
              ? Effect.succeed(new Set())
              : Effect.orDie(personFolders.lookAgain(item, dry)),
        },
        (key) => (dispatcher === undefined ? Effect.void : dispatcher.wake(key)),
        (c) => Effect.asVoid(hub.publish(c)),
        (words) => siteKeysOf(rules, words),
        process.platform,
        // The look-in folders the user added.
        Effect.map(settings.read("library.look_in"), (r) =>
          Array.isArray(r.value) ? (r.value as ReadonlyArray<string>) : [],
        ),
        () => tasks.entries.heldBy,
        // `rules` is made below, before any result is read.
        (site) => rules.sponsorBlockCovers(site),
        (site) => sites?.lyricsRefused(site) === true,
        !areasOff.includes("transcripts") && !areasOff.includes("transcript_search"),
        () => tasks.transcript.results(),
        {
          kept: !offParts.areas.has("speech"),
          standing: (states) => parts?.texts.things(states) ?? [],
          unwritten: () => parts?.texts.unwritten() ?? [],
          going: (of) => parts?.texts.going(of) === true,
          leaving: (of, gone) =>
            parts === undefined
              ? Effect.void
              : Effect.all(
                  // Playing last: a window plays its file again as its stream ends, until the
                  // record says that the file is gone.
                  [parts.texts.leaving(of, gone), parts.play.leaving(of)],
                  { discard: true },
                ),
          forgotten: (of) => parts?.ask.forgotten(of) ?? Effect.void,
        },
      );
      const pictures = yield* makePictureCache({ sql, dataFolder, stamp });
      // Media is made below, before a client can ask for a picture.
      const ownPictures = makeOwnPictures({
        sql,
        cache: pictures,
        files: host.files,
        folders: () => personFolders,
        make: (a) => media?.pictureOf(a) ?? Effect.succeed("later" as const),
      });
      yield* ownPictures.forget;
      // Files opened by themselves are there without the folders too.
      const folderCourses = makeFolderCourses(sql, library);
      if (!offParts.areas.has("found_files"))
        personFolders = yield* makeOwnFolders({
          folders: !offParts.areas.has("own_folders"),
          sql,
          host,
          platform: process.platform,
          library,
          courses: folderCourses,
          read: ({ file }) =>
            media === undefined
              ? Effect.succeed({ _tag: "later" } as const)
              : media.lookAt(file, (link, fromComment) =>
                  itemOfTag(rules.recognize, link, fromComment),
                ),
          readText: (a) =>
            media === undefined || areasOff.includes("transcripts")
              ? Effect.succeed({ _tag: "later" } as const)
              : media.ownText(a),
          soundOf: (file) =>
            media === undefined ? Effect.succeed(undefined) : media.soundOf(file),
          forgot: Effect.suspend(() => ownPictures.forget),
          told: (folder) => Effect.asVoid(hub.publish({ type: "own_folder", key: folder })),
          besideMoved: (items) =>
            Effect.asVoid(hub.publishAll(items.map((i) => ({ type: "item", key: itemKeyOf(i) })))),
        }).pipe(Scope.provide(core));
      // As with old downloads: only a user's own core looks (`--old-arroxy`).
      const oldFiles =
        oldArroxy === undefined
          ? undefined
          : yield* makeOldFiles({
              sql,
              host,
              library,
              from: host.upgradedFrom,
              typeOf: (link) => {
                const r = rules.recognize(link);
                return r._tag === "link" ? r.libraryType : undefined;
              },
              platform: process.platform,
            }).pipe(Scope.provide(core));
      yield* library.settleShown;
      // Host downloads what no step waits for only while the queue goes.
      const queueWant = (want: "go" | "paused") => host.allowUnasked(want === "go");
      const tasks = makeTasks(
        sql,
        stamp,
        hub,
        library,
        settings,
        () => sites!,
        () => media!,
        () => dispatcher!,
        {
          ...(yield* machineEnv(host, opened.snapshot)),
          off: areasOff,
          ownWork: path.join(dataFolder, "work"),
          queueWant,
          itemDone: host.itemDone,
          tell: activity.tell,
          itemFailed: host.itemFailed,
          told: (end) => Effect.suspend(() => parts?.news.ended(end) ?? Effect.void),
          playing: () => playing!,
          feedback: host.feedback !== undefined,
          ...(oldFiles === undefined ? {} : { oldFiles }),
        },
        // Sign-ins is made after Tasks; nothing asks before then.
        {
          signedIn: (site) => Effect.suspend(() => signIns.signedIn(site)),
          turnsOnBy: (site) => Effect.suspend(() => signIns.turnsOnBy(site)),
          unused: (site) => Effect.suspend(() => signIns.unused(site)),
          withAccount: (site) => Effect.suspend(() => signIns.withAccount(site)),
          fixSourceOf: (site) => Effect.suspend(() => signIns.fixSourceOf(site)),
          offersOf: (site) => Effect.suspend(() => signIns.offersOf(site)),
          reading: (site) =>
            Effect.suspend(() =>
              Effect.map(
                signIns.credential(site),
                (s) => s._tag !== "signed_in" && s.pending === true,
              ),
            ),
        },
      );
      // A site's gate, told at most a few times a second: thousands of its
      // downloads may come to wait, or go, one after another.
      const gatesDue = new Set<string>();
      const gatesToTell = yield* Queue.unbounded<void>();
      const gateChanged = (site: string) => {
        if (gatesDue.has(site)) return;
        gatesDue.add(site);
        Queue.offerUnsafe(gatesToTell, undefined);
      };
      dispatcher = yield* makeDispatcher(tasks.offer, tasks.held, tasks.worded, {
        // No step is in a line before Sites, made below, put one there.
        now: (line) => sites!.standing(line),
        join: (line) => sites!.joinLine(line),
        moved: (line) => gateChanged(sites!.siteOfLine(line)),
      }).pipe(Scope.provide(core));
      const erasing = yield* makeErase(dataFolder).pipe(Scope.provide(core));
      const signIns = yield* makeSignIns({
        sql,
        hub,
        // The cookies file at the path the setting names, `~/…` under the
        // home, as a folder choice is (Host's `folderAt`).
        settings: {
          ...settings.signIns,
          cookiesFile: Effect.flatMap(settings.signIns.cookiesFile, (file) =>
            file === undefined ? Effect.succeed(undefined) : host.folderAt(file),
          ),
          // So is a browser's profile given as a folder.
          browser: Effect.flatMap(settings.signIns.browser, (b) =>
            b?.profile === undefined || !path.isAbsolute(b.profile)
              ? Effect.succeed(b)
              : Effect.map(host.folderAt(b.profile), (profile) => ({ ...b, profile })),
          ),
        },
        hostsOf: rules.hostsOf,
        keyOf: rules.keyOf,
        pageOf: rules.signInPageOf,
        otherAccountOf: rules.otherAccountOf,
        sessionOf: rules.sessionCookiesOf,
        takesSignIn: rules.takesSignIn,
        sites: rules.signInSites,
        profiled: Effect.orDie(Effect.map(settings.sitePlaces(), (ps) => ps.map((p) => p.key))),
        onKey: (key) =>
          Effect.andThen(
            wake(key),
            Effect.suspend(() => {
              const site = siteOfSignInKey(key);
              return site === undefined || sites === undefined
                ? Effect.void
                : sites.signInChanged(site, false);
            }),
          ),
        erasing,
        onMode: (site) =>
          Effect.andThen(
            tasks.signInModeChanged(site),
            Effect.suspend(() => sites?.signInChanged(site, true) ?? Effect.void),
          ),
        readBrowser: browserReader(host, dataFolder, flatpak),
        browsers: browserLook,
        files: host.files,
      }).pipe(Scope.provide(core));
      yield* Effect.forkIn(
        Effect.forever(
          Effect.gen(function* () {
            yield* Queue.take(gatesToTell);
            yield* Effect.sleep("250 millis");
            yield* Queue.clear(gatesToTell);
            const due = [...gatesDue];
            gatesDue.clear();
            yield* Effect.forEach(due, (site) => hub.publish({ type: "gate", key: site }), {
              discard: true,
            });
          }),
        ),
        core,
      );
      sites = yield* makeSites({
        host,
        settings,
        onProgress: tasks.onProgress,
        onQuiet: tasks.onQuiet,
        onNotice: tasks.onNotice,
        onKey: wake,
        heldOn: (key) => dispatcher!.heldOn(key),
        lineTold: (line) => dispatcher!.lineTold(line),
        inLines: () => dispatcher!.inLines(),
        offerLines: (of) => dispatcher!.offerLines(of),
        log: activity,
        gateChanged: (site) => Effect.sync(() => gateChanged(site)),
        reoffer: (step) => dispatcher!.reoffer(step),
        dataFolder,
        sql,
        stamp,
        pictures,
        signIns,
        spending: makeSpending({
          cameFrom: tasks.cameFrom,
          keyOf: rules.keyOf,
          ruled: rules.ruled,
          freshen: signIns.freshen,
          sql,
        }),
        rules,
        itemChanged: (item) => Effect.asVoid(hub.publish({ type: "item", key: itemKeyOf(item) })),
      }).pipe(Scope.provide(core));
      playing = makePlaying({
        sites,
        playback,
        caption: captionFetcher(sites, path.join(dataFolder, "tmp")),
        now,
        tasks: {
          of: tasks.playTaskOf,
          reprobe: tasks.reprobeForPlay,
          awaitNew: tasks.awaitPlayOffer,
        },
      });
      media = yield* makeMedia(host, {
        onProgress: tasks.onProgress,
        onKey: wake,
        stamp,
        settings: settings.media,
        trials: path.join(dataFolder, "encoder-trials.json"),
        onChange: hub.publish({ type: "queue", key: "" }),
      }).pipe(Scope.provide(core));
      // The tools any download may run, set up before a step asks.
      yield* host.setUpAhead([...sites.tools, ...media.tools]);
      // The graphics cards' encoders tested once FFmpeg is ready, unless
      // this computer kept their results.
      yield* media.warm.pipe(
        Effect.repeat({
          until: (done) => done !== undefined,
          schedule: Schedule.spaced("1 minute"),
        }),
        Effect.forkIn(core),
      );
      drain = Effect.all(
        [
          Fiber.interrupt(watching),
          playing.endAll,
          sites.drain,
          tasks.keepAllBytes,
          media.drain,
          tasks.drainDeliveries,
          Effect.timeoutOption(activity.written, WRITE_OUT),
        ],
        { discard: true },
      );
      const device = yield* settings.thisDevice;
      routeChanged = Effect.andThen(
        Effect.andThen(host.routeChanged, tasks.routeChanged),
        Effect.suspend(() => Effect.andThen(sites!.routeChanged, parts!.telegram.routeChanged)),
      );
      // What reads left out, each once while it stands: a watch meets the
      // same part again at every change of its record.
      const leftOut = new Set<string>();
      const served = yield* host.homes;
      parts = yield* makeParts({
        sql,
        hub,
        host,
        settings,
        library,
        media,
        tasks,
        playback,
        folders: personFolders,
        off: offParts.areas,
        dataFolder,
        bot,
      }).pipe(Scope.provide(core));
      const { telegram, webhook } = parts;
      const asCore = { device, client: "core" };
      const front = makeFront({
        parts,
        log: activity,
        resetSql: sql,
        ...(personFolders === undefined || offParts.areas.has("own_folders")
          ? {}
          : { folders: personFolders }),
        gates: sites,
        forgetAccounts: Effect.suspend(() => sites.forgetAccounts),
        unfit: (left) => {
          const key = JSON.stringify(left);
          if (leftOut.has(key)) return;
          if (leftOut.size >= 1000) leftOut.clear();
          leftOut.add(key);
          Effect.runSync(log("left_out", left));
        },
        tasks,
        settings,
        signIns,
        hub,
        startId,
        app: APP_VERSION,
        contract: CONTRACT_VERSION,
        homes: served,
        places: placesOffered(served, flatpak !== undefined),
        // Elsewhere such an address is a plain local path.
        ...(process.platform === "win32"
          ? {
              serversUsed: Effect.map(
                Effect.all([host.sharesUsed, Effect.orDie(settings.foldersNamed)]),
                (of) => serversOf(of.flat()),
              ),
            }
          : {}),
        home: os.homedir(),
        sites: rules.names,
        popular: rules.popular,
        off: areasOff,
        recognize: rules.recognize,
        ruled: rules.ruled,
        linkForReport: rules.linkForReport,
        tools: () => host.tools(),
        retryTool: (tool) => host.retryTool(tool as never),
        open: host.open,
        encoders: () => media.encoderRows(),
        picked: () => host.picked(),
        // Forked, so no write waits on a card's trial.
        testEncoder: (encoder) => Effect.forkIn(media.testEncoder(encoder), core),
        encoderNumbers: Effect.map(settings.media, (m) => m.numbers),
        found: () => host.found(),
        routeOffers: host.routeOffers,
        installs: () => host.installs(),
        notices: host.notices,
        termsTold: host.termsTold,
        releaseNotes: host.releaseNotes,
        notes: host.notes,
        dismiss: host.dismiss,
        tips: host.tips,
        called: host.called,
        goBack: Effect.gen(function* () {
          const from = yield* host.upgradedFrom;
          if (from === undefined) return undefined;
          const startsAtLogin =
            (yield* settings.read("start_at_login").pipe(Effect.orDie)).value === true;
          return {
            steps: goBackSteps({
              install,
              arch: process.arch,
              data: dataFolder,
              ...(from.old === undefined ? {} : { old: from.old }),
              startsAtLogin,
            }),
            startsAtLogin,
          };
        }),
        upgradeImport: {
          state: host.importState,
          question: host.importQuestion,
          answer: host.answerImport,
          signInsCopied: host.signInsCopied,
          leave: host.leaveOldData,
          bringing: host.bringingOldData,
        },
        diagnostics: host.diagnostics,
        ...(host.feedback === undefined ? {} : { feedback: host.feedback }),
        votes,
        redact: host.redact,
        update: update.current,
        updateState: update.state,
        updateCheck: update.checked,
        updateLookedAt: update.lookedAt,
        lookForUpdate: update.looks ? update.lookNow : undefined,
        server: unknown,
        installUpdate: update.install,
        cancelUpdate: update.cancel,
        portable: update.portable,
        routeChanged,
        settingsChanged: Effect.all(
          [hostSettings, signIns.settingsChanged, media.settingsChanged, tasks.settingsChanged],
          {
            discard: true,
          },
        ),
        signInSourceChanged: Effect.suspend(() => tasks.signInModeChanged(undefined)),
        lookInChanged: library.lookInChanged,
        lookPicked: host.lookPicked,
        thumbnail: (item) =>
          Effect.suspend(() =>
            item.site === OWN_SITE
              ? ownPictures.of(item)
              : Effect.flatMap(sites!.thumbnail(item), (site) =>
                  site._tag === "thumbnail"
                    ? Effect.succeed(site)
                    : Effect.map(ownPictures.of(item), (own) =>
                        own._tag === "thumbnail" ? own : site,
                      ),
                ),
          ),
        page: (address, titles, token, only, limit) =>
          Effect.suspend(() => sites!.page(address, titles, token, only, limit)),
        comments: (address, sort, after, limit) =>
          Effect.suspend(() => sites!.comments(address, sort, after, limit)),
        suggestions: (site, words) => Effect.suspend(() => sites!.suggestions(site, words)),
        feed: (channels, refresh, reader) =>
          Effect.suspend(() => sites!.feed(channels, refresh, reader)),
        newestUpload: (item) => Effect.suspend(() => sites!.newestUpload(item)).pipe(Effect.orDie),
        results: library,
        snapshot: opened.snapshot,
      });
      // Moves a crash cut short for tasks that no longer make anything are
      // settled before any task resumes, which settles its rework's replace,
      // and both before any client can reach a task.
      yield* library.settleOrphans;
      const dropFiles = yield* library.trashes.finishCutShort(tasks);
      yield* Effect.forkIn(library.runChecks, core);
      yield* Effect.forkIn(tasks.followLibrary, core);
      yield* Effect.forkIn(tasks.removeFinished, core);
      yield* Effect.forkIn(host.bringOldLook, core);
      yield* Effect.forkIn(Effect.andThen(host.lookForOldData, host.bringOldData), core);
      const resumeFailed = (c: Cause.Cause<unknown>) => log("resume_failed", { cause: String(c) });
      const bringInLine = yield* tasks.resumeAll.pipe(
        Effect.catchCause((c) => Effect.as(resumeFailed(c), Effect.void)),
      );
      yield* Effect.forkIn(
        Effect.gen(function* () {
          for (;;) {
            yield* newer.close;
            yield* tasks.downloaderMayBeNewer.pipe(
              Effect.catchCause((c) => log("retry_failed", { cause: String(c) })),
            );
            yield* newer.await;
          }
        }),
        core,
      );
      // Beside the tasks, never before them: a share's playlist can take
      // seconds.
      yield* Effect.forkIn(library.writeDuePlaylists, core);
      yield* Effect.forkIn(
        front.resumeReset.pipe(Effect.catchCause((c) => log("reset_failed", { cause: String(c) }))),
        core,
      );
      yield* Effect.forkIn(dropFiles, core);
      if (personFolders !== undefined)
        yield* Effect.forkIn(Effect.ignoreCause(personFolders.goOn, { log: true }), core);
      yield* signIns.reachable;
      become({ code: "ready", front, device });
      yield* activity.tell({ of: "start", version: APP_VERSION });
      yield* log("ready");
      yield* webhook.begin({
        get: (ref) =>
          Effect.map(front.call("get", { ref }, asCore), (r) =>
            (r as { readonly _tag?: string })._tag === "absent" ? undefined : (r as never),
          ),
        watch: (payload) => front.watch(payload, asCore) as never,
      });
      endBot = telegram.end;
      yield* telegram.begin((device) =>
        Effect.acquireRelease(
          Effect.sync(() => {
            const [its, ours] = duplexPair();
            serveSession(ours, front, { device, client: "telegram", id: randomId("s") });
            return { its, ours };
          }),
          // Ended, never destroyed while the session's last answers are on their
          // way: a write to an end that is gone is never answered, and the core's
          // stop would wait for it.
          ({ its, ours }) =>
            Effect.sync(() => void (its.destroyed ? ours.destroy() : its.resume().end())),
        ).pipe(Effect.map(({ its }) => its)),
      );
      // Behind the clients, in this fiber still, so a drain ends it before it
      // stops any step: the downloads that wait, then a paste's look-ups.
      for (const rest of [bringInLine, tasks.resumeLookUps])
        yield* rest.pipe(
          Effect.catchCause((c) =>
            Cause.hasInterruptsOnly(c) ? Effect.failCause(c) : resumeFailed(c),
          ),
        );
    });
    // A failed start stays up to say why (ARCHITECTURE.md, Daemon, "Startup
    // state"), by the bootFailures code of what failed (`failureOf`).
    const booting = yield* Effect.forkChild(
      Effect.gen(function* () {
        const exit = yield* Effect.exit(start);
        if (Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause)) return;
        const failure: Failure | undefined = Exit.isSuccess(exit)
          ? exit.value
          : failureOf(
              exit.cause.reasons.flatMap((r) =>
                r._tag === "Fail" ? [r.error] : r._tag === "Die" ? [r.defect] : [],
              ),
              dataFolder,
              path.join(dataFolder, "arroxy.db"),
            );
        if (failure === undefined) return;
        become({ code: "failed", params: { reason: reasonOf(failure) } });
        yield* log("failed", {
          reason: reasonOf(failure),
          ...(Exit.isFailure(exit) ? { error: String(exit.cause) } : {}),
        });
      }),
    );

    yield* Deferred.await(stop);
    // Drain, at whatever point the start has reached: open no session, stop
    // the start, stop every running step (a killed download resumes), then
    // let go of the endpoint and the discovery file.  The listeners stay
    // open until then, so every client reads the whole drain as `stopping`
    // with this start's id, never as a daemon that holds the folder and
    // doesn't answer (ARCHITECTURE.md, Daemon, "Startup state").
    const was = state as State;
    state = { code: "stopping" };
    yield* log("stopping");
    // A connection closing from here on ends nothing: the next start ends
    // the watch look-ups they leave.
    const open = [...sessions];
    sessions.clear();
    // Each open session's watches send the queue's record saying so, then
    // end, so a client tells a clean stop from a crash; a client
    // that doesn't ack its last message holds the stop no longer than this.
    if (was.code === "ready") {
      yield* endBot;
      yield* was.front.stopping;
      yield* Effect.timeoutOption(watches.ended, TELL);
    }
    yield* Fiber.interrupt(booting);
    for (const f of open) yield* Fiber.interrupt(f);
    yield* drain;
    yield* Scope.close(core, Exit.void);
    closeListeners();
    yield* Effect.orDie(removeEndpoint(endpoint));
    yield* Effect.orDie(removeDiscovery(dataFolder, startId));
    yield* log("stopped");
    return 0;
  }).pipe(logged(dataFolder, machine.ownLog === true));

// Where the core's own log lines go, which hold sites', tools' and files'
// words for its makers, never for a client: stderr, or, with `own`,
// `core.log` in the data folder, which keeps to a size however long the core
// runs.  Stderr suits a server, whose container keeps it and limits it.  The
// app's daemon writes stderr to `daemon.log`, a plain file that only a start
// may move aside.
const logged =
  (dataFolder: string, own: boolean) =>
  <A, E>(run: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    own
      ? Effect.gen(function* () {
          const file = yield* makeSizedLog(files, dataFolder, "core");
          return yield* run.pipe(
            Effect.provide(Logger.layer([Logger.map(Logger.formatLogFmt, file.add)])),
            Effect.ensuring(Effect.timeoutOption(file.written, WRITE_OUT)),
          );
        }).pipe(Effect.scoped)
      : Effect.provideService(run, Logger.LogToStderr, true);
