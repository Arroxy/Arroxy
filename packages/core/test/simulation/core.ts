// A core as the daemon wires one (daemon.ts), over the made-up sites: the real
// Tasks, Lists, Sites and its gates, Dispatcher, Host, Library, Settings,
// Sign-ins and database.  Made up beside the downloader is only Media, whose
// one pass copies its input.  `restart` ends one core and starts the next on
// the same data folder.

import * as fs from "node:fs";
import * as path from "node:path";
import { Effect, Exit, Scope } from "effect";
import type { Downloader } from "@arroxy/engine/downloader";
import type { Route } from "@arroxy/engine/values";
import { makeStampClock } from "../../src/clock.ts";
import { type Dispatcher, makeDispatcher } from "../../src/dispatcher.ts";
import { makeFiles } from "../../src/files.ts";
import { homesOf, makeHost } from "../../src/host.ts";
import { makeHub } from "../../src/hub.ts";
import { makeLibrary } from "../../src/library.ts";
import { makePictureCache } from "../../src/picture-cache.ts";
import type { Made as MediaMade, Media, PassEnded, PassInput } from "../../src/media.ts";
import type { OutputInput } from "../../src/media-outputs.ts";
import type { Ended, StepRef } from "../../src/model.ts";
import { makeSettings } from "../../src/settings.ts";
import { makeSignIns, siteOfSignInKey } from "../../src/signins.ts";
import { makeSpending } from "../../src/spending.ts";
import type { LimitsPatch } from "../../src/site-gates.ts";
import { makeSites, profileSiteOfWord, type Sites } from "../../src/sites.ts";
import { type AddPatch, makeTasks, type Tasks, type TaskPatch } from "../../src/tasks.ts";
import { openFresh } from "../fresh.ts";
import { fixedMounts } from "../mounts.ts";
import { rules, siteKeys } from "../rules.ts";
import type { Rec } from "./rules.ts";
import type { Site, SitesModel } from "./sites.ts";

const cookiesOf = (site: Site) => [
  { name: "sid", value: "v", domain: `.${rules.hostsOf(site)[0]!}`, path: "/" },
];

/** Media, whose pass is done at once: the file it makes holds what its input held. */
const copying = () => {
  const media = {
    refused: () => Effect.succeed(undefined),
    convertingOn: () => 0,
    toolHold: () => Effect.succeed(undefined),
    songOf: () => Effect.succeed(undefined),
    pass: (_step: StepRef, input: PassInput, end: (e: PassEnded) => Effect.Effect<void>) =>
      Effect.gen(function* () {
        const out = path.join(input.work, "made.mp4");
        fs.writeFileSync(out, fs.readFileSync(input.files[0]!.path));
        yield* end({
          _tag: "done",
          value: {
            path: out,
            container: "mp4",
            own: {},
            arrived: {},
            embedded: {
              subtitles: [],
              chapters: input.embed?.chapters !== undefined,
              tags: input.embed?.tags !== undefined,
              cover: input.embed?.cover !== undefined,
            },
            cut: {},
            notices: [],
          },
        });
        return { _tag: "started" } as const;
      }),
    split: () => Effect.die("no story splits a file"),
    makeOutput: (
      _step: StepRef,
      input: OutputInput,
      end: (e: Ended<MediaMade>) => Effect.Effect<void>,
    ) =>
      Effect.gen(function* () {
        if (input.output !== "thumbnail")
          return yield* Effect.die("no story asks for more than a picture beside the video");
        const out = path.join(input.work, "beside.jpg");
        fs.writeFileSync(out, fs.readFileSync(input.path));
        yield* end({ _tag: "done", value: { files: [{ path: out }], notices: [] } });
        return { _tag: "started" } as const;
      }),
    running: () => false,
    runningTasks: () => [],
    roomFor: () => 0,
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
  return media as unknown as Media;
};

/** Downloaders in the made-up one's place. */
export interface Downloaders {
  readonly engines: ReadonlyArray<Downloader>;
  /** Which have a turn at each site, as the manifest says it. */
  readonly orders: { readonly [site: string]: unknown };
  /** Whether a site answers when the core checks it. */
  readonly answers: boolean;
}

/** `slots`: how many look-ups and downloads run at once. */
export const makeCore = Effect.fn(function* (
  dir: string,
  model: SitesModel | Downloaders,
  slots: { readonly probe: number; readonly network: number },
) {
  const home = path.join(dir, "home");
  const image = `${dir}.as-it-was`;
  const homes = homesOf("linux", home);
  const net: { route: Route } = { route: { _tag: "direct" } };

  // The tasks whose change was told to whoever watches them.
  const told = new Set<string>();
  // How often the queue asked whether a download may go.
  const offers = { made: 0 };

  const start = Effect.gen(function* () {
    const life = yield* Scope.make();
    const inLife = Scope.provide(life);
    const db = yield* openFresh(dir).pipe(inLife);
    if (db._tag !== "open") return yield* Effect.die(db.failure);
    const sql = db.sql;
    const stamp = makeStampClock(sql);
    const real = yield* makeHub;
    const hub: typeof real = {
      ...real,
      publish: (c) => hub.publishAll([c]),
      publishAll: (all) =>
        Effect.suspend(() => {
          for (const c of all) if (c.type === "task") told.add(c.key);
          return real.publishAll(all);
        }),
    };
    let dispatcher: Dispatcher | undefined;
    let sites: Sites | undefined;
    const wake = (k: string) => (dispatcher === undefined ? Effect.void : dispatcher.wake(k));
    const settings = makeSettings(sql, hub, {
      otherSitesChanged: Effect.suspend(() => sites?.otherSitesChanged ?? Effect.void),
      sites: {
        of: (w) => profileSiteOfWord(rules, w),
        hostsOf: rules.hostsOf,
        searchKeys: () => rules.searches.map((x) => x.key),
      },
    });
    const host = makeHost(wake, undefined, {
      sql,
      home,
      mounts: fixedMounts,
      dispatcher: () => dispatcher,
      linkHostMissing: () => Effect.succeed(false),
      hostAnswers: (_route, origin) =>
        Effect.sync(() =>
          "answers" in model
            ? model.answers
            : model.moodOf(model.siteOf(String(origin)))._tag !== "away",
        ),
      settings: { ...(yield* settings.host), slots },
      // A trash of its own: no story touches the computer's.
      recycle: async (file) => {
        const bin = path.join(home, "Recycle Bin");
        fs.mkdirSync(bin, { recursive: true });
        fs.renameSync(file, path.join(bin, `${path.basename(file)}.trashed`));
        return "trashed";
      },
      binLimit: async () => Number.MAX_SAFE_INTEGER,
    });
    const library = makeLibrary(
      sql,
      {
        ...host,
        // Else macOS's own tools mark each file as downloaded, in time of theirs.
        markDownloaded: (paths) => Effect.succeed(paths.map(() => "kept" as const)),
      },
      wake,
      (c) => Effect.asVoid(hub.publish(c)),
      siteKeys,
      process.platform,
      undefined,
      () => tasks.entries.heldBy,
    );
    const signIns = yield* makeSignIns({
      erasing: (deletion) => deletion,
      sql,
      hub,
      settings: {
        ...settings.signIns,
        cookiesFile: Effect.succeed(undefined),
        browser: Effect.succeed(undefined),
      },
      hostsOf: rules.hostsOf,
      keyOf: rules.keyOf,
      pageOf: rules.signInPageOf,
      otherAccountOf: rules.otherAccountOf,
      sessionOf: rules.sessionCookiesOf,
      takesSignIn: rules.takesSignIn,
      files: makeFiles(),
      sites: rules.signInSites,
      profiled: Effect.succeed([]),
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
      // Made below, after Sign-ins, which may tell of a mode as it starts.
      onMode: (site) =>
        Effect.suspend(() =>
          sites === undefined
            ? Effect.void
            : Effect.andThen(tasks.signInModeChanged(site), sites.signInChanged(site, true)),
        ),
      browsers: Effect.succeed([]),
      readBrowser: () => Effect.die("no story reads a browser"),
    }).pipe(inLife);
    const media = copying();
    const tasks: Tasks = makeTasks(
      sql,
      stamp,
      hub,
      library,
      settings,
      () => sites!,
      () => media,
      () => dispatcher!,
      {
        home,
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
        snapshot: db.snapshot,
      },
      {
        signedIn: signIns.signedIn,
        turnsOnBy: signIns.turnsOnBy,
        unused: signIns.unused,
        withAccount: signIns.withAccount,
        fixSourceOf: signIns.fixSourceOf,
        offersOf: signIns.offersOf,
        reading: () => Effect.succeed(false),
      },
    );
    dispatcher = yield* makeDispatcher(
      (...a: Parameters<typeof tasks.offer>) => {
        offers.made++;
        return tasks.offer(...a);
      },
      tasks.held,
      tasks.worded,
      {
        now: (line) => sites!.standing(line),
        join: (line) => sites!.joinLine(line),
      },
    ).pipe(inLife);
    sites = yield* makeSites({
      host: "orders" in model ? { ...host, orders: () => model.orders } : host,
      settings: { ...settings, routeTo: () => Effect.sync(() => net.route) },
      onProgress: tasks.onProgress,
      onQuiet: tasks.onQuiet,
      onNotice: tasks.onNotice,
      onKey: wake,
      heldOn: (key) => dispatcher!.heldOn(key),
      inLines: () => dispatcher!.inLines(),
      offerLines: (of) => dispatcher!.offerLines(of),
      lineTold: (line) => dispatcher!.lineTold(line),
      gateChanged: () => Effect.void,
      reoffer: (step) => dispatcher!.reoffer(step),
      dataFolder: dir,
      sql,
      stamp,
      pictures: yield* makePictureCache({ sql, dataFolder: dir, stamp }),
      signIns,
      spending: makeSpending({
        cameFrom: tasks.cameFrom,
        keyOf: rules.keyOf,
        ruled: rules.ruled,
        freshen: signIns.freshen,
        sql,
      }),
      rules,
      engines: "engines" in model ? model.engines : [model.downloader],
      itemChanged: () => Effect.void,
    }).pipe(inLife);
    const session = { device: yield* settings.thisDevice, client: "cli" };
    yield* sql`INSERT INTO settings_layers (key, name, ord, revision)
      SELECT 'profile:plain', 'Plain', 'a', 0
      WHERE NOT EXISTS (SELECT 1 FROM settings_layers WHERE key = 'profile:plain')`;
    yield* sql`UPDATE settings_devices SET active_profile = 'plain' WHERE id = ${session.device}`;
    // In the daemon's order (its `start`): what a crash cut short, then the tasks.
    yield* library.settleOrphans;
    yield* Effect.forkIn(tasks.followLibrary, life);
    yield* Effect.forkIn(tasks.removeFinished, life);
    const inLine = yield* tasks.resumeAll;
    yield* Effect.forkIn(Effect.andThen(inLine, tasks.resumeLookUps), life);
    return { life, db, sql, hub, settings, signIns, tasks, sites, dispatcher, session };
  });

  let core = yield* start;
  yield* Effect.addFinalizer(() => Scope.close(core.life, Exit.void));
  // The disk as it is now, for the next core after a crash.
  const takeImage = () => fs.cpSync(dir, image, { recursive: true, verbatimSymlinks: true });
  const ofTask = (id: string) => ({ _tag: "task", id }) as const;
  return {
    get now() {
      return core;
    },
    told,
    offers,
    /** Keeps the disk as it is at this moment for `restart`, as a crash that comes now would. */
    takeImage,
    /**
     * As Quit, which stops every step itself, or as a crash, after which the
     * next core finds the disk as it was at this moment, whatever this one
     * was in the middle of.
     */
    restart: (how: "quit" | "crash", callers: Effect.Effect<void> = Effect.void, gone = () => {}) =>
      Effect.gen(function* () {
        if (how === "quit") {
          yield* core.sites.drain;
          yield* core.tasks.keepAllBytes;
          yield* core.tasks.drainDeliveries;
        } else if (!fs.existsSync(image)) takeImage();
        // Whoever waited for an answer gets none.
        yield* callers;
        yield* Scope.close(core.life, Exit.void);
        gone();
        if (how === "crash") {
          fs.rmSync(dir, { recursive: true });
          fs.renameSync(image, dir);
          // Only a running core has it.
          fs.rmSync(path.join(dir, "arroxy.db-shm"), { force: true });
        }
        core = yield* start;
      }),
    /** The queue's own pause, and its way back. */
    queue: (want: "go" | "paused") =>
      Effect.suspend(() =>
        core.tasks.writeGroupWant({ _tag: "queue" }, want, undefined, core.session, false),
      ),
    add: (urls: ReadonlyArray<string>, more: Rec = {}) =>
      Effect.suspend(() =>
        core.tasks.add(
          { inputs: urls.map((url) => ({ _tag: "link", url })), ...more } as never,
          core.session,
        ),
      ),
    /** Links pasted in the window: looked up, and downloaded once its Download is pressed (`onAdd`). */
    look: (urls: ReadonlyArray<string>, more: Rec = {}) =>
      Effect.suspend(() =>
        core.tasks.add(
          {
            inputs: urls.map((url) => ({ _tag: "link", url })),
            facts: { lookUp: true },
            ...more,
          } as never,
          { ...core.session, client: "renderer" },
        ),
      ),
    /** What the window does to an add, such as a paste's Download, Clear or Undo. */
    onAdd: (key: string, patch: AddPatch) =>
      Effect.suspend(() =>
        core.tasks.writeAdd(key, patch, undefined, { ...core.session, client: "renderer" }, false),
      ),
    /** The person's numbers for a site, or for each account it knows there; whether there was one. */
    limits: (site: Site, whose: "site" | "accounts", to: LimitsPatch) =>
      Effect.gen(function* () {
        const key = site === "vimeo.com" ? "vimeo" : site;
        if (whose === "site") {
          yield* core.sites.setLimits(key, undefined, to);
          return true;
        }
        const ids = yield* core.sql<{ readonly id: string }>`
          SELECT id FROM sites_accounts WHERE site = ${key}`;
        for (const { id } of ids) yield* core.sites.setLimits(key, id, to);
        return ids.length > 0;
      }),
    write: (id: string, patch: TaskPatch) =>
      Effect.suspend(() => core.tasks.writeItem(ofTask(id), patch, undefined, core.session, false)),
    /** All that a list made, as Pause, Resume and Cancel on it once its look-up is over. */
    writeUnder: (list: string, patch: TaskPatch) =>
      Effect.suspend(() =>
        core.tasks.writeItem(
          { _tag: "task", where: { origin: [list] } },
          patch,
          undefined,
          core.session,
          false,
        ),
      ),
    record: (id: string) =>
      Effect.suspend(() => core.db.snapshot(core.tasks.taskRecord(id, false))) as Effect.Effect<
        Rec | undefined,
        unknown
      >,
    signIn: (site: Site) =>
      core.signIns.write(
        site,
        { push: { source: "explore", cookies: cookiesOf(site) } },
        undefined,
        false,
        () => ({}),
        true,
      ),
    reach: (route: Route) =>
      Effect.suspend(() => {
        net.route = route;
        return Effect.andThen(core.tasks.routeChanged, core.sites.routeChanged);
      }),
  };
});
export type Core = Effect.Success<ReturnType<typeof makeCore>>;
